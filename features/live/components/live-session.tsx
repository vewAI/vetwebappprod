"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { getAccessToken } from "@/lib/auth-headers";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import type { PersonaEntry } from "@/features/chat/hooks/usePersonaDirectory";
import type { Message } from "@/features/chat/models/chat";
import { usePersonaSwitcher } from "../hooks/usePersonaSwitcher";
import { useGeminiLive } from "../hooks/useGeminiLive";
import { useMicrophone } from "../hooks/useMicrophone";
import { useAudioPlayer } from "../hooks/useAudioPlayer";
import { useLiveProgress } from "../hooks/useLiveProgress";
import { isRecheckTransitionStage } from "@/features/stages/types";
import { useSaveAttempt } from "@/features/attempts/hooks/useSaveAttempt";
import { GroupAttemptButton } from "@/features/attempts/components/group-attempt";
import { PersonaHeader } from "./persona-header";
import { PersonaTabs, type PersonaTabDef } from "@/features/chat/components/PersonaTabs";
import type { LivePersonaDef, LivePersonaRoleKey } from "./live-controls";
import { LiveControls } from "./live-controls";
import { ProgressSidebar } from "@/features/chat/components/progress-sidebar";
import { ResizableSidebar } from "@/features/chat/components/resizable-sidebar";
import { LiveTranscript } from "./live-transcript";
import type { HeldWorkupItem } from "../utils/clinicalWorkupGuard";
import { TestResultsPanel, type RevealedFinding } from "./test-results-panel";
import { RestartCaseDialog } from "./restart-case-dialog";
import { computeAttemptLimitStatus } from "@/features/attempts/utils/attemptLimit";
import { reachedResultVisits, resultsForVisit, scopeVisitResults } from "../utils/resultVisits";
import { Notepad } from "@/features/chat/components/notepad";
import { emitStageEvaluation } from "@/features/chat/utils/stage-eval";
import {
  exportTranscriptToMarkdown,
  exportTranscriptToText,
  copyTranscriptToClipboard,
} from "../services/transcriptExport";
import { buildConversationContext, buildTutorStageBriefingTrigger } from "../utils/conversationContext";
import {
  buildNurseHandoverAnnouncementTrigger,
  doesStageExpectNurseResults,
  extractEarlierDeferredTests,
  extractPendingVetRequestQuery,
  hasReceivedStageResultsFromNurse,
} from "../utils/nurseHandover";
import {
  nextStageInvitationId,
  resolvePersonaCueInvitation,
  resolveStagePersonaMismatchCue,
} from "../utils/liveGuidanceCues";
import {
  buildClinicalLookupQueries,
  classifyFindingsResponseAction,
  hasExplicitFindingsRequestIntent,
  isRetryOrPanelFollowUp,
  shouldSkipFindingsLookup,
  wasTurnHandledByFindingsTool,
  type ClinicalMsgSnapshot,
} from "../utils/findingsLookupState";
import {
  buildFindingsQueryFromToolArgs,
  formatFindingsToolResponseForNurse,
  parseReleaseFindingsToolArgs,
  RELEASE_FINDINGS_TOOL_NAME,
  type LiveToolFunctionCall,
} from "../services/liveFindingsTool";
import { normalizeStageType, inferStageTypeFromText, resolveLiveStageType } from "../utils/normalizeStageType";
import { resolveLivePersonaRoleKey } from "../utils/resolveLivePersonaRoleKey";
import {
  getLivePersonaUiMeta,
  isClinicalDataStaffRole,
  resolveEffectiveStagePersonaRole,
  resolveVisibleLivePersonaRoles,
} from "../utils/resolveLivePersonas";
import {
  isNonOwnerTutorTeamRoles,
  resolveStageDataPermissions,
} from "@/features/stages/utils/stageDataPermissions";
import {
  formatElapsedClock,
  formatPacingStatusForPrompt,
  formatStageTimerDisplay,
  formatStageTimerResetNote,
  getStagePacingMilestone,
  resolveCaseStageDurationsSeconds,
  resolveExplicitStageDurationSeconds,
  resolveLiveStageTimerMode,
  resolveStageDurationMinutes,
  type StageTimerMode,
} from "@/features/stages/utils/stageTimer";
import { Button } from "@/components/ui/button";
import { FileText, Download, Copy, Check, PanelLeft } from "lucide-react";

type LiveSessionProps = {
  caseItem: Case;
  stages: Stage[];
  initialStageIndex?: number;
  personaDirectory: Record<string, PersonaEntry>;
  attemptId: string;
  initialMessages?: Message[];
  initialTimeSpentSeconds?: number;
  attemptsUsed?: number;
  maxAttempts?: number | null;
  hasCompletedWithFeedback?: boolean;
  onSessionEnd?: (messages?: Message[], meta?: { revealedFindings?: RevealedFinding[] }) => void;
};

// Broad first-person transition phrasing, matched against the NEXT stage's
// type. Covers natural variants: "I think we'll do a physical examination
// now", "shall we move to the labs?", "let me talk to the nurse"...
const INTENT_VERBS = String.raw`\b(?:let'?s|let us|let me|we'?ll|we will|we should|we can|we must|need to|i'?d like to|i want to|i would want to|i would like to|i think we'?ll|i think we should|i think i'?ll|i guess i'?ll|i guess we'?ll|shall we|how about|why don'?t we|time to|ready to|wanna|gonna|want to move|move on to|move to|move forward|proceed to|go to|going to|go ahead and|switch to|talk to|speak to|see|visit|start|begin|perform|run|order|send|do)\b`;

const STAGE_INTENT_PATTERNS: Record<string, RegExp> = {
  history:
    new RegExp(`${INTENT_VERBS}[^.?!]*\\b(?:history|anamnesis|background)\\b`, "i"),
  physical:
    new RegExp(`${INTENT_VERBS}[^.?!]*\\b(?:physical|exam|examination|auscultat\\w*|palpat\\w*|nurse|stethoscope)\\b`, "i"),
  diagnostic:
    new RegExp(`${INTENT_VERBS}[^.?!]*\\b(?:differential|diagnos\\w*|diagnostic|plan)\\b`, "i"),
  laboratory:
    new RegExp(`${INTENT_VERBS}[^.?!]*\\b(?:lab|laboratory|blood ?work|bloods?\\b|tests?|sampling|samples?|results?)\\b`, "i"),
  treatment:
    new RegExp(`${INTENT_VERBS}[^.?!]*\\b(?:treatment|therap\\w*|medicat\\w*|prescri\\w*|plan)\\b`, "i"),
  communication:
    new RegExp(`${INTENT_VERBS}[^.?!]*\\b(?:client|owner|communicat\\w*|explain\\w*|discharge|conversation)\\b`, "i"),
};

// Softer orientation signals: the conversation is drifting toward the NEXT
// stage's domain. This only UNLOCKS "Next Stage" (with a hint) — it never
// auto-advances.
const STAGE_ORIENTATION_PATTERNS: Record<string, RegExp> = {
  history:
    /\b(?:history|anamnesis|background|symptoms?|onset)\b/i,
  physical:
    /\b(?:physical|examin\w*|auscult\w*|palpat\w*|stethoscope|nurse|listen to|heart sounds|lung sounds|vitals?|temperature|heart rate|respiratory)\b/i,
  diagnostic:
    /\b(?:differential|diagnos\w*|x-?rays?|ultrasound|imaging|echo|scan)\b/i,
  laboratory:
    /\b(?:labs?|laboratory|blood ?work|bloods?\b|blood test|tests?|sample|pcv|chemistry|electrolytes?|glucose|creatinine|potassium|calcium)\b/i,
  treatment:
    /\b(?:treatment|therap\w*|medicat\w*|prescri\w*|antibiot\w*|drip|plan|fluids?)\b/i,
  communication:
    /\b(?:explain|discharge|prognosis|costs?|home care|owner|client)\b/i,
};

