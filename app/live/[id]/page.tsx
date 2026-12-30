"use client";

import { useState, useEffect, useRef } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Loader2, ArrowLeft } from "lucide-react";
import { useAuth } from "@/features/auth/services/authService";
import { fetchCaseById } from "@/features/case-selection/services/caseService";
import { usePersonaDirectory } from "@/features/chat/hooks/usePersonaDirectory";
import { caseStageRowToStage, type CaseStageRow } from "@/features/stages/types";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import { LiveSession } from "@/features/live/components/live-session";
import { LiveFollowView } from "@/features/live/components/live-follow-view";
import { RestartCaseDialog } from "@/features/live/components/restart-case-dialog";
import {
  computeAttemptLimitStatus,
  formatRemainingAttemptsBadge,
  hasGeneratedAttemptFeedback,
} from "@/features/attempts/utils/attemptLimit";
import type { RevealedFinding } from "@/features/live/components/test-results-panel";
import type { Message } from "@/features/chat/models/chat";
import { CompletionDialog } from "@/features/feedback/components/completion-dialog";
import { completeAttempt } from "@/features/attempts/services/attemptMutationService";
import { getAccessToken } from "@/lib/auth-headers";

type SessionData = {
  attemptId: string;
  currentStageIndex: number;
  resumed: boolean;
  messages: Message[];
  timeSpentSeconds?: number;
  attemptsUsed?: number;
  maxAttempts?: number | null;
  attemptsRemaining?: number | null;
  hasCompletedWithFeedback?: boolean;
  /** Group attempt teammate: follow the host's session read-only. */
  follow?: boolean;
};

function formatMinutes(seconds?: number): string {
  const m = Math.max(0, Math.round((seconds ?? 0) / 60));
  return m > 0 ? `${m} min` : "under a minute";
}

