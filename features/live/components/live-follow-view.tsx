"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FileText, Radio } from "lucide-react";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import type { Message } from "@/features/chat/models/chat";
import { Button } from "@/components/ui/button";
import { Notepad } from "@/features/chat/components/notepad";
import { GroupAttemptButton } from "@/features/attempts/components/group-attempt";
import { buildAuthHeaders, getAccessToken } from "@/lib/auth-headers";
import { LiveTranscript } from "./live-transcript";

const FOLLOW_POLL_MS = 4_000;

type FollowStatus = "in_progress" | "completed" | "abandoned";

type LiveFollowViewProps = {
  caseItem: Case;
  stages: Stage[];
  attemptId: string;
  initialStageIndex?: number;
};

function byTimestamp(a: Message, b: Message) {
  return (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0);
}

/**
 * Read-only Live view for teammates of a group attempt: the host drives the
 * simulation and teammates see the transcript update, keep their own notes
 * and open the review once the session ends.
 */
export function LiveFollowView({ caseItem, stages, attemptId, initialStageIndex = 0 }: LiveFollowViewProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<FollowStatus>("in_progress");
  const [stageIndex, setStageIndex] = useState(initialStageIndex);
  const [hostName, setHostName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showNotepad, setShowNotepad] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      let keepPolling = true;
      try {
        const token = await getAccessToken();
        const headers = await buildAuthHeaders({ Accept: "application/json" }, token);
        const res = await fetch(`/api/attempts/${encodeURIComponent(attemptId)}/view`, { headers, cache: "no-store" });
        const body = (await res.json().catch(() => ({}))) as {
          attempt?: { completionStatus?: FollowStatus; lastStageIndex?: number };
          messages?: Message[];
          studentProfile?: { fullName?: string | null } | null;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !body.attempt) {
          setError(body.error || "Could not load the shared attempt.");
          keepPolling = res.status >= 500;
        } else {
          setError(null);
          setMessages(Array.isArray(body.messages) ? [...body.messages].sort(byTimestamp) : []);
          setStatus(body.attempt.completionStatus ?? "in_progress");
          setStageIndex(Number(body.attempt.lastStageIndex ?? 0));
          setHostName(body.studentProfile?.fullName ?? null);
          keepPolling = (body.attempt.completionStatus ?? "in_progress") === "in_progress";
        }
      } catch {
        if (!cancelled) setError("Connection lost. Retrying…");
      }
      if (!cancelled && keepPolling) timer = setTimeout(load, FOLLOW_POLL_MS);
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [attemptId]);

  const stage = stages[stageIndex];
  const reviewHref = `/attempts/${encodeURIComponent(attemptId)}`;
  const stageLabel = useMemo(
    () => (stage ? `Stage ${stageIndex + 1} of ${stages.length}: ${stage.title}` : null),
    [stage, stageIndex, stages.length],
  );

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {status === "in_progress" && <Radio className="h-3.5 w-3.5 text-red-500" aria-hidden="true" />}
            Group attempt · following {hostName ?? "your host"}
          </p>
          <h1 className="truncate text-base font-semibold">{caseItem.title}</h1>
          {stageLabel && <p className="text-xs text-muted-foreground">{stageLabel}</p>}
        </div>
        <div className="flex items-center gap-1">
          <GroupAttemptButton attemptId={attemptId} />
          <Button variant="ghost" onClick={() => setShowNotepad((prev) => !prev)} className="h-10 gap-2 px-3" title="Clinical Notes">
            <FileText className="h-4 w-4" />
            <span>Notes</span>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={reviewHref}>Open attempt</Link>
          </Button>
        </div>
      </header>

      {status !== "in_progress" && (
        <div role="status" className="mx-4 mt-2 rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:bg-blue-950/30 dark:text-blue-200">
          This session has finished.{" "}
          <Link href={reviewHref} className="font-semibold underline underline-offset-2">
            View the transcript and feedback
          </Link>
        </div>
      )}
      {error && (
        <p role="alert" className="mx-4 mt-2 text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        <LiveTranscript messages={messages} isOpen={true} stages={stages} />
      </div>

      <p className="border-t px-4 py-2 text-center text-xs text-muted-foreground">
        Your host is running the live session. The transcript updates automatically.
      </p>

      <Notepad
        isOpen={showNotepad}
        onClose={() => setShowNotepad(false)}
        caseId={caseItem.id}
        attemptId={attemptId}
        patientName={caseItem.patientName}
        caseTitle={caseItem.title}
      />
    </div>
  );
}