export function LiveSession({
  caseItem,
  stages: initialStages,
  initialStageIndex = 0,
  personaDirectory,
  attemptId,
  initialMessages = [],
  initialTimeSpentSeconds = 0,
  attemptsUsed,
  maxAttempts = null,
  hasCompletedWithFeedback = false,
  onSessionEnd,
}: LiveSessionProps) {
  const [isMuted, setIsMuted] = useState(false);
  // Text mode (ported from live): the mic button toggles between speaking and
  // writing so students can switch input modality mid-interview.
  const [isTextMode, setIsTextMode] = useState(false);
  const [textInput, setTextInput] = useState("");
  const [showNotepad, setShowNotepad] = useState(false);
  // Manual persona override (null = follow the current stage's persona).
  const [activePersonaRole, setActivePersonaRole] = useState<string | null>(null);

  // P3.4: Stage-advance confirmation
  const [showAdvanceConfirm, setShowAdvanceConfirm] = useState(false);

  // P3.5: Persona incoming visual
  const [personaJoining, setPersonaJoining] = useState<string | null>(null);

  // P3.6: Export state
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [copied, setCopied] = useState(false);

  // P3.7: Guided mode
  const [guidedMode, setGuidedMode] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("guided-mode") === "true";
    }
    return false;
  });

  const progress = useLiveProgress(initialStages, initialStageIndex);
  const resultVisits = useMemo(
    () => reachedResultVisits(progress.stages, progress.currentStageIndex),
    [progress.stages, progress.currentStageIndex],
  );
  const resultVisitsRef = useRef(resultVisits);
  resultVisitsRef.current = resultVisits;
  const persona = usePersonaSwitcher(
    caseItem,
    progress.stages,
    progress.currentStageIndex,
    personaDirectory,
    activePersonaRole
  );

  const live = useGeminiLive(progress.currentStageIndex, initialMessages);
  const mic = useMicrophone();
  const player = useAudioPlayer();
  const { saveProgress } = useSaveAttempt(attemptId);

  const userInitiatedDisconnectRef = useRef(false);
  // Startup failure (token fetch / connect) surfaced to the UI instead of
  // leaving the session silently stuck on "Disconnected".
  const [initError, setInitError] = useState<string | null>(null);
  const [initRetryNonce, setInitRetryNonce] = useState(0);
  const currentStage = progress.stages[progress.currentStageIndex];
  const isRecheckTransition = isRecheckTransitionStage(currentStage);
  const nextStage =
    progress.currentStageIndex < progress.stages.length - 1
      ? progress.stages[progress.currentStageIndex + 1]
      : null;
  const [showAdvanceHint, setShowAdvanceHint] = useState(false);

  const defaultStagePersonaRole = resolveEffectiveStagePersonaRole(
    resolveLivePersonaRoleKey(currentStage),
    caseItem.selectedPersonaRoles,
    {
      isFirstStage: progress.currentStageIndex === 0,
      personaDirectoryKeys: Object.keys(personaDirectory),
    },
  );
  const activePersonaKey: string = activePersonaRole ?? defaultStagePersonaRole ?? "owner";
  const activePersonaKeyRef = useRef<string>(activePersonaKey);
  activePersonaKeyRef.current = activePersonaKey;

  const hasLabStage = useMemo(() => {
    return progress.stages.some((s) => {
      const stageType = resolveLiveStageType(s);
      return (
        stageType === "laboratory" ||
        s.role === "Laboratory Technician" ||
        s.personaRoleKey === "lab-technician"
      );
    });
  }, [progress.stages]);

  const visiblePersonaRoles = useMemo(() => {
    const stageRoles = new Set(progress.stages.map((s) => resolveLivePersonaRoleKey(s)));
    return resolveVisibleLivePersonaRoles({
      selectedPersonaRoles: caseItem.selectedPersonaRoles,
      stageRoles,
      personaDirectoryKeys: Object.keys(personaDirectory),
      activePersonaKey,
      hasLabStage,
    });
  }, [
    caseItem.selectedPersonaRoles,
    progress.stages,
    personaDirectory,
    activePersonaKey,
    hasLabStage,
  ]);

  // On Tutor + Nurse cases, switching between Veterinary Tutor (VET) and Nurse (NURSE)
  // must ALWAYS be manual — never auto-swap personas on stage transitions or timers.
  const isTutorNurseCase =
    visiblePersonaRoles.includes("veterinarian") &&
    visiblePersonaRoles.includes("veterinary-nurse");

  const extendedTabs: PersonaTabDef[] = useMemo(() => {
    const activeIsVet =
      activePersonaKey === "veterinarian" || String(activePersonaKey).startsWith("veterinarian-");
    const exactMatchInVisible = visiblePersonaRoles.includes(activePersonaKey);

    return visiblePersonaRoles.map((roleKey) => {
      const uiMeta = getLivePersonaUiMeta(roleKey, personaDirectory[roleKey]);
      const isCurrentTab = exactMatchInVisible
        ? activePersonaKey === roleKey
        : roleKey === "veterinarian"
          ? activeIsVet
          : activePersonaKey === roleKey;
      return {
        key: roleKey,
        label: uiMeta.tabLabel,
        isSpeaking: live.isSpeaking && isCurrentTab,
      };
    });
  }, [visiblePersonaRoles, personaDirectory, activePersonaKey, live.isSpeaking]);

  // P3.8: Continuous wall-clock session timer (keeps counting through pauses and
  // mic-off colleague discussions so overall case pacing reflects real time spent).
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialElapsedSafe = Math.max(0, Math.floor(initialTimeSpentSeconds));
  const sessionWallStartRef = useRef(Date.now() - initialElapsedSafe * 1000);
  const [sessionElapsedSeconds, setSessionElapsedSeconds] = useState(initialElapsedSafe);
  const sessionElapsedRef = useRef(initialElapsedSafe);
  const timeSpentRef = useRef(initialElapsedSafe);
  const lastUserMessageTimeRef = useRef(Date.now());
  const isViewingVet =
    activePersonaKey === "veterinarian" ||
    String(activePersonaKey ?? "").startsWith("veterinarian-") ||
    activePersonaKey === "professor" ||
    String(activePersonaKey ?? "").startsWith("professor-");
  const isViewingClinicalStaff = isClinicalDataStaffRole(activePersonaKey);
  const hasClinicalDataTeam = visiblePersonaRoles.some((r) => isClinicalDataStaffRole(r));
  const tutorDisplayName = useMemo(() => {
    const direct = personaDirectory["veterinarian"]?.displayName;
    if (direct && direct.trim()) return direct.trim();
    const altKey = Object.keys(personaDirectory).find((k) => k.startsWith("veterinarian-"));
    return (altKey ? personaDirectory[altKey]?.displayName?.trim() : "") || "the veterinarian";
  }, [personaDirectory]);
  const currentStagePermissions = useMemo(
    () =>
      resolveStageDataPermissions(
        currentStage?.settings,
        resolveLiveStageType(currentStage),
        { isNonOwnerTutorCase: isNonOwnerTutorTeamRoles(caseItem.selectedPersonaRoles) },
      ),
    [currentStage, caseItem.selectedPersonaRoles],
  );
  const stageExpectsNurseResults = useMemo(
    () =>
      doesStageExpectNurseResults({
        stageTitle: currentStage?.title,
        stageDescription: currentStage?.description,
        stageType: resolveLiveStageType(currentStage),
        allowPhysical: currentStagePermissions.allowPhysical,
        allowDiagnostics: currentStagePermissions.allowDiagnostics,
        hasClinicalDataTeam,
      }),
    [currentStage, currentStagePermissions, hasClinicalDataTeam],
  );
  const awaitingNurseResultsRef = useRef(false);
  const [acknowledgedPersonaCueIds, setAcknowledgedPersonaCueIds] = useState<Set<string>>(() => new Set());
  const [acknowledgedNextStageInviteId, setAcknowledgedNextStageInviteId] = useState<string | null>(null);
  const [dismissedAdvanceStageIndex, setDismissedAdvanceStageIndex] = useState<number | null>(null);

  // F5.4: Mobile drawer for the case progress sidebar (desktop keeps it fixed).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Pause: mic off + avatar silenced without ending the session.
  const [isPaused, setIsPaused] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);
  const [showRestartConfirm, setShowRestartConfirm] = useState(false);
  const [showResumeBanner, setShowResumeBanner] = useState(initialMessages.length > 0);
  const attemptLimitStatus = computeAttemptLimitStatus({
    attemptsUsed,
    maxAttempts,
    hasCompletedWithFeedback,
  });

  // Stage durations guide pacing. Students control when the conversation ends.
  const caseTimingSourceText = useMemo(
    () =>
      [caseItem.details, caseItem.description, caseItem.learningObjectives]
        .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
        .join("\n\n"),
    [caseItem.details, caseItem.description, caseItem.learningObjectives],
  );
  const stageDurationsSeconds = useMemo(
    () => resolveCaseStageDurationsSeconds(progress.stages, caseTimingSourceText),
    [progress.stages, caseTimingSourceText],
  );
  const explicitStageSeconds = stageDurationsSeconds[progress.currentStageIndex] ?? null;
  const stageTimerMode: StageTimerMode = resolveLiveStageTimerMode(
    currentStage?.settings?.timer_mode, isRecheckTransition, isTutorNurseCase, explicitStageSeconds,
  );

  const getStageDuration = useCallback(
    (stage?: typeof currentStage, stageIndex?: number): number => {
      if (!stage) return 90;
      const fromCase =
        typeof stageIndex === "number" ? stageDurationsSeconds[stageIndex] : undefined;
      if (typeof fromCase === "number" && fromCase > 0) return fromCase;
      const explicit = resolveExplicitStageDurationSeconds(stage);
      if (explicit !== null && explicit > 0) return explicit;
      const settings = stage.settings as Record<string, unknown> | undefined;
      const stageType =
        normalizeStageType(typeof settings?.stage_type === "string" ? settings.stage_type : "") ||
        inferStageTypeFromText(stage.title || "");
      if (stageType === "history") return 180;
      return 90;
    },
    [stageDurationsSeconds],
  );

  const totalCaseSeconds = useMemo(() => {
    let total = 0;
    let count = 0;
    for (const dur of stageDurationsSeconds) {
      if (typeof dur === "number" && dur > 0) {
        total += dur;
        count += 1;
      }
    }
    return count > 0 ? total : null;
  }, [stageDurationsSeconds]);
  const currentStageDuration = getStageDuration(currentStage, progress.currentStageIndex);
  const [timedStageIndex, setTimedStageIndex] = useState(progress.currentStageIndex);
  const [stageDuration, setStageDuration] = useState(() =>
    getStageDuration(currentStage, progress.currentStageIndex),
  );
  const [stageSecondsLeft, setStageSecondsLeft] = useState(stageDuration);
  const [stageTimeReachedHint, setStageTimeReachedHint] = useState(false);
  const stageWallStartRef = useRef(Date.now());
  const stageDurationRef = useRef(stageDuration);
  const stageSecondsLeftRef = useRef(stageSecondsLeft);
  const prevTimedStageRef = useRef<{ index: number; duration: number }>({
    index: progress.currentStageIndex,
    duration: stageDuration,
  });
  // Suggested-pacing Tutor guidance milestone refs (declared early so stage-reset
  // clears them synchronously whenever the student enters a new stage).
  const approachingSentStageRef = useRef<number | null>(null);
  const elapsedHintShownStageRef = useRef<number | null>(null);
  const elapsedTriggeredStageRef = useRef<number | null>(null);
  const pendingElapsedPromptStageRef = useRef<number | null>(null);

  // Guard first-render state after a stage change so leftover overtime seconds from
  // the previous stage (e.g. -45s) can NEVER trigger an instant "elapsed" alarm in
  // the newly entered stage before the sync effect commits.
  const isStageTimerSynced =
    timedStageIndex === progress.currentStageIndex && stageDuration === currentStageDuration;
  const effectiveStageDuration = isStageTimerSynced ? stageDuration : currentStageDuration;
  const effectiveStageSecondsLeft = isStageTimerSynced ? stageSecondsLeft : currentStageDuration;

  const resetStageTimerForIndex = useCallback(
    (targetIndex: number) => {
      const targetStage = progress.stages[targetIndex];
      const nextDur = getStageDuration(targetStage, targetIndex);
      prevTimedStageRef.current = { index: targetIndex, duration: nextDur };
      stageDurationRef.current = nextDur;
      stageWallStartRef.current = Date.now();
      stageSecondsLeftRef.current = nextDur;
      pendingElapsedPromptStageRef.current = null;
      if (approachingSentStageRef.current === targetIndex) approachingSentStageRef.current = null;
      if (elapsedHintShownStageRef.current === targetIndex) elapsedHintShownStageRef.current = null;
      if (elapsedTriggeredStageRef.current === targetIndex) elapsedTriggeredStageRef.current = null;
      setTimedStageIndex(targetIndex);
      setStageDuration(nextDur);
      setStageSecondsLeft(nextDur);
      setStageTimeReachedHint(false);
      setShowAdvanceHint(false);
      setDismissedAdvanceStageIndex(null);
    },
    [progress.stages, getStageDuration],
  );

  const stageProgress =
    stageTimerMode === "none"
      ? 1
      : Math.max(0, Math.min(1, effectiveStageSecondsLeft / (effectiveStageDuration || 1)));
  const timerDisplay = formatStageTimerDisplay(effectiveStageSecondsLeft, stageTimerMode);
  const pacingMilestone =
    stageTimerMode === "suggested"
      ? getStagePacingMilestone(effectiveStageSecondsLeft, effectiveStageDuration)
      : "ok";
  const isTimeApproaching = stageTimerMode === "suggested" && pacingMilestone === "approaching";
  const sessionElapsedText = formatElapsedClock(sessionElapsedSeconds);
  const sessionTotalText =
    totalCaseSeconds !== null ? formatElapsedClock(totalCaseSeconds) : undefined;

  const buildCurrentPacingStatus = useCallback(
    (opts?: { justEnteredNewStage?: boolean }) => {
      const expectedDur = getStageDuration(currentStage, progress.currentStageIndex);
      const isSynced =
        prevTimedStageRef.current.index === progress.currentStageIndex &&
        prevTimedStageRef.current.duration === expectedDur;
      const liveStageDuration = isSynced ? stageDurationRef.current : expectedDur;
      const liveStageSecondsLeft =
        !isSynced || opts?.justEnteredNewStage
          ? liveStageDuration
          : stageTimerMode === "suggested"
            ? liveStageDuration - Math.floor((Date.now() - stageWallStartRef.current) / 1000)
            : stageSecondsLeftRef.current;

      const status = formatPacingStatusForPrompt({
        stageTitle: currentStage?.title || `Stage ${progress.currentStageIndex + 1}`,
        nextStageTitle: nextStage?.title ?? null,
        stageSecondsLeft: stageTimerMode === "none" ? null : liveStageSecondsLeft,
        stageDurationSeconds: stageTimerMode === "none" ? null : liveStageDuration,
        sessionElapsedSeconds: sessionElapsedRef.current,
        totalCaseSeconds,
        awaitingNurseResults: awaitingNurseResultsRef.current,
      });

      if (opts?.justEnteredNewStage) {
        const resetNote = formatStageTimerResetNote({
          stageNumber: progress.currentStageIndex + 1,
          stageTitle: currentStage?.title || `Stage ${progress.currentStageIndex + 1}`,
          stageDurationSeconds: stageTimerMode === "none" ? null : liveStageDuration,
        });
        return `${resetNote}\n${status}`;
      }
      return status;
    },
    [
      currentStage,
      progress.currentStageIndex,
      getStageDuration,
      nextStage?.title,
      stageTimerMode,
      totalCaseSeconds,
    ],
  );

  useEffect(() => {
    const dur = getStageDuration(currentStage, progress.currentStageIndex);
    const prev = prevTimedStageRef.current;
    if (prev.index === progress.currentStageIndex && prev.duration === dur) return;
    resetStageTimerForIndex(progress.currentStageIndex);
  }, [progress.currentStageIndex, currentStage, getStageDuration, resetStageTimerForIndex]);

  useEffect(() => {
    const syncTimers = () => {
      const now = Date.now();
      // Overall wall-clock time keeps ticking during pauses, breaks, and mic-off group discussions.
      const elapsed = Math.max(0, Math.floor((now - sessionWallStartRef.current) / 1000));
      timeSpentRef.current = elapsed;
      sessionElapsedRef.current = elapsed;
      setSessionElapsedSeconds((prev) => (prev === elapsed ? prev : elapsed));

      if (isRecheckTransition) return; // written recheck notices have no stage time limit

      if (stageTimerMode === "suggested") {
        // Suggested stage pacing uses real wall-clock elapsed time so it stays accurate
        // across pauses, mic-off discussions, and throttled background tabs, running into overtime.
        const stageElapsed = Math.floor((now - stageWallStartRef.current) / 1000);
        const nextLeft = stageDurationRef.current - stageElapsed;
        stageSecondsLeftRef.current = nextLeft;
        setStageSecondsLeft((prev) => (prev === nextLeft ? prev : nextLeft));
      }
    };
    const timer = setInterval(syncTimers, 1000);
    return () => clearInterval(timer);
  }, [isRecheckTransition, stageTimerMode]);

  // P3.7: Listen for guided mode changes from other tabs/components
  useEffect(() => {
    const handler = () => {
      setGuidedMode(localStorage.getItem("guided-mode") === "true");
    };
    window.addEventListener("guided-mode-change", handler);
    return () => window.removeEventListener("guided-mode-change", handler);
  }, []);

  // Track last user message time for idle detection
  useEffect(() => {
    const userMsgs = live.messages.filter((m) => m.role === "user");
    if (userMsgs.length > 0) {
      lastUserMessageTimeRef.current = Date.now();
    }
  }, [live.messages]);

  // Mirror of assistant & user message counts so delayed nudges can check
  // whether either side has already spoken before firing.
  const assistantCountRef = useRef(0);
  const userCountRef = useRef(0);
  useEffect(() => {
    assistantCountRef.current = live.messages.filter((m) => m.role !== "user").length;
    userCountRef.current = live.messages.filter((m) => m.role === "user").length;
  }, [live.messages]);

  // Test results panel: reveal entries as the conversation progresses —
  // triggered by the student's requests in the CURRENT stage, debounced so
  // speech settles before the lookup.
  const [revealedFindings, setRevealedFindings] = useState<RevealedFinding[]>([]);
  const [notRecordedFindings, setNotRecordedFindings] = useState<string[]>([]);
  const [heldForWorkup, setHeldForWorkup] = useState<HeldWorkupItem[]>([]);
  const [blockedByStage, setBlockedByStage] = useState<string[]>([]);
  const [overriddenWorkupKeys, setOverriddenWorkupKeys] = useState<string[]>([]);
  const overriddenWorkupKeysRef = useRef<string[]>([]);
  overriddenWorkupKeysRef.current = overriddenWorkupKeys;
  const revealedFindingsRef = useRef<RevealedFinding[]>([]);
  revealedFindingsRef.current = revealedFindings;
  const cancelledToolCallIdsRef = useRef<Set<string>>(new Set());
  // User turn already released by the `release_findings` tool: the transcript
  // keyword matcher must not run in parallel for that same turn (including when
  // the voice transcript bubble finishes appending slightly after the tool call).
  const toolHandledMsgIdRef = useRef<string>("");
  const toolHandledAtRef = useRef<number>(0);
  const toolHandledStageRef = useRef<number>(-1);

  const hasStageResultsFromNurse = useMemo(
    () =>
      hasReceivedStageResultsFromNurse({
        revealedFindings,
        currentStageIndex: progress.currentStageIndex,
        allowPhysical: currentStagePermissions.allowPhysical,
        allowDiagnostics: currentStagePermissions.allowDiagnostics,
        stageTitle: currentStage?.title,
      }),
    [
      revealedFindings,
      progress.currentStageIndex,
      currentStagePermissions.allowPhysical,
      currentStagePermissions.allowDiagnostics,
      currentStage?.title,
    ],
  );
  const awaitingNurseResults = stageExpectsNurseResults && !hasStageResultsFromNurse;
  awaitingNurseResultsRef.current = awaitingNurseResults;

  // Track which VET-directed user messages have already been handed over to the Nurse
  // so clicking Nurse auto-populates tests discussed with the Tutor without repeating them.
  const handedOverVetMsgIdsRef = useRef<Set<string>>(
    new Set(
      initialMessages
        .filter(
          (m) =>
            m.role === "user" &&
            (m.personaRoleKey === "veterinarian" ||
              String(m.personaRoleKey ?? "").startsWith("veterinarian-")),
        )
        .map((m) => m.id),
    ),
  );
  const lastHandoverQueryByStageRef = useRef<Map<number, string>>(new Map());
  const pendingNurseAnnouncementRef = useRef<{
    stageIndex: number;
    personaRoleKey: string;
    triggerText: string;
    userCountAtQueue: number;
  } | null>(null);
  const [pendingNurseAnnouncementNonce, setPendingNurseAnnouncementNonce] = useState(0);

  const allStageTitles = useMemo(
    () => progress.stages.map((s) => s.title || ""),
    [progress.stages],
  );

  // Synchronous mirrors used to guard in-flight findings responses against
  // cross-stage, cross-case, or corrected-turn updates without discarding valid
  // same-stage results when another transcript message arrives mid-flight.
  const activeCaseIdRef = useRef(caseItem.id);
  activeCaseIdRef.current = caseItem.id;
  const activeStageIndexRef = useRef(progress.currentStageIndex);
  activeStageIndexRef.current = progress.currentStageIndex;
  const currentStageRef = useRef(currentStage);
  currentStageRef.current = currentStage;
  const allStageTitlesRef = useRef(allStageTitles);
  allStageTitlesRef.current = allStageTitles;
  const structuredFindingsRef = useRef(caseItem.structuredFindings);
  structuredFindingsRef.current = caseItem.structuredFindings;
  const currentStageClinicalMsgsRef = useRef<ClinicalMsgSnapshot[]>([]);
  const latestMessagesRef = useRef(live.messages);
  latestMessagesRef.current = live.messages;
  const inFlightFindingsSignatureRef = useRef<string | null>(null);
  const lastEmptyRequestMsgIdRef = useRef<string | null>(null);
  const [emptyRequestSyncNonce, setEmptyRequestSyncNonce] = useState(0);

  const mergeRevealedFindings = useCallback((items: RevealedFinding[], stageIdx: number) => {
    if (items.length === 0) return;
    setRevealedFindings((prev) => {
      const byKey = new Map(prev.map((f, idx) => [f.key, idx]));
      const next = [...prev];
      let changed = false;
      const now = Date.now();
      for (const it of items) {
        if (!it?.key) continue;
        const existingIdx = byKey.get(it.key);
        if (existingIdx === undefined) {
          byKey.set(it.key, next.length);
          next.push({ ...it, revealedAt: now, stageIndex: stageIdx });
          changed = true;
        } else {
          const cur = next[existingIdx];
          const shouldUpgradeSimulated = cur.simulated === true && it.simulated !== true;
          if (
            shouldUpgradeSimulated ||
            (!cur.referenceRange && it.referenceRange) ||
            (!cur.category && it.category) ||
            (!cur.panelId && it.panelId) ||
            (!cur.abnormalFlag && it.abnormalFlag)
          ) {
            next[existingIdx] = {
              ...cur,
              ...(shouldUpgradeSimulated ? { value: it.value, simulated: it.simulated } : {}),
              referenceRange: shouldUpgradeSimulated
                ? (it.referenceRange ?? cur.referenceRange)
                : (cur.referenceRange ?? it.referenceRange),
              category: cur.category ?? it.category,
              panelId: cur.panelId ?? it.panelId,
              panelTitle: cur.panelTitle ?? it.panelTitle,
              abnormalFlag: shouldUpgradeSimulated
                ? (it.abnormalFlag ?? cur.abnormalFlag)
                : (cur.abnormalFlag ?? it.abnormalFlag),
            };
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, []);

  // Ensure findings panel starts completely empty at the beginning of a consultation (stage 0)
  // and clear stage-scoped notices and pending debounce state on stage/case transitions.
  useEffect(() => {
    if (findingsTimerRef.current) {
      clearTimeout(findingsTimerRef.current);
      findingsTimerRef.current = null;
    }
    inFlightFindingsSignatureRef.current = null;
    lastEmptyRequestMsgIdRef.current = null;
    setNotRecordedFindings([]);
    setHeldForWorkup([]);
    setBlockedByStage([]);
    if (progress.currentStageIndex === 0) {
      setRevealedFindings([]);
      setOverriddenWorkupKeys([]);
    }
  }, [caseItem.id, progress.currentStageIndex]);

  // Clear any pending debounce timer strictly on unmount so ordinary assistant /
  // tutor transcript updates do not cancel a pending clinical request timer.
  useEffect(() => {
    return () => {
      if (findingsTimerRef.current) {
        clearTimeout(findingsTimerRef.current);
        findingsTimerRef.current = null;
      }
    };
  }, []);

  const handleReleaseHeldItem = useCallback((key: string) => {
    setOverriddenWorkupKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }, []);

  const isClinicalStaffUserMessage = (
    m: { role: string; stageIndex?: number; content?: string; personaRoleKey?: string },
    stageIdx: number,
  ): boolean => {
    if (m.role !== "user" || m.stageIndex !== stageIdx || !m.content?.trim()) return false;
    const rk = String(m.personaRoleKey ?? "").trim();
    if (!rk) {
      return isClinicalDataStaffRole(resolveLivePersonaRoleKey(progress.stages[stageIdx]));
    }
    return isClinicalDataStaffRole(rk);
  };

  // Prime the signature with the INITIAL transcript's clinical user messages (including
  // full content so in-place interim→final updates and language rewrites ALWAYS trigger).
  const initClinicalSig = initialMessages
    .filter((m) => isClinicalStaffUserMessage(m, progress.currentStageIndex))
    .map((m) => `${m.id}:${m.content.trim()}`)
    .join("\n");
  const findingsSignatureRef = useRef<string>(`${progress.currentStageIndex}||${initClinicalSig}|`);
  const findingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const findingsRequestSeqRef = useRef(0);
  useEffect(() => {
    const msgs = live.messages;
    if (msgs.length === 0) return;

    // Only evaluate user requests sent in the CURRENT stage to clinical data staff
    // (Nurse / Lab Tech). Never pull questions directed to the Owner or Veterinary Tutor,
    // so conceptual discussion with the Tutor never auto-populates the Result Panel.
    const stageClinicalMsgs = msgs.filter((m) =>
      isClinicalStaffUserMessage(m, progress.currentStageIndex),
    );
    const stageClinicalSnapshots: ClinicalMsgSnapshot[] = stageClinicalMsgs.map((m) => ({
      id: m.id,
      content: m.content.trim(),
    }));
    currentStageClinicalMsgsRef.current = stageClinicalSnapshots;

    const clinicalSig = stageClinicalSnapshots
      .map((m) => `${m.id}:${m.content}`)
      .join("\n");
    const lastStageClinicalAssistantIdx = (() => {
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (
          m.role !== "user" &&
          m.stageIndex === progress.currentStageIndex &&
          isClinicalDataStaffRole(m.personaRoleKey)
        ) {
          return i;
        }
      }
      return -1;
    })();
    const lastStageClinicalAssistant =
      lastStageClinicalAssistantIdx !== -1 ? msgs[lastStageClinicalAssistantIdx] : undefined;
    const lastClinicalMsgPreview = stageClinicalMsgs[stageClinicalMsgs.length - 1];
    const lastClinicalMsgIdx = lastClinicalMsgPreview
      ? msgs.findIndex((m) => m.id === lastClinicalMsgPreview.id)
      : -1;
    const assistantRepliedAfterLastUser =
      lastStageClinicalAssistantIdx !== -1 &&
      lastClinicalMsgIdx !== -1 &&
      lastStageClinicalAssistantIdx > lastClinicalMsgIdx;

    const isRetryOrRelayUserMsg = Boolean(
      lastClinicalMsgPreview && isRetryOrPanelFollowUp(lastClinicalMsgPreview.content),
    );
    // Sync against the Nurse's reply ONLY on:
    //  (a) explicit retry / "check again" / "not in panel" follow-ups, OR
    //  (b) a first request with explicit clinical-request intent whose transcript
    //      lookup just returned 0 items (e.g. ASR mangled "FWEC"), once the Nurse
    //      finishes replying after that turn.
    // Ordinary Nurse replies after a successful lookup do NOT change `signature`.
    const isUnresolvedFirstRequestSync = Boolean(
      lastClinicalMsgPreview &&
        assistantRepliedAfterLastUser &&
        lastEmptyRequestMsgIdRef.current === lastClinicalMsgPreview.id &&
        hasExplicitFindingsRequestIntent(lastClinicalMsgPreview.content),
    );
    const assistantSyncSig =
      lastStageClinicalAssistant &&
      stageClinicalMsgs.length > 0 &&
      (isRetryOrRelayUserMsg || isUnresolvedFirstRequestSync)
        ? `${lastStageClinicalAssistant.id}:${lastStageClinicalAssistant.content.trim().length}`
        : "";
    const overrideSig = overriddenWorkupKeys.slice().sort().join(",");
    const signature = `${progress.currentStageIndex}|${overrideSig}|${clinicalSig}|${assistantSyncSig}`;
    if (
      shouldSkipFindingsLookup({
        signature,
        completedSignature: findingsSignatureRef.current,
        inFlightSignature: inFlightFindingsSignatureRef.current,
      })
    ) {
      return;
    }

    const currentStage = progress.stages[progress.currentStageIndex];
    const normalizedCurrentStageType = resolveLiveStageType(currentStage);
    const isNonOwnerTutorTeamCase = isNonOwnerTutorTeamRoles(caseItem.selectedPersonaRoles);
    const stagePermissions = resolveStageDataPermissions(
      currentStage?.settings,
      normalizedCurrentStageType,
      { isNonOwnerTutorCase: isNonOwnerTutorTeamCase },
    );
    const stageAllowsAnyData =
      stagePermissions.allowPhysical || stagePermissions.allowDiagnostics;
    let savedHandoverQuery =
      lastHandoverQueryByStageRef.current.get(progress.currentStageIndex) ?? "";
    if (!savedHandoverQuery && isRetryOrRelayUserMsg) {
      // Reload/resume safety: recover same-stage un-negated Vet test requests if
      // the in-memory handover map is empty on an explicit retry.
      const recovered = extractPendingVetRequestQuery({
        messages: msgs,
        currentStageIndex: progress.currentStageIndex,
        alreadyHandedOverIds: new Set(),
      }).query;
      if (recovered) {
        savedHandoverQuery = recovered;
        lastHandoverQueryByStageRef.current.set(progress.currentStageIndex, recovered);
      }
    }
    const hasWorkupOverrides = overriddenWorkupKeys.length > 0;
    if (
      !stageAllowsAnyData ||
      (stageClinicalMsgs.length === 0 && !(hasWorkupOverrides && savedHandoverQuery))
    ) {
      findingsSignatureRef.current = signature;
      inFlightFindingsSignatureRef.current = null;
      return;
    }

    const lastAssistant =
      lastStageClinicalAssistant ?? [...msgs].reverse().find((m) => m.role !== "user");
    const lastClinicalMsg = stageClinicalMsgs[stageClinicalMsgs.length - 1];
    const snapshotLastMsg: ClinicalMsgSnapshot | null = lastClinicalMsg
      ? { id: lastClinicalMsg.id, content: lastClinicalMsg.content.trim() }
      : null;
    // Derive role from the clinical message itself (not a stale activePersonaKey closure)
    // so switching back to the Veterinary Tutor during the 180ms debounce never drops the lookup.
    const requestRoleKey = lastClinicalMsg?.personaRoleKey || activePersonaKeyRef.current;
    const requestCaseId = caseItem.id;
    const requestStageIndex = progress.currentStageIndex;

    // Collect consecutive clinical user utterances in the latest request burst
    // (e.g. voice pauses split across two adjacent user bubbles before the nurse replies).
    const latestBurst: string[] = [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.stageIndex !== progress.currentStageIndex) continue;
      if (m.role !== "user") {
        if (latestBurst.length > 0) break;
        continue;
      }
      if (!isClinicalStaffUserMessage(m, progress.currentStageIndex)) {
        if (latestBurst.length > 0) break;
        continue;
      }
      latestBurst.unshift(m.content.trim());
    }

    if (findingsTimerRef.current) {
      clearTimeout(findingsTimerRef.current);
      findingsTimerRef.current = null;
    }
    inFlightFindingsSignatureRef.current = signature;
    const reqSeq = ++findingsRequestSeqRef.current;

    // An assistant message on its own is not a student request: only use it as a
    // recovery signal (mangled ASR, "check again") when the student spoke in this
    // request burst. Prevents panel lookups from Nurse greetings or the student's
    // own thanks/acknowledgement turns.
    const hasStudentBurst = latestBurst.length > 0;
    if (!hasStudentBurst && !(hasWorkupOverrides && savedHandoverQuery)) {
      findingsSignatureRef.current = signature;
      return;
    }

    const executeLookup = async (attempt: number) => {
      try {
        // Tool-first: when `release_findings` already released this turn, the
        // transcript keyword matcher must not add lookalike rows in parallel.
        if (
          wasTurnHandledByFindingsTool({
            lastClinicalMsgId: snapshotLastMsg?.id ?? "",
            toolHandledMsgId: toolHandledMsgIdRef.current,
            isRetryOrPanelFollowUp: isRetryOrRelayUserMsg,
            toolHandledAtMs: toolHandledAtRef.current,
            nowMs: Date.now(),
            toolHandledStageIndex: toolHandledStageRef.current,
            currentStageIndex: requestStageIndex,
          })
        ) {
          findingsSignatureRef.current = signature;
          if (inFlightFindingsSignatureRef.current === signature) {
            inFlightFindingsSignatureRef.current = null;
          }
          return;
        }
        // Keep the most recent 1800 chars so late requests in long multi-loop fluid stages
        // are never truncated; carry forward same-stage Tutor handover tests on both
        // workup overrides AND explicit "check again" retries without repeating the name.
        const { userText, latestUserText } = buildClinicalLookupQueries({
          stageClinicalMsgs: stageClinicalSnapshots,
          latestBurst,
          stageHandoverQuery: savedHandoverQuery,
          isRetryOrRelay: isRetryOrRelayUserMsg,
          hasWorkupOverrides,
        });

        const accessToken = await getAccessToken().catch(() => null);
        const res = await fetch("/api/live/findings", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({
            caseId: requestCaseId,
            userText,
            latestUserText,
            assistantText: lastAssistant?.content ?? "",
            stageType: normalizedCurrentStageType,
            stageId: currentStage?.id ?? "",
            stageIndex: requestStageIndex,
            stageTitle: currentStage?.title ?? "",
            allStageTitles,
            personaRoleKey: requestRoleKey,
            enforceWorkupOrder: true,
            overriddenWorkupKeys,
            revealedFindings: revealedFindingsRef.current.map((f) => ({
              key: f.sourceKey ?? f.key,
              label: f.label,
              source: f.source,
              category: f.category,
              panelId: f.panelId,
            })),
          }),
        });
        const preJsonAction = classifyFindingsResponseAction({
          reqSeq,
          latestReqSeq: findingsRequestSeqRef.current,
          requestCaseId,
          currentCaseId: activeCaseIdRef.current,
          requestStageIndex,
          currentStageIndex: activeStageIndexRef.current,
          snapshotLastMsg,
          currentStageClinicalMsgs: currentStageClinicalMsgsRef.current,
        });
        if (preJsonAction === "discard") {
          if (inFlightFindingsSignatureRef.current === signature) {
            inFlightFindingsSignatureRef.current = null;
          }
          return;
        }
        if (!res.ok) {
          console.warn("[findings] lookup failed:", res.status);
          if (preJsonAction === "apply_all") {
            // Retry once on transient server errors instead of permanently marking complete
            if (attempt === 0 && res.status >= 500) {
              findingsTimerRef.current = setTimeout(() => {
                void executeLookup(1);
              }, 1500);
            } else {
              inFlightFindingsSignatureRef.current = null;
            }
          }
          return;
        }
        const data = await res.json();
        const action = classifyFindingsResponseAction({
          reqSeq,
          latestReqSeq: findingsRequestSeqRef.current,
          requestCaseId,
          currentCaseId: activeCaseIdRef.current,
          requestStageIndex,
          currentStageIndex: activeStageIndexRef.current,
          snapshotLastMsg,
          currentStageClinicalMsgs: currentStageClinicalMsgsRef.current,
        });
        if (action === "discard") {
          if (inFlightFindingsSignatureRef.current === signature) {
            inFlightFindingsSignatureRef.current = null;
          }
          return;
        }
        const items = scopeVisitResults(
          Array.isArray(data.items) ? data.items : [], resultVisitsRef.current,
          requestStageIndex, structuredFindingsRef.current,
        );
        if (action === "merge_items_only") {
          // Preserve valid revealed results found by an earlier same-stage lookup
          // even after another transcript update started a newer request, without
          // overwriting transient notices or the newer signature.
          mergeRevealedFindings(items, requestStageIndex);
          return;
        }
        if (inFlightFindingsSignatureRef.current === signature) {
          inFlightFindingsSignatureRef.current = null;
        }
        findingsSignatureRef.current = signature;
        const rawNotRecorded: string[] = Array.isArray(data.notRecorded)
          ? data.notRecorded.filter(
              (s: unknown): s is string => typeof s === "string" && s.trim().length > 0,
            )
          : [];
        const rawHeld: HeldWorkupItem[] = Array.isArray(data.heldForWorkup)
          ? data.heldForWorkup.filter(
              (h: unknown): h is HeldWorkupItem =>
                Boolean(h) &&
                typeof h === "object" &&
                typeof (h as HeldWorkupItem).key === "string" &&
                typeof (h as HeldWorkupItem).label === "string",
            )
          : [];
        const rawBlocked: string[] = Array.isArray(data.blockedByStage)
          ? data.blockedByStage.filter(
              (s: unknown): s is string => typeof s === "string" && s.trim().length > 0,
            )
          : [];
        console.log(
          `[findings] revealed: ${items.length} | held: ${rawHeld.length} | blocked: ${rawBlocked.length} | notRecorded: ${rawNotRecorded.length} | matcher=${data.debug?.matcher ?? "unknown"} stage=${data.debug?.stageType} physEntries=${data.debug?.physEntries} diagEntries=${data.debug?.diagEntries ?? 0} physAllowed=${data.debug?.physAllowed} diagAllowed=${data.debug?.diagAllowed}`,
          items,
          rawHeld,
          rawNotRecorded,
        );
        const existingKeysBefore = new Set(revealedFindingsRef.current.map((f) => f.key));
        const hasFreshItems = items.some((it) => it?.key && !existingKeysBefore.has(it.key));
        if (
          snapshotLastMsg &&
          !hasFreshItems &&
          rawHeld.length === 0 &&
          rawBlocked.length === 0 &&
          !assistantRepliedAfterLastUser &&
          hasExplicitFindingsRequestIntent(snapshotLastMsg.content)
        ) {
          lastEmptyRequestMsgIdRef.current = snapshotLastMsg.id;
          // If the Nurse finished replying *while* this initial lookup was in flight,
          // schedule one recovery re-check using that reply text.
          const latestMsgs = latestMessagesRef.current;
          const userIdxNow = latestMsgs.findIndex((m) => m.id === snapshotLastMsg.id);
          const hasReplyNow =
            userIdxNow !== -1 &&
            latestMsgs.slice(userIdxNow + 1).some(
              (m) =>
                m.role !== "user" &&
                m.stageIndex === requestStageIndex &&
                isClinicalDataStaffRole(m.personaRoleKey),
            );
          if (hasReplyNow) {
            setEmptyRequestSyncNonce((n) => n + 1);
          }
        } else if (
          hasFreshItems ||
          rawHeld.length > 0 ||
          rawBlocked.length > 0 ||
          assistantRepliedAfterLastUser ||
          (snapshotLastMsg && lastEmptyRequestMsgIdRef.current !== snapshotLastMsg.id)
        ) {
          lastEmptyRequestMsgIdRef.current = null;
        }
        const currentResults = resultsForVisit(
          revealedFindingsRef.current, resultVisits, resultVisits[resultVisits.length - 1].start,
        );
        const nextKnownLabels = new Set(
          currentResults.map((f) => f.label.trim().toLowerCase()),
        );
        const nextKnownPanels = new Set(
          currentResults
            .map((f) => (f.panelId || f.panelTitle || "").trim().toLowerCase())
            .filter(Boolean),
        );
        for (const it of items) {
          if (it?.label) nextKnownLabels.add(it.label.trim().toLowerCase());
          if (it?.panelId) nextKnownPanels.add(it.panelId.trim().toLowerCase());
          if (it?.panelTitle) nextKnownPanels.add(it.panelTitle.trim().toLowerCase());
        }
        mergeRevealedFindings(items, requestStageIndex);
        setHeldForWorkup(rawHeld);
        setBlockedByStage(Array.from(new Set(rawBlocked)));
        const dedupedNotRecorded: string[] = [];
        const seenNotRecorded = new Set<string>();
        for (const label of rawNotRecorded) {
          const clean = label.trim();
          const lower = clean.toLowerCase();
          const alreadyCoveredByLabelOrPanel =
            nextKnownLabels.has(lower) ||
            nextKnownPanels.has(lower) ||
            (/\bfwec\b|fa?ecal\s+(?:worm\s+)?egg/i.test(lower) && nextKnownPanels.has("fwec")) ||
            (/\bba?ermann\b/i.test(lower) && nextKnownPanels.has("baermann")) ||
            (/\btrach(?:eal)?\s+wash\b/i.test(lower) && nextKnownPanels.has("tracheal_wash")) ||
            (/\b(?:bronchoalveolar|\bbal\b)\b/i.test(lower) && nextKnownPanels.has("bal"));
          if (!clean || seenNotRecorded.has(lower) || alreadyCoveredByLabelOrPanel) continue;
          seenNotRecorded.add(lower);
          dedupedNotRecorded.push(clean);
        }
        setNotRecordedFindings((prev) => {
          if (
            prev.length === dedupedNotRecorded.length &&
            prev.every((v, idx) => v === dedupedNotRecorded[idx])
          ) {
            return prev;
          }
          return dedupedNotRecorded;
        });
      } catch {
        if (reqSeq === findingsRequestSeqRef.current) {
          if (attempt === 0) {
            findingsTimerRef.current = setTimeout(() => {
              void executeLookup(1);
            }, 1500);
          } else if (inFlightFindingsSignatureRef.current === signature) {
            inFlightFindingsSignatureRef.current = null;
          }
        }
      }
    };

    findingsTimerRef.current = setTimeout(() => {
      findingsTimerRef.current = null;
      void executeLookup(0);
    }, 180);
  }, [
    live.messages,
    caseItem.id,
    caseItem.selectedPersonaRoles,
    progress.currentStageIndex,
    progress.stages,
    allStageTitles,
    overriddenWorkupKeys,
    mergeRevealedFindings,
    emptyRequestSyncNonce,
    resultVisits,
  ]);

  // Auto-save messages debounced 2s after last change
  useEffect(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (live.messages.length > 0) {
        saveProgress(progress.currentStageIndex, live.messages, timeSpentRef.current);
      }
    }, 2000);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [live.messages, progress.currentStageIndex, saveProgress]);

  // P2.6: Stage completion evaluation
  const stageEval = useMemo(() => {
    return emitStageEvaluation(caseItem.id, progress.currentStageIndex, live.messages);
  }, [caseItem.id, progress.currentStageIndex, live.messages]);

  // F-flow: when the conversation orients toward the NEXT stage's domain,
  // unlock "Next Stage" (with the hint) even before the turn minimum.
  const [stageOriented, setStageOriented] = useState(false);
  useEffect(() => {
    setStageOriented(false);
  }, [progress.currentStageIndex]);

  const canAdvanceEval = stageEval?.status === "ready" || progress.canAdvance || stageOriented;

  // Synchronous mirror of whether the student explicitly wants the mic open.
  // Prevents auto-reconnect, initial connect, stage advance, or lingering audio
  // frames from ever sending voice audio once the microphone is turned off.
  const micEnabledRef = useRef(true);

  // Wire mic audio to live session (hard-gated against paused / text / mic-off states)
  useEffect(() => {
    let chunkCount = 0;
    mic.onAudioData?.((chunk) => {
      if (isPausedRef.current || isTextModeRef.current || !micEnabledRef.current) {
        return;
      }
      chunkCount++;
      if (chunkCount <= 3) {
        console.log("[Session] Mic chunk sent:", chunk.byteLength, "bytes (#" + chunkCount + ")");
      }
      live.sendAudio(chunk);
    });
  }, [mic, live]);

  // Wire live audio output to player (streaming per chunk for low latency)
  useEffect(() => {
    live.setOnAudio((chunk) => {
      player.enqueue(chunk);
    });
  }, [live, player]);

  // Barge-in: when the model is interrupted, drop any audio still queued
  // locally so the cut-off turn stops sounding immediately.
  useEffect(() => {
    live.setOnInterrupted(() => {
      player.stop();
    });
  }, [live, player]);

  // Phase 2: Gemini Live tool-calling (`release_findings`) for Nurse / Lab Tech.
  // Executes the exact structured/physical lookup BEFORE sending the tool response
  // so the Result Panel is already updated before the Nurse speaks her confirmation.
  useEffect(() => {
    live.setOnToolCallCancellation((ids) => {
      for (const id of ids) {
        cancelledToolCallIdsRef.current.add(id);
      }
    });

    const handleToolCalls = async (calls: LiveToolFunctionCall[]) => {
      const responses: Array<{ id: string; name: string; response: Record<string, unknown> }> = [];
      for (const call of calls) {
        if (cancelledToolCallIdsRef.current.has(call.id)) {
          cancelledToolCallIdsRef.current.delete(call.id);
          continue;
        }
        if (call.name !== RELEASE_FINDINGS_TOOL_NAME) {
          responses.push({
            id: call.id,
            name: call.name,
            response: { status: "error", error: `Unsupported tool "${call.name}"` },
          });
          continue;
        }

        const requestCaseId = activeCaseIdRef.current;
        const requestStageIndex = activeStageIndexRef.current;
        const stageSnapshot = currentStageRef.current;
        const parsed = parseReleaseFindingsToolArgs(call.args);
        console.log("[findings-tool] release_findings:", {
          reportIds: parsed.reportIds,
          diagnosticTests: parsed.diagnosticTests,
          physicalParameters: parsed.physicalParameters,
        });
        const stageClinicalMsgs = currentStageClinicalMsgsRef.current;
        const turnMsgId =
          stageClinicalMsgs.length > 0
            ? stageClinicalMsgs[stageClinicalMsgs.length - 1].id
            : "";
        const query = buildFindingsQueryFromToolArgs(parsed, structuredFindingsRef.current);

        // Cancel any pending debounced transcript lookup immediately and mark this
        // stage turn as tool-owned while the lookup runs so voice transcription tail
        // updates never race the tool call.
        if (query.hasAnyRequest) {
          toolHandledAtRef.current = Date.now();
          toolHandledStageRef.current = requestStageIndex;
          if (turnMsgId) {
            toolHandledMsgIdRef.current = turnMsgId;
          }
          if (findingsTimerRef.current) {
            clearTimeout(findingsTimerRef.current);
            findingsTimerRef.current = null;
          }
        }

        if (!query.hasAnyRequest) {
          responses.push({
            id: call.id,
            name: call.name,
            response: {
              status: "no_request",
              newly_added_to_panel: [],
              already_displayed_in_panel: [],
              instruction:
                "No specific test or exam parameter was specified. Ask briefly which specific parameter or test the student wants.",
            },
          });
          continue;
        }

        try {
          const previousKeys = new Set(revealedFindingsRef.current.map((f) => f.key));
          const accessToken = await getAccessToken().catch(() => null);
          const res = await fetch("/api/live/findings", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
            },
            body: JSON.stringify({
              caseId: requestCaseId,
              isToolCall: true,
              requestedReportIds: query.requestedReportIds,
              requestedDiagnosticTests: query.requestedDiagnosticTests,
              // The tool can echo a combined report title. Only the current student turn
              // can disambiguate the requested assay, never a previous nurse exchange.
              studentRequest: latestMessagesRef.current.at(-1)?.id === turnMsgId &&
                latestMessagesRef.current.at(-1)?.stageIndex === requestStageIndex
                ? stageClinicalMsgs.at(-1)?.content : undefined,
              userText: query.userText,
              latestUserText: query.latestUserText,
              stageType: resolveLiveStageType(stageSnapshot),
              stageId: stageSnapshot?.id ?? "",
              stageIndex: requestStageIndex,
              stageTitle: stageSnapshot?.title ?? "",
              allStageTitles: allStageTitlesRef.current,
              personaRoleKey: activePersonaKeyRef.current,
              enforceWorkupOrder: true,
              overriddenWorkupKeys: overriddenWorkupKeysRef.current,
              revealedFindings: revealedFindingsRef.current.map((f) => ({
                key: f.sourceKey ?? f.key,
                label: f.label,
                source: f.source,
                category: f.category,
                panelId: f.panelId,
              })),
            }),
          });

          // Drop stale result if user barged in / cancelled or changed stage/case while in flight
          if (
            cancelledToolCallIdsRef.current.has(call.id) ||
            requestCaseId !== activeCaseIdRef.current ||
            requestStageIndex !== activeStageIndexRef.current
          ) {
            cancelledToolCallIdsRef.current.delete(call.id);
            continue;
          }

          if (!res.ok) {
            responses.push({
              id: call.id,
              name: call.name,
              response: {
                status: "error",
                error: `Lookup failed (HTTP ${res.status})`,
                instruction:
                  "Apologise briefly that the Result Panel could not be updated right now and ask the student to try again.",
              },
            });
            continue;
          }

          // Tool-first: this turn is now owned by the tool. Refresh the latest clinical
          // message ID (in case the voice transcript arrived while the fetch was in flight)
          // and drop any pending debounced lookup.
          const latestStageClinicalMsgs = currentStageClinicalMsgsRef.current;
          const latestTurnMsgId =
            latestStageClinicalMsgs.length > 0
              ? latestStageClinicalMsgs[latestStageClinicalMsgs.length - 1].id
              : turnMsgId;
          toolHandledMsgIdRef.current = latestTurnMsgId || turnMsgId;
          toolHandledAtRef.current = Date.now();
          toolHandledStageRef.current = requestStageIndex;
          if (findingsTimerRef.current) {
            clearTimeout(findingsTimerRef.current);
            findingsTimerRef.current = null;
          }

          const data = await res.json();
          const items = scopeVisitResults(
            Array.isArray(data.items) ? data.items : [], resultVisitsRef.current,
            requestStageIndex, structuredFindingsRef.current,
          );
          const rawHeld: HeldWorkupItem[] = Array.isArray(data.heldForWorkup)
            ? data.heldForWorkup.filter(
                (h: unknown): h is HeldWorkupItem =>
                  Boolean(h) &&
                  typeof h === "object" &&
                  typeof (h as HeldWorkupItem).key === "string" &&
                  typeof (h as HeldWorkupItem).label === "string",
              )
            : [];
          const rawBlocked: string[] = Array.isArray(data.blockedByStage)
            ? data.blockedByStage.filter(
                (s: unknown): s is string => typeof s === "string" && s.trim().length > 0,
              )
            : [];
          const rawNotRecorded: string[] = Array.isArray(data.notRecorded)
            ? data.notRecorded.filter(
                (s: unknown): s is string => typeof s === "string" && s.trim().length > 0,
              )
            : [];

          // Update the Result Panel IMMEDIATELY before returning the tool response
          if (items.length > 0) {
            mergeRevealedFindings(items, requestStageIndex);
          }
          if (rawHeld.length > 0) {
            setHeldForWorkup(rawHeld);
          }
          if (rawBlocked.length > 0) {
            setBlockedByStage(Array.from(new Set(rawBlocked)));
          }
          if (rawNotRecorded.length > 0 && items.length === 0) {
            setNotRecordedFindings(Array.from(new Set(rawNotRecorded)));
          } else if (items.length > 0) {
            setNotRecordedFindings([]);
          }

          responses.push({
            id: call.id,
            name: call.name,
            response: formatFindingsToolResponseForNurse({
              items,
              previousKeys,
              heldForWorkup: rawHeld,
              blockedByStage: rawBlocked,
              notRecorded: rawNotRecorded,
            }),
          });
        } catch (err) {
          if (cancelledToolCallIdsRef.current.has(call.id)) {
            cancelledToolCallIdsRef.current.delete(call.id);
            continue;
          }
          console.error("[findings-tool] release_findings execution failed:", err);
          responses.push({
            id: call.id,
            name: call.name,
            response: {
              status: "error",
              error: err instanceof Error ? err.message : "Lookup error",
              instruction:
                "State briefly that there was a temporary issue updating the Result Panel and ask the student to repeat the request.",
            },
          });
        }
      }

      if (responses.length > 0) {
        live.sendToolResponse(responses);
      }
    };

    live.setOnToolCall((calls) => {
      void handleToolCalls(calls);
    });

    return () => {
      live.setOnToolCall(null);
      live.setOnToolCallCancellation(null);
    };
  }, [live, mergeRevealedFindings]);

  // Echo guard: track when the persona's audio is actually playing locally so
  // mic pickups of the model's own voice are never transcribed as user input.
  useEffect(() => {
    player.setOnPlayingChange((playing) => {
      live.setModelAudioActive(playing);
    });
    return () => {
      player.setOnPlayingChange(null);
      live.setModelAudioActive(false);
    };
  }, [live, player]);

  // Known persona names: lets the hook strip speaker-label artifacts
  // ("Martin Lambert: ...") copied from the replayed transcript format.
  useEffect(() => {
    const names = Object.values(personaDirectory)
      .map((p) => p.displayName)
      .filter((n): n is string => Boolean(n));
    live.setKnownPersonaNames(names);
  }, [personaDirectory, live]);

  // Connect when persona becomes available
  const hasConnectedRef = useRef(false);
  const retryCountRef = useRef(0);
  useEffect(() => {
    if (!isRecheckTransition) return;
    userInitiatedDisconnectRef.current = true;
    hasConnectedRef.current = false;
    retryCountRef.current = 0;
    setInitError(null);
    setShowAdvanceConfirm(false);
    micEnabledRef.current = false;
    live.setMicInputEnabled(false);
    mic.stop();
    live.sendAudioStreamEnd();
    player.stop();
    live.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecheckTransition, progress.currentStageIndex]);
  useEffect(() => {
    if (!persona) return;
    // If a previous attempt was aborted (e.g. persona changed while the token
    // fetch was in flight) and the session never connected, allow a fresh one.
    if (hasConnectedRef.current && live.status === "idle") {
      hasConnectedRef.current = false;
    }
    if (hasConnectedRef.current) return;

    let cancelled = false;
    hasConnectedRef.current = true;

    async function init() {
      try {
        if (!persona) return;
        const accessToken = await getAccessToken().catch(() => null);

        console.log("[Session] Fetching token for case:", caseItem.id);
        const tokenRes = await fetch("/api/live/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({ caseId: caseItem.id }),
        });

        if (!tokenRes.ok) {
          const err = await tokenRes.json().catch(() => ({ error: `HTTP ${tokenRes.status}` }));
          throw new Error(err.error ?? "Failed to get token");
        }

        const { token } = await tokenRes.json();
        if (cancelled) return;
        console.log("[Session] Got token, connecting with persona:", persona.displayName);
        await live.connect(token, persona);
        userInitiatedDisconnectRef.current = false;
        // Mark this persona as already connected so the persona-switch effect
        // does NOT treat the initial connection as a handoff (that made the
        // owner answer the HANDOFF goodbye instead of the first-contact greeting).
        switchedPersonaRoleRef.current = `${persona.roleKey}:${progress.currentStageIndex}`;

        if (!isPausedRef.current && !isTextModeRef.current && micEnabledRef.current) {
          live.setMicInputEnabled(true);
          await mic.start();
        } else {
          live.setMicInputEnabled(false);
        }

        // F2.1: If this is a resumed session, replay the persisted transcript
        // so the model keeps continuity instead of starting from zero; only
        // greet with the owner trigger on a truly fresh session.
        if (live.messages.length > 0) {
          live.sendContext(
            buildConversationContext(live.messages, {
              viewerRoleKey: persona.roleKey,
              revealedFindings: revealedFindingsRef.current,
              structuredFindingTitles: (caseItem.structuredFindings ?? []).map((b) => b.title),
              currentStageIndex: progress.currentStageIndex,
              allStageTitles,
              pacingStatus: buildCurrentPacingStatus(),
              earlierMentionedTests: extractEarlierDeferredTests({
                messages: live.messages,
                stages: progress.stages,
                currentStageIndex: progress.currentStageIndex,
                revealedFindings: revealedFindingsRef.current,
                isNonOwnerTutorCase: isTutorNurseCase,
              }),
            }),
          );
        } else if (persona.roleKey === "owner") {
          // The model often opens spontaneously; nudge with the trigger only
          // if it hasn't spoken after a grace period (prevents the double
          // greeting: spontaneous + triggered).
          const countAtConnect = assistantCountRef.current;
          setTimeout(() => {
            if (live.status === "connected" && assistantCountRef.current === countAtConnect) {
              live.sendText(
                "[SYS_TRIGGER] This is the FIRST contact with the veterinarian. Greet them in ONE short sentence: state your exact name, your animal's name, and the main concern. Then stop and wait."
              );
            }
          }, 4500);
        }
      } catch (err) {
        if (!cancelled) {
          console.error("[Session] Init failed:", err);
          hasConnectedRef.current = false;
          setInitError(err instanceof Error ? err.message : "Failed to start the session. Please reload and try again.");
        }
      }
    }

    init();

    return () => {
      cancelled = true;
      // No teardown here: persona changes (stage advance or manual switch) are
      // handled by switchPersona below, and the hooks tear down on unmount.
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persona, live.status, initRetryNonce]);

  // Stop auto-reconnect after unmount (end session / navigate away)
  useEffect(() => {
    return () => {
      userInitiatedDisconnectRef.current = true;
    };
  }, []);

  // Auto-reconnect on unexpected disconnect
  useEffect(() => {
    if (userInitiatedDisconnectRef.current) return;
    if (live.status === "connected") {
      retryCountRef.current = 0;
      return;
    }
    if (live.status !== "disconnected" || !persona) return;
    if (retryCountRef.current >= 3) return;

    const delay = Math.min(2000 * Math.pow(2, retryCountRef.current), 10000);
    const attempt = retryCountRef.current + 1;
    retryCountRef.current = attempt;
    console.log(`[Session] Reconnecting in ${delay}ms (attempt ${attempt})`);

    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled || !persona) return;
      hasConnectedRef.current = false;
      try {
        const accessToken = await getAccessToken().catch(() => null);
        const tokenRes = await fetch("/api/live/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({ caseId: caseItem.id }),
        });
        if (!tokenRes.ok) throw new Error(`Reconnect failed: HTTP ${tokenRes.status}`);
        const { token } = await tokenRes.json();
        if (cancelled) return;
        console.log("[Session] Reconnected with persona:", persona.displayName);
        await live.connect(token, persona);
        switchedPersonaRoleRef.current = `${persona.roleKey}:${progress.currentStageIndex}`;
        if (!isPausedRef.current && !isTextModeRef.current && micEnabledRef.current) {
          live.setMicInputEnabled(true);
          await mic.start();
        } else {
          live.setMicInputEnabled(false);
        }
        // F2.1: Restore continuity after an unexpected disconnect by replaying
        // the conversation so far; skip the greeting trigger (the session is
        // not starting over).
        if (live.messages.length > 0) {
          live.sendContext(
            buildConversationContext(live.messages, {
              viewerRoleKey: persona.roleKey,
              revealedFindings: revealedFindingsRef.current,
              structuredFindingTitles: (caseItem.structuredFindings ?? []).map((b) => b.title),
              currentStageIndex: progress.currentStageIndex,
              allStageTitles,
              pacingStatus: buildCurrentPacingStatus(),
              earlierMentionedTests: extractEarlierDeferredTests({
                messages: live.messages,
                stages: progress.stages,
                currentStageIndex: progress.currentStageIndex,
                revealedFindings: revealedFindingsRef.current,
                isNonOwnerTutorCase: isTutorNurseCase,
              }),
            }),
          );
        } else if (persona.roleKey === "owner") {
          live.sendText(
            "[SYS_TRIGGER] This is the FIRST contact with the veterinarian. Greet them in ONE short sentence: state your exact name, your animal's name, and the main concern. Then stop and wait."
          );
        }
      } catch (err) {
        if (!cancelled) {
          console.error("[Session] Reconnect attempt failed:", err);
          hasConnectedRef.current = false;
        }
      }
    }, delay);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.status, persona]);

  // P3.5: Show persona joining visual on stage change (skip initial mount)
  const prevPersonaRoleRef = useRef<string | null>(null);
  const hasMountedPersonaRef = useRef(false);
  useEffect(() => {
    if (persona) {
      if (!hasMountedPersonaRef.current) {
        // First persona assignment — don't show joining banner
        hasMountedPersonaRef.current = true;
        prevPersonaRoleRef.current = persona.roleKey;
        return;
      }
      if (persona.roleKey !== prevPersonaRoleRef.current) {
        const newName = persona.displayName;
        setPersonaJoining(newName);
        prevPersonaRoleRef.current = persona.roleKey;
        const t = setTimeout(() => setPersonaJoining(null), 2500);
        return () => clearTimeout(t);
      }
    }
  }, [persona]);

  // Switch persona whenever the effective persona changes: on stage advance AND
  // on manual OWNER↔NURSE↔LAB switches (override is reset on stage change).
  const switchedPersonaRoleRef = useRef<string | null>(null);
  // Tracks the last stage index for which the Veterinary Tutor received an explicit
  // [STAGE TIMER RESET] banner (covers both VET→VET inline stage switches AND
  // advancing while on NURSE before clicking back to VET).
  const lastVetResetStageRef = useRef<number>(initialStageIndex);
  // Set when the stage index changes so the incoming persona (any role) opens
  // the conversation. Only FORWARD movement is a handoff: going back to an
  // earlier stage must NOT tell that persona to "step aside and stay silent".
  const stageAdvancePendingRef = useRef(false);
  const prevStageIndexRef = useRef(initialStageIndex);
  // Automatic Tutor stage-opening briefing: tracks which stages Dr. Aaron has already
  // introduced so Stage 1 (on fresh start) and each forward stage advance get ONE calm
  // 1-2 sentence overview without ever auto-swapping away from the Nurse.
  const briefedStagesRef = useRef<Set<number>>(
    new Set(initialMessages.length > 0 ? [initialStageIndex] : []),
  );
  const [pendingTutorBriefingStage, setPendingTutorBriefingStage] = useState<number | null>(
    initialMessages.length === 0 ? initialStageIndex : null,
  );
  useEffect(() => {
    if (progress.currentStageIndex !== prevStageIndexRef.current) {
      const movedForward = progress.currentStageIndex > prevStageIndexRef.current;
      stageAdvancePendingRef.current = movedForward;
      prevStageIndexRef.current = progress.currentStageIndex;
      if (movedForward && !briefedStagesRef.current.has(progress.currentStageIndex)) {
        setPendingTutorBriefingStage(progress.currentStageIndex);
      } else {
        setPendingTutorBriefingStage(null);
      }
      if (isTutorNurseCase) {
        // Preserve whichever persona (VET or NURSE) the student is currently speaking with —
        // switching between Vet and Nurse is strictly manual.
        setActivePersonaRole((prev) => prev ?? activePersonaKey);
      } else {
        setActivePersonaRole(null);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress.currentStageIndex, isTutorNurseCase]);

  useEffect(() => {
    if (!persona) return;
    const personaStageKey = `${persona.roleKey}:${progress.currentStageIndex}`;
    if (personaStageKey === switchedPersonaRoleRef.current) return;

    if (live.status === "connected") {
      // Detect stage change so same-voice WebSocket sessions receive an explicit
      // [STAGE TIMER RESET] banner clearing any prior stage's overtime history.
      const prevSwitched = switchedPersonaRoleRef.current;
      const prevStageFromKey = prevSwitched ? Number(prevSwitched.split(":").pop()) : null;
      const isTargetVet =
        persona.roleKey === "veterinarian" || persona.roleKey.startsWith("veterinarian-");
      const stageChanged =
        (prevStageFromKey !== null &&
          Number.isFinite(prevStageFromKey) &&
          prevStageFromKey !== progress.currentStageIndex) ||
        (isTargetVet && lastVetResetStageRef.current !== progress.currentStageIndex);
      if (isTargetVet) {
        lastVetResetStageRef.current = progress.currentStageIndex;
      }

      // Commit the switch only when it actually runs, so a switch requested
      // while reconnecting is retried once the status flips to connected.
      switchedPersonaRoleRef.current = personaStageKey;
      // Replay the transcript so a voice-change reconnect (owner↔nurse↔lab)
      // keeps continuity instead of treating the stage change as first contact.
      live.switchPersona(
        persona,
        buildConversationContext(live.messages, {
          viewerRoleKey: persona.roleKey,
          revealedFindings: revealedFindingsRef.current,
          structuredFindingTitles: (caseItem.structuredFindings ?? []).map((b) => b.title),
          currentStageIndex: progress.currentStageIndex,
          allStageTitles,
          pacingStatus: buildCurrentPacingStatus({ justEnteredNewStage: stageChanged }),
          earlierMentionedTests: extractEarlierDeferredTests({
            messages: live.messages,
            stages: progress.stages,
            currentStageIndex: progress.currentStageIndex,
            revealedFindings: revealedFindingsRef.current,
            isNonOwnerTutorCase: isTutorNurseCase,
          }),
        }),
      );

      // Nudge only on FORWARD stage movement for standard (non-Tutor+Nurse) cases.
      // On Tutor + Nurse cases, persona switching is manual and we never inject the
      // canned handoff script ("I'm ready to assist...") that talks over the student.
      if (stageAdvancePendingRef.current && !isTutorNurseCase) {
        stageAdvancePendingRef.current = false;
        const stageTitle = progress.stages[progress.currentStageIndex]?.title ?? "";
        const nextSettings = progress.stages[progress.currentStageIndex]?.settings as
          | Record<string, unknown>
          | undefined;
        const nextType =
          normalizeStageType(typeof nextSettings?.stage_type === "string" ? nextSettings.stage_type : "") ||
          inferStageTypeFromText(`${progress.stages[progress.currentStageIndex]?.title ?? ""} ${progress.stages[progress.currentStageIndex]?.description ?? ""}`);
        // Stage-specific ask so the incoming persona opens with the RIGHT move.
        const handoffAsk: Record<string, string> = {
          history: "Ask the veterinarian what history they would like to take.",
          physical: "Say: \"I'm ready to assist with the examination, Doctor. Please request the specific parameters you want to appear in the test panel.\"",
          diagnostic: "Ask the veterinarian which differentials or diagnostics they are considering.",
          laboratory: "Say: \"I'm ready to assist with laboratory testing, Doctor. Please request the specific tests or panels you want to appear in the test panel.\"",
          treatment: "Ask the veterinarian FOR THE TREATMENT PLAN (e.g. 'So doctor, what's the treatment plan?').",
          communication: "Invite the veterinarian to explain the plan and prognosis to the owner.",
        };
        const ask = handoffAsk[nextType] ?? "Acknowledge the handoff briefly and invite the veterinarian to proceed.";
        const countAtSwitch = assistantCountRef.current;
        const userCountAtSwitch = userCountRef.current;
        setTimeout(() => {
          if (
            live.status === "connected" &&
            assistantCountRef.current === countAtSwitch &&
            userCountRef.current === userCountAtSwitch
          ) {
            live.sendText(
              `[HANDOFF] The consultation has now moved to the "${stageTitle}" stage. ${ask} Reply with ONE short sentence in YOUR OWN role. Do NOT re-introduce yourself and do NOT keep discussing the previous stage.`
            );
          }
        }, 2500);
      } else {
        stageAdvancePendingRef.current = false;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persona, live.status]);

  // P1.5 + F2.2: Turn count derived from the transcript. Only user messages
  // belonging to the CURRENT stage count, so resumed sessions don't unlock
  // "Next Stage" with historical turns from earlier stages.
  useEffect(() => {
    const stageTurns = live.messages.filter(
      (m) => m.role === "user" && m.stageIndex === progress.currentStageIndex
    ).length;
    progress.syncTurnCount(stageTurns);
  }, [live.messages, progress.currentStageIndex, progress]);

  // Semi-automatic stage swap: once the conversation is oriented to the next
  // stage AND the completion criteria are met, open the confirmation banner
  // so the student only presses "Yes, advance". Disabled on Tutor + Nurse cases
  // so fluid back-and-forth reasoning never pops up unwanted stage swaps.
  const autoConfirmStageRef = useRef<number>(-1);
  useEffect(() => {
    if (isTutorNurseCase) return;
    if (
      nextStage &&
      stageOriented &&
      progress.canAdvance &&
      autoConfirmStageRef.current !== progress.currentStageIndex
    ) {
      autoConfirmStageRef.current = progress.currentStageIndex;
      setShowAdvanceConfirm(true);
    }
  }, [stageOriented, progress.canAdvance, progress.currentStageIndex, nextStage, isTutorNurseCase]);

  // Ported from live: the mic button doubles as a speak/write mode toggle.
  // isTextModeRef mirrors the state so reconnect/pause flows never silently
  // restart the microphone while the student is writing.
  const isTextModeRef = useRef(false);
  const setTextMode = useCallback((v: boolean) => {
    isTextModeRef.current = v;
    setIsTextMode(v);
  }, []);
  const startMicIfInteractive = useCallback(async () => {
    if (isPausedRef.current || isTextModeRef.current || !micEnabledRef.current) return;
    live.setMicInputEnabled(true);
    await mic.start();
  }, [live, mic]);

  const stopMicExplicitly = useCallback(() => {
    micEnabledRef.current = false;
    live.setMicInputEnabled(false);
    mic.stop();
    live.sendAudioStreamEnd();
  }, [live, mic]);

  const handleToggleMic = useCallback(async () => {
    if (isPaused) return; // paused: mic stays off
    if (isTextMode) {
      micEnabledRef.current = true;
      live.setMicInputEnabled(true);
      setTextMode(false);
      await mic.start();
      return;
    }

    // If mic permission was denied / failed to start, allow retrying on tap.
    if (!mic.isRecording && (mic.hasPermission === false || Boolean(mic.error))) {
      micEnabledRef.current = true;
      live.setMicInputEnabled(true);
      await mic.start();
      return;
    }

    // Otherwise stop immediately (also cancels any in-flight getUserMedia/addModule)
    // and switch cleanly to text mode so nothing can keep listening.
    stopMicExplicitly();
    setTextMode(true);
  }, [isTextMode, live, mic, isPaused, setTextMode, stopMicExplicitly]);

  // Ported from live: send typed messages through the live session.
  const handleSendText = useCallback(() => {
    const message = textInput.trim();
    if (!message || !isTextMode) return;
    if (isPausedRef.current) return; // paused: no input reaches the model

    live.sendText(message);
    setTextInput("");
  }, [isTextMode, live, textInput]);

  const handleConfirmAdvance = useCallback(() => {
    setShowAdvanceConfirm(false);
    // Resume the session if it was paused (preserving text/mic-off mode if active before pause).
    if (isPausedRef.current) {
      isPausedRef.current = false;
      setIsPaused(false);
      player.setMuted(isMuted);
      if (wasInTextModeBeforePauseRef.current) {
        micEnabledRef.current = false;
        live.setMicInputEnabled(false);
        setTextMode(true);
      } else {
        micEnabledRef.current = true;
        void startMicIfInteractive();
      }
    }
    // Advance FIRST — the case must never stall on a save error.
    // Reset the stage wall-clock synchronously BEFORE advancing so the very first
    // render of the new stage starts with its full suggested time and cleared alarms.
    const nextIndex = progress.currentStageIndex + 1;
    resetStageTimerForIndex(nextIndex);
    progress.advanceStage();
    void saveProgress(nextIndex, live.messages, timeSpentRef.current).catch(() => {});
  }, [progress, saveProgress, live, player, isMuted, setTextMode, startMicIfInteractive, resetStageTimerForIndex]);

  const handleContinueRecheck = useCallback(() => {
    if (!nextStage) return;
    isPausedRef.current = false;
    setIsPaused(false);
    const shouldResumeMic = !isTextModeRef.current;
    micEnabledRef.current = shouldResumeMic;
    live.setMicInputEnabled(shouldResumeMic);
    player.setMuted(isMuted);
    const nextIndex = progress.currentStageIndex + 1;
    resetStageTimerForIndex(nextIndex);
    progress.advanceStage();
    void saveProgress(nextIndex, live.messages, timeSpentRef.current).catch(() => {});
  }, [nextStage, progress, saveProgress, live, player, isMuted, resetStageTimerForIndex]);

  const handleCancelAdvance = useCallback(() => {
    setShowAdvanceConfirm(false);
    setShowAdvanceHint(false);
    setDismissedAdvanceStageIndex(progress.currentStageIndex);
    const currentInvite = nextStage
      ? nextStageInvitationId(live.messages, progress.currentStageIndex)
      : null;
    if (currentInvite) {
      setAcknowledgedNextStageInviteId(currentInvite);
    }
    // Staying in the current stage also works during overtime.
    if (isPausedRef.current) {
      isPausedRef.current = false;
      setIsPaused(false);
      player.setMuted(isMuted);
      if (wasInTextModeBeforePauseRef.current) {
        micEnabledRef.current = false;
        live.setMicInputEnabled(false);
        setTextMode(true);
      } else {
        micEnabledRef.current = true;
        void startMicIfInteractive();
      }
    }
  }, [live, player, isMuted, setTextMode, startMicIfInteractive, nextStage, progress.currentStageIndex]);

  // MANUAL-ONLY STAGE TRANSITIONS: NLP intent detection still runs for
  // orientation hints and logging, but no longer auto-advances.
  // Instead, when intent is detected, show the confirmation banner so the
  // student must explicitly click to advance.
  const initialLastUser = initialMessages.filter((m) => m.role === "user").slice(-1)[0];
  const intentProcessedSigRef = useRef<string>(
    initialLastUser ? `${initialLastUser.id}:${initialLastUser.content.length}` : ""
  );
  useEffect(() => {
    if (!nextStage) return;
    const userMsgs = live.messages.filter((m) => m.role === "user");
    const last = userMsgs[userMsgs.length - 1];
    if (!last) return;
    const signature = `${last.id}:${last.content.length}`;
    if (intentProcessedSigRef.current === signature) return;
    intentProcessedSigRef.current = signature;

    const settings = nextStage.settings as Record<string, unknown> | undefined;
    const stageType =
      normalizeStageType(typeof settings?.stage_type === "string" ? settings.stage_type : "") ||
      inferStageTypeFromText(`${nextStage.title ?? ""} ${nextStage.description ?? ""}`);

    // Generic explicit request: "next stage" — show confirmation banner.
    if (/\b(?:the )?next (?:stage|phase)\b|\bsiguient(?:e|es) (?:etapa|fase|paso)\b/i.test(last.content)) {
      console.log("[Session] Generic next-stage request detected (manual mode) ->", last.content);
      setShowAdvanceConfirm(true);
      return;
    }

    // Orientation unlock: softer signals enable "Next Stage" + hint.
    const orientationPattern = stageType ? STAGE_ORIENTATION_PATTERNS[stageType] : undefined;
    if (orientationPattern?.test(last.content)) {
      setStageOriented(true);
    }

    const pattern = stageType ? STAGE_INTENT_PATTERNS[stageType] : undefined;
    const matched = Boolean(pattern?.test(last.content));
    console.log(
      "[intent]",
      JSON.stringify({
        stageType,
        nextStageTitle: nextStage.title,
        matched,
        text: last.content.slice(0, 80),
      })
    );
    // Stage-specific intent detected: show confirmation banner instead of auto-advancing.
    // On Tutor + Nurse cases, keep stage advancement purely manual (only explicit "next stage" triggers the banner).
    if (!isTutorNurseCase && pattern && matched) {
      setShowAdvanceConfirm(true);
    }
  }, [live.messages, nextStage, handleConfirmAdvance, isTutorNurseCase]);

  const handleEndSession = useCallback(async () => {
    userInitiatedDisconnectRef.current = true;
    stopMicExplicitly();
    const finalMessages = [...live.messages];

    if (finalMessages.length > 0) {
      await saveProgress(progress.currentStageIndex, finalMessages, timeSpentRef.current);
    }

    live.disconnect();

    try {
      const accessToken = await getAccessToken().catch(() => null);

      await fetch("/api/live/session", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          attemptId,
          currentStageIndex: progress.currentStageIndex,
          status: "completed",
          messages: finalMessages,
          promptTokens: live.tokenUsage.promptTokens,
          completionTokens: live.tokenUsage.completionTokens,
        }),
      });
    } catch {
      // non-critical
    }

    onSessionEnd?.(finalMessages, { revealedFindings: [...revealedFindingsRef.current] });
  }, [stopMicExplicitly, live, attemptId, progress.currentStageIndex, saveProgress, onSessionEnd]);

  const handleToggleMute = useCallback(() => {
    const next = !isMuted;
    setIsMuted(next);
    player.setMuted(next);
  }, [isMuted, player]);

  // F5.2: Manual barge-in — cut the persona off and drop queued audio.
  const handleInterrupt = useCallback(() => {
    live.interrupt();
    player.stop();
  }, [live, player]);

  // Pause: stop the mic, silence the avatar and block ALL input; the session
  // stays connected but nothing reaches the model until resumed.
  const isPausedRef = useRef(false);
  const wasInTextModeBeforePauseRef = useRef(false);
  const handleTogglePause = useCallback(() => {
    const next = !isPaused;
    isPausedRef.current = next;
    setIsPaused(next);
    if (next) {
      wasInTextModeBeforePauseRef.current = isTextModeRef.current;
      live.interrupt();
      player.stop();
      player.setMuted(true);
      stopMicExplicitly();
      setIsTextMode(false);
      isTextModeRef.current = false;
    } else {
      player.setMuted(isMuted);
      if (wasInTextModeBeforePauseRef.current) {
        micEnabledRef.current = false;
        live.setMicInputEnabled(false);
        setTextMode(true);
      } else {
        micEnabledRef.current = true;
        live.setMicInputEnabled(true);
        void mic.start();
      }
    }
  }, [isPaused, isMuted, live, mic, player, setTextMode, stopMicExplicitly]);

  // P3.4: Stage advance with confirmation. In the LAST stage the button
  // finishes the case and opens the AI feedback instead.
  const handleAdvanceClick = useCallback(() => {
    const currentInvite = nextStage
      ? nextStageInvitationId(live.messages, progress.currentStageIndex)
      : null;
    if (currentInvite) {
      setAcknowledgedNextStageInviteId(currentInvite);
    }
    if (nextStage) {
      setShowAdvanceConfirm(true);
      return;
    }
    void handleEndSession();
  }, [nextStage, live.messages, progress.currentStageIndex, handleEndSession]);

  // Restart: persist any unsaved transcript turns, complete the current attempt,
  // and reload so a fresh one starts.
  const handleConfirmRestartCase = useCallback(async () => {
    if (!attemptLimitStatus.canRestart) {
      setShowRestartConfirm(false);
      return;
    }
    setIsRestarting(true);
    userInitiatedDisconnectRef.current = true;
    stopMicExplicitly();
    const snapshotMessages = [...live.messages];
    if (snapshotMessages.length > 0) {
      try {
        await saveProgress(progress.currentStageIndex, snapshotMessages, timeSpentRef.current);
      } catch {
        // best-effort save before restart
      }
    }
    live.disconnect();
    try {
      const accessToken = await getAccessToken().catch(() => null);
      await fetch("/api/live/session", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          attemptId,
          status: "completed",
          promptTokens: live.tokenUsage.promptTokens,
          completionTokens: live.tokenUsage.completionTokens,
        }),
      });
    } catch {
      // reload regardless — worst case the same attempt resumes
    }
    try {
      const nextUrl = new URL(window.location.href);
      if (nextUrl.searchParams.has("attempt")) {
        nextUrl.searchParams.delete("attempt");
        window.location.assign(nextUrl.toString());
        return;
      }
    } catch {
      // fall through to reload
    }
    window.location.reload();
  }, [attemptLimitStatus.canRestart, stopMicExplicitly, live, attemptId, progress.currentStageIndex, saveProgress]);

  const handleRequestRestartCase = useCallback(() => {
    setShowRestartConfirm(true);
  }, []);

  // Suggested-pacing Tutor guidance: never auto-advance or talk during pauses / mic-off
  // group discussions. Approaching sends a silent note (turnComplete: false); elapsed
  // highlights Next Stage immediately and queues ONE gentle Tutor voice suggestion once
  // the student is actively connected with Dr. Aaron and idle between turns.
  useEffect(() => {
    if (
      pendingElapsedPromptStageRef.current !== null &&
      pendingElapsedPromptStageRef.current !== progress.currentStageIndex
    ) {
      pendingElapsedPromptStageRef.current = null;
    }
  }, [progress.currentStageIndex]);

  // Stabilize primitive/callback fields from `useGeminiLive()` so the 1-second
  // wall-clock timer tick (`setSessionElapsedSeconds`) NEVER resets delayed
  // one-shot effects (such as the 1-second Tutor stage-opening briefing timer!).
  const liveStatus = live.status;
  const liveIsSpeaking = live.isSpeaking;
  const liveHasPendingInput = Boolean(live.pendingInput);
  const liveSendText = live.sendText;
  const liveSendPacingUpdate = live.sendPacingUpdate;
  const liveSendPanelStatusUpdate = live.sendPanelStatusUpdate;
  const lastSyncedNursePanelSigRef = useRef<string>("");
  const liveMessagesRef = useRef(live.messages);
  liveMessagesRef.current = live.messages;
  const liveStatusRef = useRef(liveStatus);
  liveStatusRef.current = liveStatus;
  const liveIsSpeakingRef = useRef(liveIsSpeaking);
  liveIsSpeakingRef.current = liveIsSpeaking;
  const liveHasPendingInputRef = useRef(liveHasPendingInput);
  liveHasPendingInputRef.current = liveHasPendingInput;

  // Keep the active Nurse/Lab Tech silently synchronized with every parameter
  // currently displayed in the Result Panel (`turnComplete: false`) so they
  // immediately know when respiratory or lab results have already been provided
  // instead of replying "wait, I will provide them".
  useEffect(() => {
    if (!isViewingClinicalStaff || liveStatus !== "connected") {
      lastSyncedNursePanelSigRef.current = "";
      return;
    }
    if (revealedFindings.length === 0) return;
    const panelSig = `${activePersonaKey}|${progress.currentStageIndex}|${revealedFindings.map((f) => f.key).join(",")}`;
    if (panelSig === lastSyncedNursePanelSigRef.current) return;
    lastSyncedNursePanelSigRef.current = panelSig;
    const labelList = revealedFindings
      .slice(-40)
      .map((f) => `${f.label} (${f.source === "physical" ? "Exam" : "Lab/Diag"})`)
      .join(", ");
    liveSendPanelStatusUpdate(
      `The following items are ALREADY displayed in the student's Result Panel right now: ${labelList}. ONLY items named in this list count as displayed — never claim a parameter, test, or value is already in the panel if it is not listed here. If the student asks for an item in this list again, calmly confirm it is already visible in the Result Panel instead of saying you still need to provide it. Only read a specific value aloud if the student explicitly says it is missing from their panel or asks you to read it aloud.`,
    );
    // Never show the stale "not recorded" chip for an item the student can already see.
    const syncedLabels = new Set(revealedFindings.map((f) => f.label.trim().toLowerCase()));
    const syncedPanels = new Set(
      revealedFindings
        .map((f) => (f.panelId || f.panelTitle || "").trim().toLowerCase())
        .filter(Boolean),
    );
    setNotRecordedFindings((prev) =>
      prev.filter((label) => {
        const lower = label.trim().toLowerCase();
        return !syncedLabels.has(lower) && !syncedPanels.has(lower);
      }),
    );
  }, [
    isViewingClinicalStaff,
    liveStatus,
    activePersonaKey,
    progress.currentStageIndex,
    revealedFindings,
    liveSendPanelStatusUpdate,
  ]);

  useEffect(() => {
    if (stageTimerMode !== "suggested") {
      setStageTimeReachedHint(false);
      pendingElapsedPromptStageRef.current = null;
      return;
    }
    const stageIdx = progress.currentStageIndex;

    if (pacingMilestone !== "elapsed") {
      // Always switch off the overtime alarm immediately when back on time
      // (e.g. entering a new stage with fresh time or extending duration).
      setStageTimeReachedHint(false);
      if (pendingElapsedPromptStageRef.current === stageIdx) {
        pendingElapsedPromptStageRef.current = null;
      }
    }

    if (
      pacingMilestone === "approaching" &&
      approachingSentStageRef.current !== stageIdx &&
      liveStatus === "connected" &&
      isViewingVet
    ) {
      approachingSentStageRef.current = stageIdx;
      liveSendPacingUpdate(buildCurrentPacingStatus());
      return;
    }

    if (pacingMilestone === "elapsed") {
      // Never flag elapsed if the timer ref still belongs to an earlier stage.
      if (prevTimedStageRef.current.index !== stageIdx) return;
      // Do NOT propose moving to Next Stage until required results from the nurse
      // have been received in this stage (manual Next Stage button stays clickable).
      if (awaitingNurseResults) {
        setStageTimeReachedHint(false);
        return;
      }
      setStageTimeReachedHint(true);
      if (elapsedHintShownStageRef.current !== stageIdx) {
        elapsedHintShownStageRef.current = stageIdx;
        setShowAdvanceHint(true);
      }
      if (elapsedTriggeredStageRef.current !== stageIdx) {
        pendingElapsedPromptStageRef.current = stageIdx;
      }
    }
  }, [
    stageTimerMode,
    pacingMilestone,
    awaitingNurseResults,
    progress.currentStageIndex,
    liveStatus,
    liveSendPacingUpdate,
    isViewingVet,
    buildCurrentPacingStatus,
  ]);

  useEffect(() => {
    if (stageTimerMode !== "suggested" || !stageTimeReachedHint) return;
    const stageIdx = progress.currentStageIndex;

    const tryDeliverElapsedSuggestion = () => {
      if (pendingElapsedPromptStageRef.current !== stageIdx) return;
      if (prevTimedStageRef.current.index !== stageIdx) {
        pendingElapsedPromptStageRef.current = null;
        setStageTimeReachedHint(false);
        return;
      }
      // Double-check live wall-clock remaining seconds before firing any voice alert
      const liveRemaining =
        stageDurationRef.current - Math.floor((Date.now() - stageWallStartRef.current) / 1000);
      if (liveRemaining > 0) {
        pendingElapsedPromptStageRef.current = null;
        setStageTimeReachedHint(false);
        return;
      }
      if (elapsedTriggeredStageRef.current === stageIdx) {
        pendingElapsedPromptStageRef.current = null;
        return;
      }
      if (
        liveStatusRef.current !== "connected" ||
        isPausedRef.current ||
        !isViewingVet ||
        awaitingNurseResultsRef.current ||
        liveIsSpeakingRef.current ||
        liveHasPendingInputRef.current ||
        (!micEnabledRef.current && !isTextModeRef.current) ||
        liveMessagesRef.current.length === 0
      ) {
        return;
      }
      if (Date.now() - lastUserMessageTimeRef.current < 4000) return;

      elapsedTriggeredStageRef.current = stageIdx;
      pendingElapsedPromptStageRef.current = null;

      const stageTitle = currentStage?.title || `Stage ${stageIdx + 1}`;
      const clockText = sessionTotalText
        ? `${formatElapsedClock(sessionElapsedRef.current)} / ${sessionTotalText}`
        : formatElapsedClock(sessionElapsedRef.current);
      const triggerText = nextStage
        ? `[SYS_TRIGGER] Suggested time for "${stageTitle}" has been reached (overall case time: ${clockText}). In ONE brief, calm, supportive sentence, let the student know we've reached the suggested time for this stage and recommend clicking Next Stage to move on to "${nextStage.title}" whenever they are ready (or wrapping up one quick final thought first). Never claim the system advances automatically.`
        : `[SYS_TRIGGER] Suggested time for the final stage "${stageTitle}" has been reached (overall case time: ${clockText}). In ONE brief, calm, supportive sentence, let the student know we've reached the suggested time and recommend clicking End Session whenever they are ready to conclude and review feedback.`;
      liveSendText(triggerText);
    };

    tryDeliverElapsedSuggestion();
    const checkTimer = setInterval(tryDeliverElapsedSuggestion, 1000);
    return () => clearInterval(checkTimer);
  }, [
    stageTimerMode,
    stageTimeReachedHint,
    progress.currentStageIndex,
    liveStatus,
    liveSendText,
    isViewingVet,
    isPaused,
    currentStage?.title,
    nextStage,
    sessionTotalText,
  ]);

  // Automatic one-shot Tutor stage briefing 1 second after Stage 1 connects fresh
  // or after each forward Next Stage movement (no student prompt required).
  // Uses stable primitive deps (NOT the fresh-per-render `live` object) so the
  // 1-second wall-clock timer tick can never cancel the briefing timeout!
  // Keeps Vet<->Nurse switching strictly manual: if the student advances while on
  // Nurse, waits quietly until they click back to Vet. Never interrupts pauses.
  useEffect(() => {
    const stageIdx = progress.currentStageIndex;
    if (pendingTutorBriefingStage !== stageIdx) return;
    if (isRecheckTransition || !visiblePersonaRoles.includes("veterinarian")) {
      setPendingTutorBriefingStage(null);
      return;
    }
    if (briefedStagesRef.current.has(stageIdx)) {
      setPendingTutorBriefingStage(null);
      return;
    }
    const isVetRole = (role?: string | null) =>
      role === "veterinarian" || String(role ?? "").startsWith("veterinarian-");
    const vetAlreadySpokeOrAskedInStage = liveMessagesRef.current.some(
      (m) => m.stageIndex === stageIdx && isVetRole(m.personaRoleKey),
    );
    if (vetAlreadySpokeOrAskedInStage) {
      briefedStagesRef.current.add(stageIdx);
      setPendingTutorBriefingStage(null);
      return;
    }
    if (
      liveStatus !== "connected" ||
      !persona ||
      !isVetRole(persona.roleKey) ||
      !isViewingVet ||
      isPaused ||
      liveIsSpeaking ||
      liveHasPendingInput
    ) {
      return;
    }

    const expectedPersonaStageKey = `${persona.roleKey}:${stageIdx}`;
    const assistantAtSchedule = assistantCountRef.current;
    const userAtSchedule = userCountRef.current;

    const timer = setTimeout(() => {
      if (briefedStagesRef.current.has(stageIdx)) return;
      if (
        liveStatusRef.current !== "connected" ||
        isPausedRef.current ||
        liveIsSpeakingRef.current ||
        liveHasPendingInputRef.current ||
        switchedPersonaRoleRef.current !== expectedPersonaStageKey
      ) {
        return;
      }
      // Cancel if either Dr. Aaron already opened spontaneously or the student spoke.
      if (
        assistantCountRef.current !== assistantAtSchedule ||
        userCountRef.current !== userAtSchedule
      ) {
        briefedStagesRef.current.add(stageIdx);
        setPendingTutorBriefingStage(null);
        return;
      }

      briefedStagesRef.current.add(stageIdx);
      setPendingTutorBriefingStage(null);
      const earlierMentionedTests = extractEarlierDeferredTests({
        messages: liveMessagesRef.current,
        stages: progress.stages,
        currentStageIndex: stageIdx,
        revealedFindings: revealedFindingsRef.current,
        isNonOwnerTutorCase: isTutorNurseCase,
      });
      liveSendText(
        buildTutorStageBriefingTrigger({
          stageTitle: currentStage?.title || `Stage ${stageIdx + 1}`,
          stageDescription: currentStage?.description,
          suggestedMinutes:
            explicitStageSeconds !== null
              ? Math.round((explicitStageSeconds / 60) * 10) / 10
              : resolveStageDurationMinutes(currentStage),
          isFirstStage: stageIdx === 0,
          hasNurse:
            visiblePersonaRoles.includes("veterinary-nurse") ||
            visiblePersonaRoles.includes("lab-technician"),
          difficulty: caseItem.difficulty,
          earlierMentionedTests,
        }),
      );
    }, 1000);

    return () => clearTimeout(timer);
  }, [
    pendingTutorBriefingStage,
    progress.currentStageIndex,
    progress.stages,
    isRecheckTransition,
    isTutorNurseCase,
    visiblePersonaRoles,
    liveStatus,
    liveIsSpeaking,
    liveHasPendingInput,
    liveSendText,
    persona,
    isViewingVet,
    isPaused,
    currentStage,
    explicitStageSeconds,
    caseItem.difficulty,
  ]);

  // Automatic Vet -> Nurse test handover: when the student manually clicks the Nurse
  // (or Lab Tech) after discussing exam parameters / diagnostic tests with Dr. Aaron,
  // immediately populate those tests in the Result Panel (~1 ms fast path) and queue
  // ONE natural Nurse confirmation so the student never has to repeat the test names.
  useEffect(() => {
    if (!isViewingClinicalStaff) {
      pendingNurseAnnouncementRef.current = null;
      return;
    }
    if (!visiblePersonaRoles.includes("veterinarian")) return;
    const stageAllowsAnyData =
      currentStagePermissions.allowPhysical || currentStagePermissions.allowDiagnostics;
    if (!stageAllowsAnyData) return;

    const stageIdx = progress.currentStageIndex;
    const targetRoleKey = activePersonaKey;
    const { query, consumedMessageIds } = extractPendingVetRequestQuery({
      messages: live.messages,
      currentStageIndex: stageIdx,
      alreadyHandedOverIds: handedOverVetMsgIdsRef.current,
    });
    if (consumedMessageIds.length === 0) return;

    for (const id of consumedMessageIds) {
      handedOverVetMsgIdsRef.current.add(id);
    }
    if (!query) return;

    const prevSaved = lastHandoverQueryByStageRef.current.get(stageIdx);
    const mergedQuery = prevSaved ? `${prevSaved}, ${query}`.slice(-1200) : query;
    lastHandoverQueryByStageRef.current.set(stageIdx, mergedQuery);

    const userCountAtSwitch = userCountRef.current;

    void (async () => {
      try {
        const accessToken = await getAccessToken().catch(() => null);
        const res = await fetch("/api/live/findings", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({
            caseId: caseItem.id,
            userText: query,
            latestUserText: query,
            stageType: resolveLiveStageType(currentStage),
            stageId: currentStage?.id ?? "",
            stageIndex: stageIdx,
            stageTitle: currentStage?.title ?? "",
            allStageTitles,
            personaRoleKey: targetRoleKey,
            enforceWorkupOrder: true,
            isTutorHandover: true,
            overriddenWorkupKeys,
            revealedFindings: revealedFindingsRef.current.map((f) => ({
              key: f.sourceKey ?? f.key,
              label: f.label,
              source: f.source,
              category: f.category,
              panelId: f.panelId,
            })),
          }),
        });
        // Discard only if the user already switched to a different stage
        if (prevStageIndexRef.current !== stageIdx || !res.ok) return;
        const data = await res.json();
        if (prevStageIndexRef.current !== stageIdx) return;

        const items = scopeVisitResults(
          Array.isArray(data.items) ? data.items : [], resultVisitsRef.current,
          stageIdx, structuredFindingsRef.current,
        );
        const rawHeld: HeldWorkupItem[] = Array.isArray(data.heldForWorkup)
          ? data.heldForWorkup.filter(
              (h: unknown): h is HeldWorkupItem =>
                Boolean(h) &&
                typeof h === "object" &&
                typeof (h as HeldWorkupItem).key === "string" &&
                typeof (h as HeldWorkupItem).label === "string",
            )
          : [];

        const knownKeys = new Set(revealedFindingsRef.current.map((f) => f.key));
        const freshItems = items.filter((it) => it?.key && !knownKeys.has(it.key));

        if (freshItems.length > 0) {
          const now = Date.now();
          setRevealedFindings((prev) => {
            const existing = new Set(prev.map((f) => f.key));
            const toAdd = freshItems
              .filter((it) => !existing.has(it.key))
              .map((it) => ({ ...it, revealedAt: now, stageIndex: stageIdx }));
            return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
          });
        }
        if (rawHeld.length > 0) {
          setHeldForWorkup((prev) => {
            const existing = new Set(prev.map((h) => h.key));
            const next = [...prev];
            for (const h of rawHeld) {
              if (!existing.has(h.key)) next.push(h);
            }
            return next;
          });
        }

        if (Array.isArray(data.blockedByStage) && data.blockedByStage.length) {
          setBlockedByStage(data.blockedByStage.filter((label: unknown) => typeof label === "string"));
        }
        const triggerText = buildNurseHandoverAnnouncementTrigger({
          tutorDisplayName,
          releasedItems: freshItems,
          heldItems: rawHeld,
        });
        if (triggerText && activePersonaKeyRef.current === targetRoleKey) {
          pendingNurseAnnouncementRef.current = {
            stageIndex: stageIdx,
            personaRoleKey: targetRoleKey,
            triggerText,
            userCountAtQueue: userCountAtSwitch,
          };
          setPendingNurseAnnouncementNonce((n) => n + 1);
        }
      } catch {
        // Non-blocking: student can still ask the nurse normally if the lookup fails
      }
    })();
  }, [
    isViewingClinicalStaff,
    activePersonaKey,
    visiblePersonaRoles,
    currentStagePermissions.allowPhysical,
    currentStagePermissions.allowDiagnostics,
    progress.currentStageIndex,
    currentStage,
    caseItem.id,
    allStageTitles,
    overriddenWorkupKeys,
    tutorDisplayName,
    live.messages,
  ]);

  // Deliver the queued Nurse handover announcement once Gemini Live has finished
  // connecting/switching to the Nurse voice, without interrupting pauses or speech.
  useEffect(() => {
    const pending = pendingNurseAnnouncementRef.current;
    if (!pending) return;
    if (
      !isViewingClinicalStaff ||
      pending.stageIndex !== progress.currentStageIndex ||
      liveStatus !== "connected" ||
      !persona ||
      persona.roleKey !== pending.personaRoleKey ||
      isPaused ||
      liveIsSpeaking ||
      liveHasPendingInput
    ) {
      return;
    }

    const expectedKey = `${persona.roleKey}:${pending.stageIndex}`;
    const timer = setTimeout(() => {
      const current = pendingNurseAnnouncementRef.current;
      if (!current || current.stageIndex !== progress.currentStageIndex) return;
      if (
        liveStatusRef.current !== "connected" ||
        isPausedRef.current ||
        liveIsSpeakingRef.current ||
        liveHasPendingInputRef.current ||
        switchedPersonaRoleRef.current !== expectedKey
      ) {
        return;
      }
      // If the student already started speaking directly to the nurse, drop the auto-line
      // so Sarah answers their live question directly (results are already in the panel).
      if (userCountRef.current !== current.userCountAtQueue) {
        pendingNurseAnnouncementRef.current = null;
        return;
      }
      pendingNurseAnnouncementRef.current = null;
      liveSendText(current.triggerText);
    }, 650);

    return () => clearTimeout(timer);
  }, [
    pendingNurseAnnouncementNonce,
    isViewingClinicalStaff,
    progress.currentStageIndex,
    liveStatus,
    liveIsSpeaking,
    liveHasPendingInput,
    liveSendText,
    persona,
    isPaused,
  ]);

  // P3.6: Export handlers + click-outside close
  const exportMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showExportMenu) return;
    const handler = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showExportMenu]);
  const handleExportMarkdown = useCallback(() => {
    exportTranscriptToMarkdown(live.messages);
    setShowExportMenu(false);
  }, [live.messages]);

  const handleExportText = useCallback(() => {
    exportTranscriptToText(live.messages);
    setShowExportMenu(false);
  }, [live.messages]);

  const handleCopyTranscript = useCallback(async () => {
    await copyTranscriptToClipboard(live.messages);
    setCopied(true);
    setShowExportMenu(false);
    setTimeout(() => setCopied(false), 2000);
  }, [live.messages]);

  // Persona defs for the bottom switch area (reflects the case's selected personas)
  const personaDefs: LivePersonaDef[] = useMemo(() => {
    const active = persona?.roleKey ?? activePersonaKey;
    const activeIsVet = active === "veterinarian" || String(active ?? "").startsWith("veterinarian-");
    const exactMatchInVisible = visiblePersonaRoles.includes(active);

    return visiblePersonaRoles.map((roleKey) => {
      const uiMeta = getLivePersonaUiMeta(roleKey, personaDirectory[roleKey]);
      const isCurrent = exactMatchInVisible
        ? active === roleKey
        : roleKey === "veterinarian"
          ? activeIsVet
          : active === roleKey;
      return {
        roleKey,
        label: uiMeta.avatarLabel,
        portraitUrl: personaDirectory[roleKey]?.portraitUrl,
        fallbackText: uiMeta.fallbackText,
        isActive: isCurrent,
      };
    });
  }, [persona?.roleKey, activePersonaKey, personaDirectory, visiblePersonaRoles]);

  const personaCueTargets = useMemo(
    () =>
      visiblePersonaRoles.map((roleKey) => ({
        roleKey,
        label: getLivePersonaUiMeta(roleKey, personaDirectory[roleKey]).tabLabel,
        displayName: personaDirectory[roleKey]?.displayName,
      })),
    [visiblePersonaRoles, personaDirectory],
  );

  const activePersonaCue = useMemo(() => {
    const explicit = resolvePersonaCueInvitation({
      messages: live.messages,
      stageIndex: progress.currentStageIndex,
      activePersonaRoleKey: activePersonaKey,
      availablePersonas: personaCueTargets,
    });
    if (explicit && !acknowledgedPersonaCueIds.has(explicit.cueId)) {
      return explicit;
    }
    return resolveStagePersonaMismatchCue({
      stageIndex: progress.currentStageIndex,
      stagePersonaRoleKey: defaultStagePersonaRole,
      activePersonaRoleKey: activePersonaKey,
      visiblePersonaRoles,
      acknowledgedCueIds: acknowledgedPersonaCueIds,
    });
  }, [
    live.messages,
    progress.currentStageIndex,
    activePersonaKey,
    personaCueTargets,
    acknowledgedPersonaCueIds,
    defaultStagePersonaRole,
    visiblePersonaRoles,
  ]);

  const activePersonaCueRole = activePersonaCue?.targetRoleKey ?? null;

  const nextStageInvite = useMemo(() => {
    if (!nextStage || awaitingNurseResults) return null;
    return nextStageInvitationId(live.messages, progress.currentStageIndex);
  }, [nextStage, awaitingNurseResults, live.messages, progress.currentStageIndex]);

  const hasUnacknowledgedNextStageInvite = Boolean(
    nextStageInvite && nextStageInvite !== acknowledgedNextStageInviteId,
  );
  const advanceDismissedForStage = dismissedAdvanceStageIndex === progress.currentStageIndex;

  const shouldShowAdvanceHint = Boolean(
    nextStage &&
      !awaitingNurseResults &&
      !activePersonaCueRole &&
      (hasUnacknowledgedNextStageInvite ||
        showAdvanceConfirm ||
        (!advanceDismissedForStage &&
          (stageTimeReachedHint ||
            showAdvanceHint ||
            stageEval?.status === "ready" ||
            (stageOriented && progress.canAdvance)))),
  );

  const handleSelectPersona = useCallback(
    (roleKey: LivePersonaRoleKey) => {
      if (activePersonaCue && activePersonaCue.targetRoleKey === roleKey) {
        setAcknowledgedPersonaCueIds((prev) => {
          const next = new Set(prev);
          next.add(activePersonaCue.cueId);
          return next;
        });
      }
      if (roleKey === activePersonaKey && roleKey === persona?.roleKey) return; // already active
      setActivePersonaRole(roleKey);
    },
    [activePersonaKey, persona?.roleKey, activePersonaCue]
  );

  const waveformMode = live.isSpeaking
    ? ("speaking" as const)
    : mic.isRecording
      ? ("listening" as const)
      : ("idle" as const);

  // P3.8: Idle detection (no user messages in 30s)
  const isIdle =
    live.status === "connected" &&
    Date.now() - lastUserMessageTimeRef.current > 30_000 &&
    live.messages.length > 0;
  return (
    <div className="flex h-full bg-background">
      {/* P2.5: Progress Sidebar (resizable on desktop via right-edge drag handle) */}
      <ResizableSidebar className="hidden lg:block">
        <ProgressSidebar
          caseItem={caseItem}
          stages={progress.stages}
          currentStageIndex={progress.currentStageIndex}
          onStageSelect={(index) => {
            if (index < progress.currentStageIndex) {
              resetStageTimerForIndex(index);
              progress.setStageIndex(index);
            }
          }}
          guidedMode={guidedMode}
          onRestartCase={handleRequestRestartCase}
          isRestarting={isRestarting}
          attemptsUsed={attemptsUsed}
          maxAttempts={maxAttempts}
          hasCompletedWithFeedback={hasCompletedWithFeedback}
          stageSecondsLeft={effectiveStageSecondsLeft}
          stageDurationSeconds={effectiveStageDuration}
          stageTimerMode={stageTimerMode}
          stageDurationsSeconds={stageDurationsSeconds}
          sessionElapsedText={sessionElapsedText}
          sessionTotalText={sessionTotalText}
        />
      </ResizableSidebar>

      {/* F5.4: Progress Sidebar drawer (mobile) */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Case progress">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <div className="absolute left-0 top-0 h-full w-72 max-w-[85vw] shadow-xl">
            <ProgressSidebar
              caseItem={caseItem}
              stages={progress.stages}
              currentStageIndex={progress.currentStageIndex}
              onStageSelect={(index) => {
                if (index < progress.currentStageIndex) {
                  resetStageTimerForIndex(index);
                  progress.setStageIndex(index);
                }
                setSidebarOpen(false);
              }}
              guidedMode={guidedMode}
              onRestartCase={() => {
                setSidebarOpen(false);
                handleRequestRestartCase();
              }}
              isRestarting={isRestarting}
              attemptsUsed={attemptsUsed}
              maxAttempts={maxAttempts}
              hasCompletedWithFeedback={hasCompletedWithFeedback}
              stageSecondsLeft={effectiveStageSecondsLeft}
              stageDurationSeconds={effectiveStageDuration}
              stageTimerMode={stageTimerMode}
              stageDurationsSeconds={stageDurationsSeconds}
              sessionElapsedText={sessionElapsedText}
              sessionTotalText={sessionTotalText}
            />
          </div>
        </div>
      )}

      {/* Main content area */}
      <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
        {/* F5.4: sidebar toggle (mobile only) */}
        <div className="flex items-center px-2 pt-2 lg:hidden">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-full"
            aria-label="Toggle case progress"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen((prev) => !prev)}
          >
            <PanelLeft className="h-4 w-4" />
          </Button>
        </div>
        {isRecheckTransition ? (
          <div className="flex flex-1 items-center justify-center overflow-y-auto px-4 py-8">
            <section aria-labelledby="recheck-transition-title" className="w-full max-w-2xl rounded-2xl border-2 border-orange-400 bg-orange-50 p-6 shadow-lg dark:border-orange-600 dark:bg-orange-950/50 sm:p-10">
              <div className="mb-3 text-sm font-semibold uppercase tracking-wide text-orange-800 dark:text-orange-200">Case progression</div>
              <h1 id="recheck-transition-title" className="mb-5 text-2xl font-bold text-orange-950 dark:text-orange-50 sm:text-3xl">
                {currentStage?.title || "Recheck transition"}
              </h1>
              <p className="whitespace-pre-wrap text-lg leading-relaxed text-orange-950 dark:text-orange-50">
                {currentStage?.transitionMessage?.trim() || "Continue to the recheck encounter."}
              </p>
              <Button onClick={handleContinueRecheck} disabled={!nextStage} className="mt-8 min-h-12 bg-orange-600 px-6 text-white hover:bg-orange-700">
                Continue to {nextStage?.title ?? "recheck"}
              </Button>
            </section>
          </div>
        ) : <>
        {/* P3.5: Persona joining banner */}
        {personaJoining && (
          <div
            aria-live="polite"
            className="flex items-center justify-center gap-2 bg-blue-50 dark:bg-blue-950/30 px-4 py-2 animate-in fade-in slide-in-from-top-2 duration-300"
          >
            <span className="text-sm font-medium text-blue-700 dark:text-blue-300">
              {personaJoining} is joining…
            </span>
          </div>
        )}

        {/* Resume notice: the student is continuing a previous attempt */}
        {showResumeBanner && (
          <div
            aria-live="polite"
            className="mx-4 mb-1 flex items-center justify-between gap-2 rounded-md bg-blue-50 dark:bg-blue-950/30 px-3 py-1.5 text-xs text-blue-700 dark:text-blue-300 animate-in fade-in duration-300"
          >
            <span>
              {attemptLimitStatus.isFinalAttempt
                ? "Continued from your previous session — this is your final attempt for this case."
                : "Continued from your previous session — use “Restart case” in the sidebar to start fresh."}
            </span>
            <button
              onClick={() => setShowResumeBanner(false)}
              className="shrink-0 font-semibold underline underline-offset-2"
              aria-label="Dismiss"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Top: Persona tabs (switch between OWNER and NURSE to view separate conversations) */}
        <div className="flex-shrink-0 px-4 pt-2">
          <PersonaTabs
            activePersona={activePersonaKey}
            cueNurse={activePersonaCueRole === "veterinary-nurse"}
            cuedPersona={activePersonaCueRole}
            onChange={handleSelectPersona}
            extendedTabs={extendedTabs}
            className="mb-2"
          />
        </div>

        {/* Persona header (horizontal — keeps vertical space for the transcript) */}
        <div className="flex-shrink-0">
          <PersonaHeader
            persona={persona}
            stageTitle={currentStage?.title ?? ""}
            isSpeaking={live.isSpeaking}
            waveformMode={live.status === "connected" ? waveformMode : "idle"}
            getLevel={waveformMode === "speaking" ? player.getOutputLevel : mic.getMicLevel}
          />
        </div>

        {/* P3.8: Idle indicator */}
        {isIdle && (
          <div className="mx-4 mb-1 rounded-md border border-emerald-700/25 bg-emerald-50 dark:border-emerald-500/35 dark:bg-emerald-950/40 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-200 text-center animate-in fade-in duration-500">
            Still connected, waiting for you…
          </div>
        )}

        {/* Center: Flexible area */}
        <div className="flex-1 flex flex-col min-h-0">
          {/* P2.2: Scrollable chat history */}
          <LiveTranscript
            messages={live.messages}
            isOpen={true}
            stages={progress.stages}
            filterPersona={activePersonaKey}
          />
        </div>

        {/* P3.4: Stage advance confirmation banner */}
        {showAdvanceConfirm && nextStage && (
          <div role="alert" className="mx-4 mb-2 rounded-lg border border-emerald-700/40 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-950/40 p-3 animate-in slide-in-from-bottom-2 duration-200">
            <p className="text-sm font-medium text-emerald-900 dark:text-emerald-100 mb-2">
              Did you finish the{" "}
              <strong>{currentStage?.title ?? "current stage"}</strong>?
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={handleConfirmAdvance}
                className="bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs"
              >
                Yes, advance to {nextStage.title}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleCancelAdvance}
                className="text-xs"
              >
                Stay
              </Button>
            </div>
          </div>
        )}

        {/* F5.2: Live caption of the student's in-flight words */}
        {live.pendingInput && (
          <div
            className="mx-4 mb-1 rounded-md bg-primary/5 px-3 py-1.5 text-center text-xs text-muted-foreground animate-in fade-in duration-200"
            aria-live="polite"
          >
            You: {live.pendingInput}
          </div>
        )}

        {/* Bottom: Controls */}
        <div className="relative flex-shrink-0">
          {/* Top-right action buttons */}
          <div className="relative z-10 flex flex-wrap justify-end gap-1 px-4 py-1">
            {/* Group attempt: code + QR so teammates can follow this attempt */}
            <GroupAttemptButton attemptId={attemptId} />

            {/* P3.6: Export button */}
            <div className="relative">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setShowExportMenu((prev) => !prev)}
                className="h-9 w-9 rounded-full"
                title="Export transcript"
                disabled={live.messages.length === 0}
              >
                {copied ? (
                  <Check className="h-4 w-4 text-green-500" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
              </Button>
              {showExportMenu && (
                <div ref={exportMenuRef} className="absolute right-0 top-10 w-48 rounded-md border bg-popover shadow-md z-20 p-1 animate-in fade-in zoom-in-95 duration-150">
                  <button
                    onClick={handleExportMarkdown}
                    className="flex w-full items-center rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    Download .md
                  </button>
                  <button
                    onClick={handleExportText}
                    className="flex w-full items-center rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    Download .txt
                  </button>
                  <button
                    onClick={handleCopyTranscript}
                    className="flex w-full items-center rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    <Copy className="mr-2 h-3 w-3" />
                    Copy to clipboard
                  </button>
                </div>
              )}
            </div>

            {/* Test results panel */}
            <TestResultsPanel
              findings={revealedFindings}
              visits={resultVisits}
              notRecorded={notRecordedFindings}
              heldForWorkup={heldForWorkup}
              blockedByStage={blockedByStage}
              onReleaseHeldItem={handleReleaseHeldItem}
            />

            {/* P2.4: Notepad toggle */}
            <Button
              variant="ghost"
              onClick={() => setShowNotepad((prev) => !prev)}
              className="h-10 gap-2 px-3"
              title="Clinical Notes"
            >
              <FileText className="h-4 w-4" />
              <span>Clinical Notes</span>
            </Button>
          </div>

          <LiveControls
            status={live.status}
            isRecording={mic.isRecording}
            isSpeaking={live.isSpeaking}
            isTextMode={isTextMode}
            textInput={textInput}
            canAdvance={canAdvanceEval}
            isMuted={isMuted}
            showAdvanceHint={shouldShowAdvanceHint}
            cuedPersonaRole={activePersonaCueRole}
            elapsedTime={timerDisplay?.text}
            stageSecondsLeft={effectiveStageSecondsLeft}
            timerMode={stageTimerMode}
            timerLabel={timerDisplay?.label}
            isOvertime={timerDisplay?.isOvertime}
            isTimeApproaching={isTimeApproaching}
            stageTimeReachedHint={stageTimeReachedHint}
            sessionElapsedText={sessionElapsedText}
            sessionTotalText={sessionTotalText}
            stageProgress={stageProgress}
            personas={personaDefs}
            onToggleMic={handleToggleMic}
            onSelectPersona={handleSelectPersona}
            onTextInputChange={setTextInput}
            onSendText={handleSendText}
            onAdvanceStage={handleAdvanceClick}
            onEndSession={handleEndSession}
            onToggleMute={handleToggleMute}
            onInterrupt={handleInterrupt}
            isPaused={isPaused}
            onTogglePause={handleTogglePause}
          />
        </div>

        {/* Error / status display */}
        <div aria-live={"assertive"} className={"contents"}>
        {initError && (
          <div className="mx-4 mb-4 rounded-lg bg-red-50 dark:bg-red-950/30 p-3 text-sm text-red-600 dark:text-red-400">
            {initError}
            <Button
              variant="outline"
              size="sm"
              className="ml-3 h-7"
              onClick={() => {
                setInitError(null);
                setInitRetryNonce((n) => n + 1);
              }}
            >
              Retry
            </Button>
          </div>
        )}
        {live.error && !initError && (
          <div className="mx-4 mb-4 rounded-lg bg-red-50 dark:bg-red-950/30 p-3 text-sm text-red-600 dark:text-red-400">
            {live.error}
          </div>
        )}
        {mic.error && !live.error && (
          <div className="mx-4 mb-4 rounded-lg bg-red-50 dark:bg-red-950/30 p-3 text-sm text-red-600 dark:text-red-400">
            Microphone error: {mic.error}
          </div>
        )}
        {!live.error && live.status === "disconnected" && retryCountRef.current >= 3 && (
          <div className="mx-4 mb-4 rounded-lg border border-emerald-700/35 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-950/40 p-3 text-sm font-medium text-emerald-900 dark:text-emerald-100">
            Connection lost. Tap the mic to retry or end the session.
          </div>
        )}
        </div>
        </>}
      </div>

      {/* P2.4: Notepad overlay */}
      <Notepad
        isOpen={showNotepad}
        onClose={() => setShowNotepad(false)}
        caseId={caseItem.id}
        attemptId={attemptId}
        patientName={caseItem.patientName}
        ownerName={personaDirectory["owner"]?.displayName}
        caseTitle={caseItem.title}
      />

      <RestartCaseDialog
        open={showRestartConfirm}
        onOpenChange={setShowRestartConfirm}
        attemptsUsed={attemptsUsed}
        maxAttempts={maxAttempts}
        hasCompletedWithFeedback={hasCompletedWithFeedback}
        hasRecordedMessages={live.messages.some(
          (m) =>
            m.role !== "system" &&
            typeof m.content === "string" &&
            m.content.trim().length > 0 &&
            !m.content.trim().startsWith("[SYS_TRIGGER]"),
        )}
        onGenerateFeedbackFirst={() => {
          setShowRestartConfirm(false);
          void handleEndSession();
        }}
        isRestarting={isRestarting}
        onConfirmRestart={handleConfirmRestartCase}
      />
    </div>
  );
}
