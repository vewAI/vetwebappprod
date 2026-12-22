/**
 * Pure client-safe helpers for per-stage suggested timing and Live pacing display.
 */

export type StageTimerMode = "countdown" | "suggested" | "none";

/** Live stage durations are advisory. Untimed tutor stages and notices stay untimed. */
export function resolveLiveStageTimerMode(
  setting: unknown, isTransition: boolean, tutorCase: boolean, explicitSeconds: number | null,
): "none" | "suggested" {
  if (isTransition || setting === "none") return "none";
  if ((tutorCase || setting === "suggested") && explicitSeconds === null) return "none";
  return "suggested";
}

export type StageTimerLike = {
  title?: string | null;
  description?: string | null;
  stagePrompt?: string | null;
  stage_prompt?: string | null;
  isActive?: boolean | null;
  is_active?: boolean | null;
  settings?: Record<string, unknown> | null;
};

/**
 * Parses a duration in minutes from a heading/line such as:
 *   "History and examination — 6 min"
 *   "Bronchoalveolar lavage (BAL) — 4 min"
 *   "Stage 1: History (7 minutes)"
 */
export function parseStageDurationMinutesFromText(text: string | null | undefined): number | null {
  if (!text || typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Match explicit minute annotations like "— 6 min", "(7 minutes)", "- 5 mins", ": 4 min"
  const match = trimmed.match(
    /(?:[—–\-:(,]|for\s+|approx\.?\s+|~)\s*(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?)\b/i,
  );
  if (!match) return null;
  const mins = Number(match[1]);
  if (!Number.isFinite(mins) || mins <= 0 || mins > 240) return null;
  return mins;
}

/**
 * Parses an explicitly labeled duration in minutes from stage body text
 * (`description` / `stage_prompt`) without false-positiving on clinical symptom
 * phrases like "coughing for 10 minutes after exercise".
 */
export function parseLabeledStageDurationMinutesFromBody(
  text: string | null | undefined,
): number | null {
  if (!text || typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const labeled = trimmed.match(
    /\b(?:suggested|recommended|target|ideal|allocated|estimated|stage|expected)?\s*(?:time|duration|length|timing)\s*[:–—-]\s*(?:approx\.?\s*|~\s*)?(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?)\b/i,
  );
  if (labeled) {
    const mins = Number(labeled[1]);
    if (Number.isFinite(mins) && mins > 0 && mins <= 240) return mins;
  }

  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? "";
  const bracketed = firstLine.match(
    /(?:[—–|]\s*|\(\s*(?:approx\.?\s*|~\s*)?)(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?)\s*(?:\)|$)/i,
  );
  if (bracketed) {
    const mins = Number(bracketed[1]);
    if (Number.isFinite(mins) && mins > 0 && mins <= 240) return mins;
  }

  return null;
}

const NON_TIMING_ROW_RE =
  /^(?:total|overall|session\s+total|grand\s+total|sum|subtotal|time|duration|minutes?|suggested\s+time|stage|step|section|activity|topic|notes?|table\b|---+|:---+)$/i;

const CLINICAL_DURATION_NOISE_RE =
  /\b(?:after\s+exercise|post[- ]exercise|gallop|trot|canter|recovery|seizure|episode|coughing\s+for|wait|rest|rebreath\w*\s+bag\s+for|centrifug|incubat|stain|sedat|infus|anesthe|anaesthe|drip|bolus)\b/i;

function cleanExtractedTimingTitle(raw: string): string {
  return raw
    .replace(/\*\*/g, "")
    .replace(/^stage\s+\d+\s*[:.\-–—]?\s*/i, "")
    .replace(/^[|\s•\-*\d.)]+/, "")
    .replace(/[(\s|:–—-]+$/, "")
    .trim();
}

/**
 * Extracts explicit stage timing rows from a case document (bullet/dash lists like
 * "History and examination — 6 min", markdown pipe tables like
 * "| History and examination | 6 min |", tab/column lines, or DOCX/PDF table cells
 * split across adjacent lines), skipping summary/total rows like "Total — 45 min".
 */
export function extractSuggestedDurationsByTitle(
  sourceText: string | null | undefined,
): Array<{ title: string; minutes: number }> {
  if (!sourceText || typeof sourceText !== "string") return [];
  const results: Array<{ title: string; minutes: number }> = [];
  const seenKeys = new Set<string>();
  const rawLines = sourceText.split(/\r?\n/);

  const pushEntry = (rawTitle: string, minutes: number) => {
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 180) return;
    const title = cleanExtractedTimingTitle(rawTitle);
    if (title.length < 3 || title.length > 100) return;
    if (NON_TIMING_ROW_RE.test(title) || /^(?:total|overall|session\s+total|grand\s+total)\b/i.test(title)) {
      return;
    }
    if (CLINICAL_DURATION_NOISE_RE.test(title)) return;
    // Skip prose sentences (likely case history rather than a timing table row)
    if (title.split(/\s+/).length > 12) return;
    const dedupeKey = `${title.toLowerCase()}::${minutes}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    results.push({ title, minutes });
  };

  let prevHeadingCandidate: string | null = null;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    // 1. Markdown pipe table rows: "| History and examination | 6 min |" or "| 1 | History | 6 min |"
    if (trimmed.includes("|")) {
      const cells = trimmed
        .split("|")
        .map((c) => c.trim())
        .filter((c) => c.length > 0 && !/^:?-{2,}:?$/.test(c));
      if (cells.length >= 2) {
        const minIdx = cells.findIndex((c) =>
          /^(?:approx\.?\s*|~\s*)?\d+(?:\.\d+)?\s*(?:min(?:ute)?s?)$/i.test(c.replace(/\*\*/g, "").trim()),
        );
        if (minIdx > 0) {
          const minsMatch = cells[minIdx].match(/(\d+(?:\.\d+)?)/);
          const labelCell = cells
            .slice(0, minIdx)
            .reverse()
            .find((c) => !/^(?:stage\s*)?\d+\.?$/i.test(c.replace(/\*\*/g, "").trim()));
          if (minsMatch && labelCell) {
            pushEntry(labelCell, Number(minsMatch[1]));
            prevHeadingCandidate = null;
            continue;
          }
        }
      }
    }

    // 2. Adjacent-line DOCX/PDF table cells ("History and examination\n6 min")
    //    Check `trimmed` BEFORE stripping leading list digits so "6 min" keeps its number.
    const standaloneMin = trimmed.replace(/^\*\*|\*\*$/g, "").trim().match(
      /^(?:approx\.?\s*|~\s*)?(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?)\.?$/i,
    );
    if (standaloneMin && prevHeadingCandidate) {
      pushEntry(prevHeadingCandidate, Number(standaloneMin[1]));
      prevHeadingCandidate = null;
      continue;
    }

    const line = trimmed.replace(/^[-*•\d.)\s]+/, "").trim();
    if (!line || line.length > 160) {
      prevHeadingCandidate = null;
      continue;
    }
    // Skip summary rows like "Total — 45 min, including group discussion"
    if (/^(?:total|overall|session\s+total|grand\s+total)\b/i.test(line)) {
      prevHeadingCandidate = null;
      continue;
    }

    // 3. Single-line delimited rows ("History — 6 min", "History (6 min)", "History: 6 min", "History\t6 min", "History   6 min")
    const inlineMatch = line.match(
      /^(.+?)(?:\s*(?:[—–\-:(])\s*|\t+|\s{2,})(?:approx\.?\s*|~\s*)?(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?)\b/i,
    );
    if (inlineMatch && !CLINICAL_DURATION_NOISE_RE.test(line)) {
      pushEntry(inlineMatch[1], Number(inlineMatch[2]));
      prevHeadingCandidate = null;
      continue;
    }

    // Track short non-sentence lines as candidate heading for an immediately following "6 min" cell
    const cleanedCandidate = cleanExtractedTimingTitle(line);
    if (
      cleanedCandidate.length >= 3 &&
      cleanedCandidate.length <= 90 &&
      !/[.!?]$/.test(cleanedCandidate) &&
      cleanedCandidate.split(/\s+/).length <= 10 &&
      !NON_TIMING_ROW_RE.test(cleanedCandidate) &&
      !/^(?:total|overall|session\s+total|grand\s+total)\b/i.test(cleanedCandidate)
    ) {
      prevHeadingCandidate = cleanedCandidate;
    } else {
      prevHeadingCandidate = null;
    }
  }
  return results;
}

function normalizeStageTitleWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/ae/g, "e")
    .replace(/oe/g, "e")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 3 &&
        ![
          "and",
          "the",
          "for",
          "with",
          "stage",
          "phase",
          "part",
          "step",
          "list",
          "case",
          "test",
          "tests",
          "problem",
          "initial",
          "clinical",
        ].includes(w),
    );
}

/**
 * Matches a stage title against extracted timing rows from the source document.
 */
export function matchSuggestedMinutesForStage(
  stageTitle: string,
  timingEntries: ReadonlyArray<{ title: string; minutes: number }>,
): number | null {
  const inline = parseStageDurationMinutesFromText(stageTitle);
  if (inline !== null) return inline;
  if (!timingEntries.length) return null;

  const targetWords = normalizeStageTitleWords(stageTitle);
  if (targetWords.length === 0) return null;

  let bestScore = 0;
  let bestOverlap = 0;
  let bestMinutes: number | null = null;
  for (const entry of timingEntries) {
    const entryWords = normalizeStageTitleWords(entry.title);
    if (entryWords.length === 0) continue;
    const overlap = targetWords.filter((w) =>
      entryWords.some(
        (ew) =>
          ew === w ||
          (w.length >= 4 && ew.startsWith(w)) ||
          (ew.length >= 4 && w.startsWith(ew)),
      ),
    ).length;
    const ratio = overlap / Math.max(targetWords.length, entryWords.length);
    if (overlap >= 1 && (ratio > bestScore || (ratio === bestScore && overlap > bestOverlap))) {
      bestScore = ratio;
      bestOverlap = overlap;
      bestMinutes = entry.minutes;
    }
  }

  return bestScore >= 0.4 || (bestOverlap >= 1 && bestScore >= 0.33 && targetWords.length <= 3)
    ? bestMinutes
    : null;
}

/**
 * Resolves an explicit per-stage duration in seconds from stage.settings or title,
 * returning null when no explicit duration was configured (or when timer_mode === "none").
 */
export function resolveExplicitStageDurationSeconds(stage: StageTimerLike | undefined | null): number | null {
  if (!stage) return null;
  const settings = stage.settings && typeof stage.settings === "object" ? stage.settings : undefined;
  if (settings?.timer_mode === "none") return null;

  const explicitSeconds = Number(settings?.time_limit_seconds ?? settings?.duration_seconds);
  if (Number.isFinite(explicitSeconds) && explicitSeconds > 0) {
    return Math.round(explicitSeconds);
  }

  const explicitMinutes = Number(settings?.suggested_duration_minutes);
  if (Number.isFinite(explicitMinutes) && explicitMinutes > 0) {
    return Math.round(explicitMinutes * 60);
  }

  const titleMinutes = parseStageDurationMinutesFromText(stage.title);
  if (titleMinutes !== null) {
    return Math.round(titleMinutes * 60);
  }

  return null;
}

/**
 * Resolves per-stage durations in seconds across all stages of a case.
 * Priority per stage:
 *  1. Explicit `stage.settings` (`time_limit_seconds` / `duration_seconds` / `suggested_duration_minutes`)
 *     (unless `timer_mode === "none"`, which explicitly disables the timer)
 *  2. Inline minutes in `stage.title` (e.g. "History and examination — 6 min")
 *  3. Explicitly labeled duration in `stage.description` or `stage.stagePrompt`
 *  4. Stage timing rows parsed from `caseSourceText` (matched by title, falling back
 *     1-to-1 by order only when extracted row count matches active non-recheck stage count)
 */
export function resolveCaseStageDurationsSeconds(
  stages: ReadonlyArray<StageTimerLike> | undefined | null,
  caseSourceText?: string | null,
): Array<number | null> {
  if (!Array.isArray(stages) || stages.length === 0) return [];

  const timings = caseSourceText ? extractSuggestedDurationsByTitle(caseSourceText) : [];
  const activeIndices: number[] = [];
  stages.forEach((s, idx) => {
    const active = s.isActive !== false && s.is_active !== false;
    const isRecheck = s.settings?.stage_type === "recheck_transition";
    if (active && !isRecheck) activeIndices.push(idx);
  });
  const canUsePositional = timings.length >= 2 && timings.length === activeIndices.length;

  return stages.map((stage, idx) => {
    const settings = stage.settings && typeof stage.settings === "object" ? stage.settings : undefined;
    if (settings?.timer_mode === "none") return null;
    if (settings?.stage_type === "recheck_transition") return null;

    const explicit = resolveExplicitStageDurationSeconds(stage);
    if (explicit !== null) return explicit;

    const bodyMins =
      parseLabeledStageDurationMinutesFromBody(stage.description) ??
      parseLabeledStageDurationMinutesFromBody(stage.stagePrompt ?? stage.stage_prompt);
    if (bodyMins !== null) return Math.round(bodyMins * 60);

    if (timings.length > 0) {
      const matched = matchSuggestedMinutesForStage(stage.title ?? "", timings);
      if (matched !== null) return Math.round(matched * 60);

      if (canUsePositional) {
        const pos = activeIndices.indexOf(idx);
        if (pos >= 0 && timings[pos]) {
          return Math.round(timings[pos].minutes * 60);
        }
      }
    }

    return null;
  });
}

export function resolveStageDurationMinutes(stage: StageTimerLike | undefined | null): number | null {
  const seconds = resolveExplicitStageDurationSeconds(stage);
  if (seconds === null) return null;
  return Math.round((seconds / 60) * 10) / 10;
}

/**
 * Formats a stage duration in minutes for compact sidebar badges (e.g. "6 min", "4.5 min").
 */
export function formatStageDurationBadge(minutes: number): string {
  const rounded = Math.round(minutes * 10) / 10;
  return `${rounded} min`;
}

/**
 * Returns the fraction of the current stage's duration elapsed in [0, 1]
 * (0 at stage start, 1 once suggested time is reached or exceeded).
 */
export function computeStageElapsedRatio(secondsLeft: number, durationSeconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  if (!Number.isFinite(secondsLeft)) return 0;
  const elapsed = durationSeconds - secondsLeft;
  return Math.max(0, Math.min(1, elapsed / durationSeconds));
}

function formatMmSs(totalSeconds: number): string {
  const abs = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatStageTimerDisplay(
  secondsLeft: number,
  mode: StageTimerMode,
): { text: string; label?: string; isOvertime: boolean; isLow: boolean } | null {
  if (mode === "none") return null;

  if (mode === "suggested") {
    if (secondsLeft >= 0) {
      return {
        label: "Suggested time remaining for this stage",
        text: formatMmSs(secondsLeft),
        isOvertime: false,
        isLow: false,
      };
    }
    return {
      label: "Over suggested stage time",
      text: `+${formatMmSs(secondsLeft)}`,
      isOvertime: true,
      isLow: false,
    };
  }

  return {
    text: formatMmSs(Math.max(0, secondsLeft)),
    isOvertime: false,
    isLow: secondsLeft > 0 && secondsLeft <= 20,
  };
}

export type StagePacingMilestone = "ok" | "approaching" | "elapsed";

/**
 * Formats an elapsed wall-clock duration as MM:SS (or H:MM:SS once >= 60 minutes).
 */
export function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Sums explicit per-stage durations across a case's stages, returning null when
 * no stage carries an explicit suggested/time-limit duration.
 */
export function resolveTotalCaseDurationSeconds(
  stages: ReadonlyArray<StageTimerLike> | undefined | null,
): number | null {
  if (!Array.isArray(stages) || stages.length === 0) return null;
  let total = 0;
  let count = 0;
  for (const stage of stages) {
    const dur = resolveExplicitStageDurationSeconds(stage);
    if (dur !== null && dur > 0) {
      total += dur;
      count += 1;
    }
  }
  return count > 0 ? total : null;
}

/**
 * Classifies where a student stands against a stage's suggested duration:
 * - "elapsed": <= 0 seconds left
 * - "approaching": <= 60 seconds left (only on stages >= 120 seconds so short stages don't alert immediately)
 * - "ok": otherwise
 */
export function getStagePacingMilestone(
  stageSecondsLeft: number,
  stageDurationSeconds: number,
): StagePacingMilestone {
  if (stageSecondsLeft <= 0) return "elapsed";
  if (stageDurationSeconds >= 120 && stageSecondsLeft <= 60) return "approaching";
  return "ok";
}

/**
 * Explicit reset banner injected into the Veterinary Tutor's context whenever
 * the student transitions to a different stage on the same open Live session.
 * Prevents stale overtime `[PACING UPDATE]` / `[SYS_TRIGGER]` messages from a
 * prior stage's WebSocket history from firing in the new stage.
 */
export function formatStageTimerResetNote(params: {
  stageNumber: number;
  stageTitle: string;
  stageDurationSeconds: number | null;
}): string {
  const title = params.stageTitle.trim() || `Stage ${params.stageNumber}`;
  const timing =
    typeof params.stageDurationSeconds === "number" && params.stageDurationSeconds > 0
      ? `with the FULL ${formatMmSs(params.stageDurationSeconds)} suggested time remaining`
      : "(no fixed stage timer)";
  return `[STAGE TIMER RESET — You have entered a BRAND NEW stage: Stage ${params.stageNumber} ("${title}") ${timing}. COMPLETELY DISREGARD all earlier overtime notices, time-elapsed alerts, or Next Stage reminders from previous stages — this new stage is NOT over time.]`;
}

/**
 * Compact pacing status block injected silently into the Veterinary Tutor's context
 * so the tutor knows real wall-clock session time and suggested stage remaining time.
 */
export function formatPacingStatusForPrompt(params: {
  stageTitle: string;
  nextStageTitle?: string | null;
  stageSecondsLeft: number | null;
  stageDurationSeconds: number | null;
  sessionElapsedSeconds: number;
  totalCaseSeconds?: number | null;
  /** True on data-gathering stages when no results have been obtained from the nurse yet. */
  awaitingNurseResults?: boolean;
}): string {
  const sessionText = formatElapsedClock(params.sessionElapsedSeconds);
  const totalText =
    typeof params.totalCaseSeconds === "number" && params.totalCaseSeconds > 0
      ? ` / ${formatElapsedClock(params.totalCaseSeconds)} planned total`
      : "";
  const nextAction = params.nextStageTitle
    ? `Next Stage ("${params.nextStageTitle}")`
    : "End Session (this is the final stage)";
  const waitingOnNurse = params.awaitingNurseResults === true;

  if (
    typeof params.stageSecondsLeft === "number" &&
    typeof params.stageDurationSeconds === "number" &&
    params.stageDurationSeconds > 0
  ) {
    const milestone = getStagePacingMilestone(params.stageSecondsLeft, params.stageDurationSeconds);
    const stageTiming =
      params.stageSecondsLeft >= 0
        ? `${formatMmSs(params.stageSecondsLeft)} remaining of ${formatMmSs(params.stageDurationSeconds)} suggested`
        : `${formatMmSs(params.stageSecondsLeft)} over the ${formatMmSs(params.stageDurationSeconds)} suggested time`;
    const cue = waitingOnNurse
      ? milestone === "ok"
        ? "WAIT — the student has NOT received this stage's results from the nurse yet. Do NOT propose clicking Next Stage yet; direct them to click the Nurse to collect and review the results with you first."
        : "Suggested stage time is nearly up/elapsed, BUT the student has NOT received this stage's results from the nurse yet. Do NOT propose clicking Next Stage yet — briefly remind them to click the Nurse to review the results first."
      : milestone === "elapsed"
        ? `Suggested stage time has elapsed — calmly recommend clicking ${nextAction} when natural.`
        : milestone === "approaching"
          ? `Suggested stage time is almost up — begin wrapping up and let the student know they can click ${nextAction} soon.`
          : `If the student has already covered all main points of this stage early (including reviewing this stage's results from the nurse), proactively recommend clicking ${nextAction}.`;
    return `[PACING STATUS — Current stage "${params.stageTitle}": ${stageTiming}. Overall session wall-clock time (including pauses/group discussion): ${sessionText}${totalText}. ${cue}]`;
  }

  const untimedCue = waitingOnNurse
    ? "WAIT — the student has NOT received this stage's results from the nurse yet. Do NOT propose clicking Next Stage yet; guide them to click the Nurse to collect the results first."
    : `Once the main points of this stage are covered, proactively recommend clicking ${nextAction}.`;
  return `[PACING STATUS — Current stage "${params.stageTitle}" (no fixed stage timer). Overall session wall-clock time: ${sessionText}${totalText}. ${untimedCue}]`;
}