export default function LiveSessionPage() {
  const { id: caseId } = useParams() as { id: string };
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlAttemptId = searchParams?.get("attempt") ?? undefined;
  const urlSessionId = searchParams?.get("session") ?? undefined;
  const testMode = searchParams?.get("test") === "1";
  const { user } = useAuth();

  const [caseData, setCaseData] = useState<Case | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [session, setSession] = useState<SessionData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attemptLimitError, setAttemptLimitError] = useState<{
    message: string;
    attemptsUsed: number;
    maxAttempts: number;
    hasCompletedWithFeedback: boolean;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Feedback dialog state
  const [showCompletionDialog, setShowCompletionDialog] = useState(false);
  const [feedbackContent, setFeedbackContent] = useState("");
  const [isGeneratingFeedback, setIsGeneratingFeedback] = useState(false);
  const [finalMessages, setFinalMessages] = useState<Message[]>([]);

  // Resume gate: when an in-progress session exists, the student explicitly
  // chooses between continuing it and starting fresh BEFORE connecting.
  const [resumeChoice, setResumeChoice] = useState<"pending" | "decided">("decided");
  const [startingFresh, setStartingFresh] = useState(false);
  const [showStartFreshConfirm, setShowStartFreshConfirm] = useState(false);

  const personaDir = usePersonaDirectory(caseId);

  // Load case data
  useEffect(() => {
    if (!caseId) return;
    fetchCaseById(caseId).then((c) => {
      setCaseData(c);
    });
  }, [caseId]);

  // Load stages
  useEffect(() => {
    if (!caseId) return;

    async function loadStages() {
      try {
        const token = await getAccessToken().catch(() => null);
        const opts: RequestInit = token
          ? { headers: { Authorization: `Bearer ${token}` } }
          : {};

        const res = await fetch(
          `/api/cases/${encodeURIComponent(caseId)}/stages`,
          opts
        );

        if (!res.ok) {
          throw new Error(`Failed to load stages: ${res.status}`);
        }

        const data = await res.json();
        const stageRows: CaseStageRow[] = Array.isArray(data.stages)
          ? data.stages
          : [];
        const mapped = stageRows.map(caseStageRowToStage);
        setStages(mapped);
      } catch (err) {
        console.error("Failed to load stages:", err);
        setError(err instanceof Error ? err.message : "Failed to load stages");
      }
    }

    loadStages();
  }, [caseId]);

  // Create or resume session — once per case. The auth `user` object can
  // change identity across token refreshes; re-running this effect mid-session
  // re-POSTed the session and surfaced the resume/fresh chooser mid-conversation.
  const initializedCaseRef = useRef<string | null>(null);
  useEffect(() => {
    if (!caseId || !user) return;
    const sessionKey = [caseId, urlAttemptId, urlSessionId, testMode].join("|");
    if (initializedCaseRef.current === sessionKey) return;
    initializedCaseRef.current = sessionKey;

    async function initSession() {
      try {
        const token = await getAccessToken().catch(() => null);
        const opts: RequestInit = {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            caseId,
            attemptId: urlAttemptId,
            sessionId: urlSessionId,
            testMode,
          }),
        };

        const res = await fetch("/api/live/session", opts);

        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: "Failed to create session" }));
          if (res.status === 403 && err?.code === "ATTEMPT_LIMIT_REACHED") {
            setAttemptLimitError({
              message:
                typeof err.error === "string"
                  ? err.error
                  : "You have reached the maximum number of attempts for this case. No more attempts are possible.",
              attemptsUsed: typeof err.attemptsUsed === "number" ? err.attemptsUsed : 2,
              maxAttempts: typeof err.maxAttempts === "number" ? err.maxAttempts : 2,
              hasCompletedWithFeedback: err?.hasCompletedWithFeedback === true || err?.reason === "feedback_generated",
            });
            return;
          }
          throw new Error(err.error ?? "Failed to create session");
        }

        const data = await res.json();
        const messages = Array.isArray(data.messages) ? (data.messages as Message[]) : [];
        setSession({
          attemptId: data.attemptId,
          currentStageIndex: data.currentStageIndex ?? 0,
          resumed: data.resumed ?? false,
          messages,
          timeSpentSeconds: typeof data.timeSpentSeconds === "number" ? data.timeSpentSeconds : 0,
          attemptsUsed: typeof data.attemptsUsed === "number" ? data.attemptsUsed : undefined,
          maxAttempts: typeof data.maxAttempts === "number" ? data.maxAttempts : null,
          attemptsRemaining: typeof data.attemptsRemaining === "number" ? data.attemptsRemaining : null,
          hasCompletedWithFeedback: data.hasCompletedWithFeedback === true,
          follow: data.follow === true,
        });
        setResumeChoice(data.resumed && !urlAttemptId && data.follow !== true ? "pending" : "decided");
      } catch (err) {
        console.error("Session init failed:", err);
        setError(err instanceof Error ? err.message : "Failed to initialize session");
      } finally {
        setIsLoading(false);
      }
    }

    initSession();
  }, [caseId, user, urlAttemptId, urlSessionId, testMode]);

  // Handle session end — generate communication feedback and show dialog
  const handleSessionEnd = async (
    messages?: Message[],
    meta?: { revealedFindings?: RevealedFinding[] },
  ) => {
    setShowCompletionDialog(true);
    setIsGeneratingFeedback(true);
    setFinalMessages(messages ?? []);

    const compactFindings = Array.isArray(meta?.revealedFindings)
      ? meta.revealedFindings.slice(0, 150).map((f) => ({
          label: f.label,
          source: f.source,
          ...(f.panelTitle ? { panelTitle: f.panelTitle } : {}),
          ...(typeof f.stageIndex === "number" ? { stageIndex: f.stageIndex } : {}),
        }))
      : [];

    try {
      if (messages && messages.length > 0 && session?.attemptId) {
        const token = await getAccessToken().catch(() => null);

        // Generate feedback — one automatic retry on transient server errors
        // (important when a whole class finishes sessions at once).
        let feedbackRes: Response | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt > 0) await new Promise((r) => setTimeout(r, 2500));
          feedbackRes = await fetch("/api/live/feedback", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({
              caseId,
              attemptId: session.attemptId,
              messages,
              ...(compactFindings.length > 0 ? { revealedFindings: compactFindings } : {}),
            }),
          });
          if (feedbackRes.ok) break;
          if (feedbackRes.status < 500) break; // don't retry client errors
        }

        if (feedbackRes && feedbackRes.ok) {
          const data = await feedbackRes.json();
          setFeedbackContent(data.feedback || "");
          // Non-destructively apply veterinary ASR transcript repairs to the review copy
          // shown in CompletionDialog (original raw ASR remains preserved in the DB).
          if (Array.isArray(data.repairs) && data.repairs.length > 0) {
            const repairMap = new Map<number, { original: string; cleaned: string }>();
            for (const r of data.repairs) {
              if (
                r &&
                typeof r.sourceIndex === "number" &&
                typeof r.cleaned === "string" &&
                r.cleaned.trim()
              ) {
                repairMap.set(r.sourceIndex, {
                  original: typeof r.original === "string" ? r.original : "",
                  cleaned: r.cleaned,
                });
              }
            }
            if (repairMap.size > 0) {
              setFinalMessages(
                messages.map((m, idx) => {
                  const rep = repairMap.get(idx);
                  if (!rep || m.role !== "user") return m;
                  return { ...m, content: rep.cleaned, rawContent: rep.original || m.content } as Message;
                }),
              );
            }
          }
          // Persist feedback to attempt
          await completeAttempt(session.attemptId, data.feedback || "");
          // Once real feedback is generated, remaining attempts immediately drop to 0 for students.
          if (
            data.feedbackGenerated !== false &&
            hasGeneratedAttemptFeedback({ overallFeedback: data.feedback })
          ) {
            setSession((prev) =>
              prev
                ? {
                    ...prev,
                    hasCompletedWithFeedback: true,
                    attemptsRemaining: prev.maxAttempts != null ? 0 : null,
                  }
                : prev,
            );
          }
        } else {
          const status = feedbackRes?.status ?? 0;
          const err = await feedbackRes
            ?.json()
            .catch(() => ({ error: `HTTP ${status}` }));
          console.error("Live feedback request failed:", status, err);
          const detail =
            typeof (err as { error?: unknown })?.error === "string"
              ? ` (${((err as { error: string }).error).replace(/[<>&]/g, "")})`
              : "";
          setFeedbackContent(
            `<p>Unable to generate feedback at this time${detail}. Your session has been recorded.</p>`
          );
        }
      } else {
        setFeedbackContent(
          "<p>Session ended with no recorded interaction. Try speaking with the persona next time to receive communication skills feedback.</p>"
        );
      }
    } catch (err) {
      console.error("Feedback generation failed:", err);
      setFeedbackContent(
        "<p>Unable to generate feedback at this time. Your session has been recorded.</p>"
      );
    } finally {
      setIsGeneratingFeedback(false);
    }
  };

  // Start fresh: complete the in-progress attempt and request a new one.
  // Failures must be visible — silently continuing would resume the old
  // session while the student believes they started fresh.
  const handleStartFresh = async () => {
    if (!session) return;
    setStartingFresh(true);
    try {
      const token = await getAccessToken().catch(() => null);
      if (!token) {
        setError("Your session expired. Please reload the page and try again.");
        return;
      }
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      };
      const patchRes = await fetch("/api/live/session", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ attemptId: session.attemptId, status: "completed" }),
      });
      if (!patchRes.ok) {
        const err = await patchRes.json().catch(() => ({ error: `HTTP ${patchRes.status}` }));
        throw new Error(
          typeof err.error === "string" ? err.error : `HTTP ${patchRes.status}`
        );
      }
      const res = await fetch("/api/live/session", {
        method: "POST",
        headers,
        body: JSON.stringify({ caseId, sessionId: urlSessionId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(
          typeof err.error === "string" ? err.error : `HTTP ${res.status}`
        );
      }
      const data = await res.json();
      setSession({
        attemptId: data.attemptId,
        currentStageIndex: data.currentStageIndex ?? 0,
        resumed: data.resumed ?? false,
        messages: Array.isArray(data.messages) ? (data.messages as Message[]) : [],
        timeSpentSeconds: typeof data.timeSpentSeconds === "number" ? data.timeSpentSeconds : 0,
        attemptsUsed: typeof data.attemptsUsed === "number" ? data.attemptsUsed : undefined,
        maxAttempts: typeof data.maxAttempts === "number" ? data.maxAttempts : null,
        attemptsRemaining: typeof data.attemptsRemaining === "number" ? data.attemptsRemaining : null,
        hasCompletedWithFeedback: data.hasCompletedWithFeedback === true,
      });
      setShowStartFreshConfirm(false);
      setResumeChoice("decided");
    } catch (err) {
      console.error("Start fresh failed:", err);
      setError(
        `Could not start a fresh session: ${
          err instanceof Error ? err.message : "unknown error"
        }. Your previous session is still available — press Continue to resume it.`
      );
      setResumeChoice("decided");
    } finally {
      setStartingFresh(false);
    }
  };

  if (attemptLimitError) {
    return (
      <div className="flex h-full items-center justify-center bg-background p-6">
        <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-lg" data-testid="attempt-limit-reached-card">
          {caseData?.title && (
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {caseData.title}
            </p>
          )}
          <h1 className="mt-1 text-xl font-semibold">
            {attemptLimitError.hasCompletedWithFeedback
              ? "Case completed — no more attempts remaining"
              : `Maximum attempts reached (${attemptLimitError.attemptsUsed} of ${attemptLimitError.maxAttempts})`}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {attemptLimitError.message} You can still review your previous transcripts and feedback in My Attempts.
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <Link href="/attempts" className="flex-1">
              <Button className="w-full">View My Attempts</Button>
            </Link>
            <Link href="/" className="flex-1">
              <Button variant="outline" className="w-full">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to Cases
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Loading state — wait for personas too so LiveSession always gets a populated directory
  if (isLoading || !caseData || stages.length === 0 || !session || !personaDir.isReady) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">
          {!user
            ? "Signing in..."
            : !caseData
              ? "Loading case..."
              : stages.length === 0
                ? "Loading stages..."
                : !session
                  ? "Creating session..."
                  : !personaDir.isReady
                    ? "Loading personas..."
                    : "Initializing..."}
        </p>
        <Link href="/">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Cases
          </Button>
        </Link>
      </div>
    );
  }

  // Resume vs fresh choice — shown BEFORE anything connects.
  if (resumeChoice === "pending" && session && caseData) {
    const stageCount = stages.length || 1;
    const quota = computeAttemptLimitStatus({
      attemptsUsed: session.attemptsUsed,
      maxAttempts: session.maxAttempts,
      hasCompletedWithFeedback: session.hasCompletedWithFeedback,
    });
    const remainingBadge = formatRemainingAttemptsBadge(quota.attemptsRemaining);
    return (
      <div className="flex h-full items-center justify-center bg-background p-6">
        <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-lg">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {caseData.title}
          </p>
          <h1 className="mt-1 text-xl font-semibold">Resume or start fresh?</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            You have a session in progress for this case:{" "}
            <strong>
              stage {session.currentStageIndex + 1} of {stageCount}
            </strong>{" "}
            · {formatMinutes(session.timeSpentSeconds)} invested ·{" "}
            {session.messages.length} messages.
          </p>
          {quota.isFinalAttempt && quota.maxAttempts !== null && (
            <p className="mt-3 rounded-md border border-amber-500/50 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950 dark:border-amber-400/40 dark:bg-amber-950/40 dark:text-amber-100">
              This is your final attempt ({quota.attemptsUsed} of {quota.maxAttempts}). No more attempts are possible after this one.
            </p>
          )}
          <div className="mt-5 space-y-2">
            <Button size="lg" className="w-full" onClick={() => setResumeChoice("decided")}>
              Continue where I left off
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="w-full"
              onClick={() => setShowStartFreshConfirm(true)}
              disabled={startingFresh}
            >
              {startingFresh
                ? "Creating fresh session…"
                : remainingBadge
                  ? `Start a fresh session (${remainingBadge})`
                  : "Start a fresh session"}
            </Button>
          </div>
        </div>

        <RestartCaseDialog
          open={showStartFreshConfirm}
          onOpenChange={setShowStartFreshConfirm}
          attemptsUsed={session.attemptsUsed}
          maxAttempts={session.maxAttempts}
          hasCompletedWithFeedback={session.hasCompletedWithFeedback}
          isRestarting={startingFresh}
          onConfirmRestart={handleStartFresh}
        />
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
        <p className="text-sm text-red-500">{error}</p>
        <Link href="/">
          <Button variant="outline">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Cases
          </Button>
        </Link>
      </div>
    );
  }

  if (session.follow) {
    return (
      <LiveFollowView
        caseItem={caseData}
        stages={stages}
        attemptId={session.attemptId}
        initialStageIndex={session.currentStageIndex}
      />
    );
  }

  return (
    <>
      <LiveSession
        key={session.attemptId}
        caseItem={caseData}
        stages={stages}
        initialStageIndex={session.currentStageIndex}
        personaDirectory={personaDir.personaDirectory}
        attemptId={session.attemptId}
        initialMessages={session.messages}
        initialTimeSpentSeconds={session.timeSpentSeconds}
        attemptsUsed={session.attemptsUsed}
        maxAttempts={session.maxAttempts}
        hasCompletedWithFeedback={session.hasCompletedWithFeedback}
        onSessionEnd={handleSessionEnd}
      />

      <CompletionDialog
        isOpen={showCompletionDialog}
        onClose={() => {
          setShowCompletionDialog(false);
          router.push("/");
        }}
        feedback={feedbackContent}
        isLoading={isGeneratingFeedback}
        caseId={caseId}
        messages={finalMessages}
        attemptsUsed={session.attemptsUsed}
        maxAttempts={session.maxAttempts}
        hasCompletedWithFeedback={session.hasCompletedWithFeedback}
        onGenerateFeedback={() => void handleSessionEnd(finalMessages)}
      />
    </>
  );
}
