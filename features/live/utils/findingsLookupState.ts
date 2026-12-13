/**
 * Pure client- and server-safe helpers for deterministic Result Panel request
 * tracking, stale-response classification, Tutor→Nurse retry carryover, and
 * explicit first-request intent detection (shared between `live-session.tsx`
 * and `/api/live/findings`).
 */

export type ClinicalMsgSnapshot = {
  id: string;
  content: string;
};

export const RETRY_OR_PANEL_FOLLOWUP_RE =
  /\b(?:check\s+again|look\s+again|re[\s-]?check|double[\s-]?check|try\s+again|check\s+the\s+(?:file|record|notes?|results?)|missing(?:\s+from)?|not\s+(?:in|on|showing|appearing|displayed)(?:\s+(?:the\s+|my\s+)?panel)?|did(?:n't| not)\s+(?:show|appear|update|display)|update\s+(?:the\s+|my\s+)?panel|(?:add|put|send|show|display)\s+(?:it|that|them|those)(?:\s+(?:up|to|in|into|on)(?:\s+(?:the\s+|my\s+)?panel)?)?|display\s+(?:the|her|his|its)\s+\w+|bring\s+(?:it|that|them|those)\s+up|read\s+(?:it|that|them)\s+(?:out|aloud)|relay(?:\s+(?:it|that|them))?|repeat(?:\s+(?:it|that|them))?|still\s+not\s+(?:there|showing|displayed|available))\b/i;

const PURE_CONVERSATIONAL_RE =
  /^(?:h(?:i|ello|ey)(?:\s+[a-z.]+){0,3}|good\s+(?:morning|afternoon|evening)(?:\s+[a-z.]+){0,3}|thank(?:s|\s+you)(?:\s+(?:so\s+much|very\s+much|[a-z]+))?|ok(?:ay)?|yes|no|yeah|yep|nope|sure|got\s+it|alright|right|great|fine|sounds\s+good|understood|cheers|bye|goodbye)[.!?\s]*$/i;

const PURE_AVAILABILITY_QUESTION_RE =
  /\b(?:what|which)\s+(?:tests?|labs?|results?|diagnostics?|panels?|findings?|exams?|parameters?|records?)\s+(?:do\s+(?:we|you)\s+have|are\s+(?:available|recorded|ready|in\s+the\s+file))\b/i;

const EXPLICIT_REQUEST_PHRASE_RE =
  /\b(?:can\s+(?:i|we|you)|could\s+(?:i|we|you)|may\s+(?:i|we)|(?:i|we)(?:'d|\s+would)\s+like|please\s+(?:run|check|get|give|show|display|add|send|do|perform|pull|provide|order|upload|release)|let(?:'s|\s+us)\s+(?:run|check|do|get|perform|order)|what(?:'s|\s+is|\s+are)\s+(?:the|her|his|its)\s+\w+|give\s+(?:me|us)|show\s+(?:me|us)|display\s+(?:the|her|his|its|a|an|it|that|them)?\s*\w*|send\s+(?:me|us|over)|pull\s+up|bring\s+up|add\s+(?:the|her|his|a|an)\s+\w+|(?:run|do|check|perform|order|release)\s+(?:a|an|the|her|his|its)\s+\w+|results?\s+(?:for|of)\s+\w+)\b/i;

const NURSE_DECLARATIVE_RELEASE_SIGNAL_RE =
  /\b(?:panel|added|recorded|uploaded|updated|released|here\s+(?:is|are)|results?\s+(?:is|are|shows?|for)|epg|negative|positive|larva\w*|no\s+(?:growth|eggs?|ova|larva\w*|parasites?|significant\s+growth)|growth|strongyle\w*|dictyocaul\w*|cytolog\w*|neutrophil\w*|eosinophil\w*|\d)\b/i;

export function isRetryOrPanelFollowUp(text: string): boolean {
  const trimmed = String(text || "").trim();
  return Boolean(trimmed && RETRY_OR_PANEL_FOLLOWUP_RE.test(trimmed));
}

/**
 * Returns true when a student utterance clearly asks the Nurse/Lab Tech for a
 * clinical test or result (e.g. "Can I have the f-wake please?"), while strictly
 * rejecting greetings ("Hello Amanda, good morning."), short pleasantries, and
 * generic "what tests are available?" questions.
 */
export function hasExplicitFindingsRequestIntent(text: string): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length < 6) return false;
  if (PURE_CONVERSATIONAL_RE.test(trimmed)) return false;
  if (PURE_AVAILABILITY_QUESTION_RE.test(trimmed)) return false;
  return EXPLICIT_REQUEST_PHRASE_RE.test(trimmed);
}

/**
 * Splits a Nurse/Lab Tech reply into declarative sentences eligible for
 * authored-record relay recovery, stripping any question sentence ("Would you
 * like Baermann?") and any refusal/greeting sentence ("Baermann is not available.").
 *
 * When `requireReleaseSignal` is true (first-request ASR-mangle recovery), each
 * kept sentence must also carry an explicit release or result signal.
 */
const NURSE_DEFERRED_OR_UNPERFORMED_SENTENCE_RE =
  /\b(?:has\s+been\s+deferred|was\s+deferred|is\s+deferred|deferred(?:\s+(?:for|until|at|pending|unless))?|not\s+(?:yet\s+)?(?:performed|done|indicated|run|ordered|requested|completed)|held\s+off|pending\s+(?:later|further))\b/i;

export function extractDeclarativeNurseRelayText(params: {
  assistantText: string;
  refusalOrGreetingRe: RegExp;
  requireReleaseSignal: boolean;
}): string {
  const raw = String(params.assistantText || "").trim();
  if (!raw) return "";
  const sentences = raw
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const eligible = sentences.filter((sentence) => {
    if (sentence.includes("?")) return false;
    if (params.refusalOrGreetingRe.test(sentence)) return false;
    if (NURSE_DEFERRED_OR_UNPERFORMED_SENTENCE_RE.test(sentence)) return false;
    if (params.requireReleaseSignal && !NURSE_DECLARATIVE_RELEASE_SIGNAL_RE.test(sentence)) {
      return false;
    }
    return true;
  });
  return eligible.join(" ").trim();
}

/**
 * Skip rescheduling / restarting a lookup when the computed clinical signature
 * matches EITHER the last completed signature OR the signature currently
 * scheduled/in-flight. Prevents ordinary Nurse/Tutor/Owner transcript updates
 * from cancelling timers or bumping `reqSeq` on identical clinical requests.
 */
export function shouldSkipFindingsLookup(params: {
  signature: string;
  completedSignature: string;
  inFlightSignature: string | null;
}): boolean {
  return (
    params.signature === params.completedSignature ||
    (params.inFlightSignature !== null && params.signature === params.inFlightSignature)
  );
}

/**
 * True when the `release_findings` tool already released the results for the
 * current user turn. The transcript keyword matcher then stays idle, so it can
 * never add lookalike rows (rectal temperature vs rectal palpation, tracheal
 * auscultation vs tracheal wash, or prose-matched radiography) on top of the
 * tool's canonical release.
 *
 * Also covers the real-time voice transcription race where Gemini Live fires
 * `release_findings` a fraction of a second before the user's new transcript
 * bubble finishes appending: when `toolHandledAtMs` is within `graceWindowMs`
 * (default 2500 ms) on the same stage and `lastClinicalMsgId` is not the older
 * pre-turn message, the duplicate transcript lookup is skipped cleanly.
 */
export function wasTurnHandledByFindingsTool(params: {
  lastClinicalMsgId: string;
  toolHandledMsgId: string;
  isRetryOrPanelFollowUp?: boolean;
  toolHandledAtMs?: number;
  nowMs?: number;
  toolHandledStageIndex?: number;
  currentStageIndex?: number;
  graceWindowMs?: number;
}): boolean {
  if (params.isRetryOrPanelFollowUp) return false;
  if (params.toolHandledMsgId && params.toolHandledMsgId === params.lastClinicalMsgId) {
    return true;
  }
  if (
    typeof params.toolHandledAtMs === "number" &&
    params.toolHandledAtMs > 0 &&
    typeof params.nowMs === "number" &&
    params.nowMs >= params.toolHandledAtMs &&
    params.nowMs - params.toolHandledAtMs <= (params.graceWindowMs ?? 2500) &&
    params.toolHandledStageIndex !== undefined &&
    params.toolHandledStageIndex === params.currentStageIndex
  ) {
    return true;
  }
  return false;
}

function normalizeForRewriteCheck(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detects whether the user turn captured when a lookup was dispatched was
 * subsequently **rewritten/corrected in place** (e.g. ASR revision or foreign-
 * script translation changing the requested words) or removed.
 *
 * Appending a new later turn ("thanks", "check again") or cumulatively growing
 * the same utterance ("Can I have FWEC" -> "Can I have FWEC and haematology")
 * returns `false` so valid items found by the earlier lookup can be preserved.
 */
export function isSupersededCorrectedTurn(
  snapshotLastMsg: ClinicalMsgSnapshot | null,
  currentStageClinicalMsgs: ReadonlyArray<ClinicalMsgSnapshot>,
): boolean {
  if (!snapshotLastMsg) return false;
  const current = currentStageClinicalMsgs.find((m) => m.id === snapshotLastMsg.id);
  if (!current) return true;
  const snapNorm = normalizeForRewriteCheck(snapshotLastMsg.content);
  const curNorm = normalizeForRewriteCheck(current.content);
  if (!snapNorm || !curNorm) return snapNorm !== curNorm;
  if (curNorm === snapNorm) return false;
  // Cumulative extension preserves the earlier words (e.g. voice pauses / late tail)
  if (curNorm.startsWith(snapNorm)) return false;
  return true;
}

export type FindingsResponseAction = "discard" | "merge_items_only" | "apply_all";

/**
 * Determines how to handle a completed `/api/live/findings` response:
 * - `"discard"`: different case, different stage, or the triggering user bubble
 *   was rewritten/corrected in place.
 * - `"merge_items_only"`: an earlier same-stage lookup finished after a newer
 *   transcript update bumped `reqSeq` — keep its valid revealed items without
 *   clobbering transient notices or overwriting the latest signature.
 * - `"apply_all"`: this is the latest request for the active case/stage.
 */
export function classifyFindingsResponseAction(params: {
  reqSeq: number;
  latestReqSeq: number;
  requestCaseId: string;
  currentCaseId: string;
  requestStageIndex: number;
  currentStageIndex: number;
  snapshotLastMsg: ClinicalMsgSnapshot | null;
  currentStageClinicalMsgs: ReadonlyArray<ClinicalMsgSnapshot>;
}): FindingsResponseAction {
  if (params.requestCaseId !== params.currentCaseId) return "discard";
  if (params.requestStageIndex !== params.currentStageIndex) return "discard";
  if (isSupersededCorrectedTurn(params.snapshotLastMsg, params.currentStageClinicalMsgs)) {
    return "discard";
  }
  if (params.reqSeq !== params.latestReqSeq) {
    return "merge_items_only";
  }
  return "apply_all";
}

/**
 * Composes `userText` and `latestUserText` for `/api/live/findings`.
 * Carries forward the same-stage Tutor→Nurse handover query both when releasing
 * a held workup override AND on explicit retry/panel-missing follow-ups
 * ("check again", "not in the panel") so students do not have to repeat the test name.
 */
export function buildClinicalLookupQueries(params: {
  stageClinicalMsgs: ReadonlyArray<ClinicalMsgSnapshot>;
  latestBurst: ReadonlyArray<string>;
  stageHandoverQuery?: string | null;
  isRetryOrRelay: boolean;
  hasWorkupOverrides: boolean;
}): { userText: string; latestUserText: string; carriedHandoverQuery: string } {
  const rawHandover = String(params.stageHandoverQuery ?? "").trim();
  const carriedHandoverQuery =
    rawHandover && (params.hasWorkupOverrides || params.isRetryOrRelay) ? rawHandover : "";
  const userText = [
    carriedHandoverQuery,
    ...params.stageClinicalMsgs.map((m) => m.content.trim()),
  ]
    .filter(Boolean)
    .join(", ")
    .slice(-1800);
  const latestUserText = (
    params.latestBurst.length > 0 ? params.latestBurst.join(", ") : carriedHandoverQuery
  ).slice(-900);
  return { userText, latestUserText, carriedHandoverQuery };
}
