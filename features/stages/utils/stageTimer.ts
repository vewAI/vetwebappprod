/**
 * Pure client-safe helpers for per-stage suggested timing and Live pacing display.
 */

export type StageTimerMode = "countdown" | "suggested" | "none";

export type StageTimerLike = {
  title?: string | null;
  description?: string | null;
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
 * Extracts explicit stage timing rows from a case document (e.g.
 * "History and examination — 6 min"), skipping summary/total rows like "Total — 45 min".
 */
export function extractSuggestedDurationsByTitle(
  sourceText: string | null | undefined,
): Array<{ title: string; minutes: number }> {
  if (!sourceText || typeof sourceText !== "string") return [];
  const results: Array<{ title: string; minutes: number }> = [];
  const lines = sourceText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/^[-*•\d.)\s]+/, "").trim();
    if (!line || line.length > 160) continue;
    // Skip summary rows like "Total — 45 min, including group discussion"
    if (/^(?:total|overall|session\s+total|grand\s+total)\b/i.test(line)) continue;

    const match = line.match(
      /^(.+?)\s*(?:[—–\-:(]|–)\s*(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?)\b/i,
    );
    if (!match) continue;
    const title = match[1].replace(/\*\*/g, "").replace(/[(\s]+$/, "").trim();
    const minutes = Number(match[2]);
    if (title.length >= 3 && Number.isFinite(minutes) && minutes > 0 && minutes <= 180) {
      results.push({ title, minutes });
    }
  }
  return results;
}

function normalizeStageTitleWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !["and", "the", "for", "with", "stage", "phase", "part"].includes(w));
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
  let bestMinutes: number | null = null;
  for (const entry of timingEntries) {
    const entryWords = normalizeStageTitleWords(entry.title);
    if (entryWords.length === 0) continue;
    const overlap = targetWords.filter((w) =>
      entryWords.some((ew) => ew === w || (w.length >= 5 && ew.startsWith(w)) || (ew.length >= 5 && w.startsWith(ew))),
    ).length;
    const ratio = overlap / Math.max(targetWords.length, entryWords.length);
    if (overlap >= 1 && ratio > bestScore) {
      bestScore = ratio;
      bestMinutes = entry.minutes;
    }
  }

  return bestScore >= 0.4 ? bestMinutes : null;
}

/**
 * Resolves an explicit per-stage duration in seconds from stage.settings or title,
 * returning null when no explicit duration was configured.
 */
export function resolveExplicitStageDurationSeconds(stage: StageTimerLike | undefined | null): number | null {
  if (!stage) return null;
  const settings = stage.settings && typeof stage.settings === "object" ? stage.settings : undefined;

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

export function resolveStageDurationMinutes(stage: StageTimerLike | undefined | null): number | null {
  const seconds = resolveExplicitStageDurationSeconds(stage);
  if (seconds === null) return null;
  return Math.round((seconds / 60) * 10) / 10;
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
