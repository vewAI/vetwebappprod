import { generateCaseIntakeJson } from "@/app/api/case-intake/_lib/llm";
import {
  getCasePersonaInstructions,
  getCaseSelectedPersonaRoles,
} from "@/features/cases/utils/casePersonaFields";
import {
  getTutorNurseStageDataPermissions,
  isNonOwnerTutorTeamRoles,
} from "@/features/stages/utils/stageDataPermissions";
import {
  extractSuggestedDurationsByTitle,
  matchSuggestedMinutesForStage,
  parseStageDurationMinutesFromText,
} from "@/features/stages/utils/stageTimer";
import { DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE } from "@/features/stages/types";

export type ExtractedStageType =
  | "history"
  | "physical"
  | "diagnostic"
  | "laboratory"
  | "treatment"
  | "communication"
  | "recheck_transition"
  | "custom";

export type ExtractedStagePersonaRole =
  | "owner"
  | "veterinary-nurse"
  | "veterinarian"
  | "lab-technician";

export type ExtractedCaseStage = {
  title: string;
  description: string;
  persona_role_key: ExtractedStagePersonaRole;
  role_label: string;
  stage_type: ExtractedStageType;
  role_info_key: string | null;
  feedback_prompt_key: string | null;
  stage_prompt: string | null;
  transition_message: string | null;
  is_active: boolean;
  min_user_turns: number;
  min_assistant_turns: number;
  settings: Record<string, unknown>;
};

const VALID_STAGE_TYPES: ReadonlySet<string> = new Set<ExtractedStageType>([
  "history",
  "physical",
  "diagnostic",
  "laboratory",
  "treatment",
  "communication",
  "recheck_transition",
  "custom",
]);

const DEFAULT_ROLE_LABELS: Record<ExtractedStagePersonaRole, string> = {
  owner: "Client (Owner)",
  "veterinary-nurse": "Veterinary Nurse",
  veterinarian: "Veterinarian / Tutor",
  "lab-technician": "Laboratory Technician",
};

function normalizeRoleKey(raw: unknown): ExtractedStagePersonaRole | null {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s === "veterinarian" || s.startsWith("veterinarian-") || s.includes("tutor") || s.includes("vet") && !s.includes("nurse")) {
    return "veterinarian";
  }
  if (s === "veterinary-nurse" || s.includes("nurse")) {
    return "veterinary-nurse";
  }
  if (s === "lab-technician" || s.includes("lab") || s.includes("tech")) {
    return "lab-technician";
  }
  if (s === "owner" || s.includes("client") || s.includes("farmer") || s.includes("producer")) {
    return "owner";
  }
  return null;
}

function inferStageType(rawType: unknown, title: string, description: string): ExtractedStageType {
  const cleaned = String(rawType ?? "").trim().toLowerCase();
  if (VALID_STAGE_TYPES.has(cleaned)) {
    return cleaned as ExtractedStageType;
  }

  const combined = `${title} ${description}`.toLowerCase();
  if (/\b(?:recheck|time jump|hours? later|days? later|weeks? later|follow[- ]?up visit)\b/.test(combined) && /\btransition|elapse|later\b/.test(combined)) {
    return "recheck_transition";
  }
  if (/\b(?:lab|laboratory|bloodwork|haematology|hematology|biochem|cytology|bal|tracheal wash|imaging|radiograph|ultrasound|endoscop|diagnostic result|test result)\b/.test(combined)) {
    return "laboratory";
  }
  if (/\b(?:physical exam|clinical exam|examination|auscultation|vitals|palpation)\b/.test(combined)) {
    return "physical";
  }
  if (/\b(?:treatment|therapy|therapeutic|medication|management plan|prescription|discharge)\b/.test(combined)) {
    return "treatment";
  }
  if (/\b(?:diagnostic plan|differential|workup|work-up|testing plan|problem list)\b/.test(combined)) {
    return "diagnostic";
  }
  if (/\b(?:history|anamnesis|signalment|presenting complaint|intake)\b/.test(combined)) {
    return "history";
  }
  if (/\b(?:communicat|prognosis|owner discussion|client discussion|wrap[- ]?up|summary)\b/.test(combined)) {
    return "communication";
  }
  return "custom";
}

function defaultRoleInfoKey(stageType: ExtractedStageType, roleKey: ExtractedStagePersonaRole): string | null {
  if (roleKey === "owner") {
    if (stageType === "history") return "getOwnerPrompt";
    if (stageType === "diagnostic") return "getOwnerFollowUpPrompt";
    if (stageType === "communication") return "getOwnerDiagnosisPrompt";
    return null;
  }
  if (roleKey === "veterinary-nurse") {
    if (stageType === "physical") return "getPhysicalExamPrompt";
    if (stageType === "laboratory") return "getDiagnosticPrompt";
    if (stageType === "treatment") return "getTreatmentPlanPrompt";
    return null;
  }
  if (roleKey === "lab-technician") {
    if (stageType === "laboratory") return "getDiagnosticPrompt";
    return null;
  }
  // Veterinarian / Tutor stages rely on stage_prompt + tutor instructions
  return null;
}

function resolveAllowedRole(
  preferred: ExtractedStagePersonaRole | null,
  stageType: ExtractedStageType,
  selectedPersonaRoles?: readonly string[],
): ExtractedStagePersonaRole {
  const allowed = (selectedPersonaRoles ?? [])
    .map((r) => normalizeRoleKey(r))
    .filter((r): r is ExtractedStagePersonaRole => r !== null);

  if (allowed.length === 0) {
    if (preferred) return preferred;
    if (stageType === "physical" || stageType === "treatment") return "veterinary-nurse";
    if (stageType === "laboratory") return "veterinary-nurse";
    return "owner";
  }

  if (preferred && allowed.includes(preferred)) {
    return preferred;
  }

  // Stage-smart fallback within allowed roles
  if ((stageType === "physical" || stageType === "laboratory") && allowed.includes("veterinary-nurse")) {
    return "veterinary-nurse";
  }
  if (stageType === "laboratory" && allowed.includes("lab-technician")) {
    return "lab-technician";
  }
  if (allowed.includes("veterinarian")) {
    return "veterinarian";
  }
  if (allowed.includes("owner")) {
    return "owner";
  }
  return allowed[0];
}

export function normalizeExtractedStages(
  rawStages: unknown[],
  selectedPersonaRoles?: readonly string[],
  personaDisplayNames?: Partial<Record<ExtractedStagePersonaRole, string>>,
  sourceTimingEntries: ReadonlyArray<{ title: string; minutes: number }> = [],
): ExtractedCaseStage[] {
  const normalized: ExtractedCaseStage[] = [];

  for (let i = 0; i < rawStages.length; i++) {
    const item = rawStages[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;

    const title = String(obj.title ?? "").trim();
    if (!title) continue;

    const description = String(obj.description ?? "").trim();
    const stageType = inferStageType(obj.stage_type ?? obj.stageType, title, description);
    const preferredRole = normalizeRoleKey(obj.persona_role_key ?? obj.personaRoleKey ?? obj.role_label ?? obj.role);
    const personaRoleKey = resolveAllowedRole(preferredRole, stageType, selectedPersonaRoles);

    const explicitRoleLabel = String(obj.role_label ?? obj.roleLabel ?? "").trim();
    const roleLabel =
      stageType === "recheck_transition"
        ? "Recheck notice"
        : explicitRoleLabel ||
          personaDisplayNames?.[personaRoleKey] ||
          DEFAULT_ROLE_LABELS[personaRoleKey];

    const rawPrompt = String(obj.stage_prompt ?? obj.stagePrompt ?? "").trim();
    const rawTransition = String(obj.transition_message ?? obj.transitionMessage ?? "").trim();
    const isNonOwnerTutorCase = isNonOwnerTutorTeamRoles(selectedPersonaRoles);

    const stageSettings: Record<string, unknown> = { stage_type: stageType };
    if (isNonOwnerTutorCase && stageType !== "recheck_transition") {
      // Save explicit booleans on every extracted Tutor + Nurse stage so Stage 1
      // (History / Examination) starts exam-only (labs unticked) in multi-stage cases
      // while Stage 2+ investigation/lab stages unlock both exam and labs.
      const totalNonRecheck = rawStages.filter((entry) => {
        if (!entry || typeof entry !== "object") return false;
        const r = entry as Record<string, unknown>;
        if (!String(r.title ?? "").trim()) return false;
        return (
          inferStageType(
            r.stage_type ?? r.stageType,
            String(r.title ?? ""),
            String(r.description ?? ""),
          ) !== "recheck_transition"
        );
      }).length;
      const nonRecheckIndex = normalized.filter((s) => s.stage_type !== "recheck_transition").length;
      const perms = getTutorNurseStageDataPermissions(stageType, nonRecheckIndex, totalNonRecheck, title);
      stageSettings.allow_physical = perms.allowPhysical;
      stageSettings.allow_diagnostics = perms.allowDiagnostics;
    }

    // Preserve explicit per-stage suggested duration from LLM output, heading, or document timing table
    if (stageType !== "recheck_transition") {
      const explicitMins = Number(
        obj.suggested_duration_minutes ??
          obj.duration_minutes ??
          (obj.settings && typeof obj.settings === "object"
            ? (obj.settings as Record<string, unknown>).suggested_duration_minutes
            : undefined),
      );
      const explicitSecs = Number(
        obj.time_limit_seconds ??
          (obj.settings && typeof obj.settings === "object"
            ? (obj.settings as Record<string, unknown>).time_limit_seconds
            : undefined),
      );
      const resolvedMinutes =
        Number.isFinite(explicitMins) && explicitMins > 0 && explicitMins <= 240
          ? explicitMins
          : Number.isFinite(explicitSecs) && explicitSecs > 0
            ? Math.round((explicitSecs / 60) * 10) / 10
            : parseStageDurationMinutesFromText(title) ??
              parseStageDurationMinutesFromText(description) ??
              matchSuggestedMinutesForStage(title, sourceTimingEntries);

      if (resolvedMinutes !== null && resolvedMinutes > 0) {
        stageSettings.suggested_duration_minutes = resolvedMinutes;
        stageSettings.time_limit_seconds = Math.round(resolvedMinutes * 60);
        stageSettings.timer_mode = "suggested";
      }
    }

    normalized.push({
      title,
      description,
      persona_role_key: personaRoleKey,
      role_label: roleLabel,
      stage_type: stageType,
      role_info_key: stageType === "recheck_transition" ? null : defaultRoleInfoKey(stageType, personaRoleKey),
      feedback_prompt_key: null,
      stage_prompt: stageType === "recheck_transition" ? null : rawPrompt || null,
      transition_message:
        stageType === "recheck_transition"
          ? rawTransition || description || `Time passes before the next clinical assessment.`
          : rawTransition || DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE,
      is_active: true,
      min_user_turns: 0,
      min_assistant_turns: 0,
      settings: stageSettings,
    });
  }

  // Ensure recheck_transition stages are never first or last (matches API validation)
  return normalized.filter((stage, idx, arr) => {
    if (stage.stage_type !== "recheck_transition") return true;
    const hasPrev = arr.slice(0, idx).some((s) => s.stage_type !== "recheck_transition");
    const hasNext = arr.slice(idx + 1).some((s) => s.stage_type !== "recheck_transition");
    return hasPrev && hasNext;
  });
}

/**
 * Deterministic fallback parser for documents with explicit stage/phase/step
 * headings (e.g., "Stage 1: History", "Phase 2 - Examination", "Part 3: Diagnostics").
 */
export function extractStagesDeterministically(
  sourceText: string,
  selectedPersonaRoles?: readonly string[],
  personaDisplayNames?: Partial<Record<ExtractedStagePersonaRole, string>>,
): ExtractedCaseStage[] {
  const text = String(sourceText ?? "").trim();
  if (!text) return [];

  const lines = text.split(/\r?\n/);
  const headingPattern =
    /^(?:#+\s*|\*\*)?(?:stage|phase|part|step|encounter|section)\s*(\d+[a-z]?)\s*[:.\-–—]\s*(.+?)(?:\*\*)?$/i;

  const blocks: Array<{ title: string; bodyLines: string[] }> = [];
  let current: { title: string; bodyLines: string[] } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const match = line.match(headingPattern);
    if (match) {
      const cleanTitle = match[2].replace(/\*\*/g, "").trim();
      if (cleanTitle.length >= 2 && cleanTitle.length <= 120) {
        current = { title: cleanTitle, bodyLines: [] };
        blocks.push(current);
        continue;
      }
    }
    if (current && line.length > 0) {
      current.bodyLines.push(line);
    }
  }

  if (blocks.length === 0) return [];

  const rawStages = blocks.slice(0, 12).map((block) => {
    const body = block.bodyLines.join("\n").trim();
    const firstSentence =
      body.split(/(?<=[.!?])\s+/).find((s) => s.trim().length > 10)?.trim() ??
      body.slice(0, 220);

    return {
      title: block.title,
      description: firstSentence.slice(0, 320),
      stage_prompt: body.slice(0, 1800),
    };
  });

  const sourceTimingEntries = extractSuggestedDurationsByTitle(text);
  return normalizeExtractedStages(rawStages, selectedPersonaRoles, personaDisplayNames, sourceTimingEntries);
}

function asNonEmptyString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Assembles the most complete stored case source text from a Supabase `cases`
 * row (plus any raw `case_checkpoints` payloads) so previously uploaded
 * documents can be parsed for stages without requiring a re-upload.
 */
export function assembleCaseSourceTextForStageExtraction(
  caseRow: Record<string, unknown>,
  checkpointPayloads?: Array<Record<string, unknown>>,
): { sourceText: string; sourceOrigin: string } {
  const detailsText = asNonEmptyString(caseRow.details);

  // Check if any saved checkpoint holds an even longer raw document payload
  let checkpointDetails = "";
  if (Array.isArray(checkpointPayloads)) {
    for (const payload of checkpointPayloads) {
      const candidate = asNonEmptyString(payload?.details);
      if (candidate.length > checkpointDetails.length) {
        checkpointDetails = candidate;
      }
    }
  }

  const primaryDetails =
    checkpointDetails.length > detailsText.length ? checkpointDetails : detailsText;

  const instructions = getCasePersonaInstructions(caseRow.settings);
  const parts: string[] = [];

  const title = asNonEmptyString(caseRow.title);
  if (title) parts.push(`CASE TITLE: ${title}`);

  const description = asNonEmptyString(caseRow.description);
  if (description) parts.push(`CASE SUMMARY:\n${description}`);

  if (primaryDetails) {
    parts.push(`UPLOADED CASE SOURCE / DETAILS:\n${primaryDetails}`);
  }

  const phys = asNonEmptyString(caseRow.physical_exam_findings);
  if (phys && !primaryDetails.includes(phys.slice(0, 80))) {
    parts.push(`PHYSICAL EXAM FINDINGS:\n${phys}`);
  }

  const diag = asNonEmptyString(caseRow.diagnostic_findings);
  if (diag && !primaryDetails.includes(diag.slice(0, 80))) {
    parts.push(`DIAGNOSTIC / LAB RESULTS:\n${diag}`);
  }

  if (instructions.veterinarian) {
    parts.push(`VETERINARY TUTOR INSTRUCTIONS:\n${instructions.veterinarian}`);
  }
  if (instructions["veterinary-nurse"]) {
    parts.push(`VETERINARY NURSE INSTRUCTIONS:\n${instructions["veterinary-nurse"]}`);
  }
  if (instructions["lab-technician"]) {
    parts.push(`LAB TECHNICIAN INSTRUCTIONS:\n${instructions["lab-technician"]}`);
  }

  const ownerFollowUp = asNonEmptyString(caseRow.owner_follow_up);
  if (ownerFollowUp && !ownerFollowUp.startsWith("Role: Animal owner")) {
    parts.push(`ADDITIONAL CASE NOTES (FOLLOW-UP):\n${ownerFollowUp}`);
  }

  const ownerDiagnosis = asNonEmptyString(caseRow.owner_diagnosis);
  if (ownerDiagnosis && !ownerDiagnosis.startsWith("Role: Animal owner")) {
    parts.push(`ADDITIONAL CASE NOTES (DIAGNOSIS):\n${ownerDiagnosis}`);
  }

  const selectedRoles = getCaseSelectedPersonaRoles(caseRow.settings);
  const sourceOrigin =
    checkpointDetails.length > detailsText.length
      ? "saved case checkpoint + case record"
      : primaryDetails
        ? "saved case record (uploaded source in details)"
        : selectedRoles?.length
          ? "saved case metadata"
          : "saved case record";

  return {
    sourceText: parts.join("\n\n---\n\n").trim(),
    sourceOrigin,
  };
}

export async function extractStagesFromSourceText(params: {
  sourceText: string;
  title?: string;
  species?: string;
  condition?: string;
  selectedPersonaRoles?: readonly string[];
  personaDisplayNames?: Partial<Record<ExtractedStagePersonaRole, string>>;
}): Promise<{ stages: ExtractedCaseStage[]; summary: string; usedFallback: boolean }> {
  const {
    sourceText,
    title,
    species,
    condition,
    selectedPersonaRoles,
    personaDisplayNames,
  } = params;

  const trimmedSource = sourceText.trim();
  if (!trimmedSource) {
    return {
      stages: [],
      summary: "No case text available to extract stages from.",
      usedFallback: true,
    };
  }

  const allowedRoles = (selectedPersonaRoles ?? [])
    .map((r) => normalizeRoleKey(r))
    .filter((r): r is ExtractedStagePersonaRole => r !== null);

  const systemPrompt = [
    "You are a veterinary clinical simulation stage architect. Return STRICT JSON only.",
    "Your job is to read an educator's uploaded veterinary case document and extract the EXACT sequence of teaching/consultation stages defined or implied by THAT document.",
    "IMPORTANT RULES:",
    "1. RESPECT THE AUTHOR'S DOCUMENT STRUCTURE: If the document explicitly lists stages, phases, steps, parts, or encounters (e.g. 'Stage 1: Initial Presentation & History', 'Stage 2: Physical Exam & Differentials', 'Stage 3: Diagnostics & Interpretation', 'Stage 4: Management Plan'), extract EACH of those stages in exact order, keeping the author's titles and pedagogical goals.",
    "2. DO NOT FORCE AN OWNER TEMPLATE WHEN NO OWNER IS SELECTED: Only assign `persona_role_key` from the allowed roles list. If the case has `veterinarian` + `veterinary-nurse` (no `owner`), assign `veterinarian` to reasoning, history discussion, differential, diagnostic planning, interpretation, and management stages — and assign `veterinary-nurse` ONLY to stages dedicated to collecting physical exam or laboratory results (or keep `veterinarian` as the primary guide if the tutor leads the stage while the student switches to the nurse for data).",
    "3. PRESERVE AUTHOR INSTRUCTIONS IN `stage_prompt`: For each stage, put the document's specific questions, tutor prompts, clinical reasoning targets, or disclosure boundaries for that stage into `stage_prompt` (2-6 concise, actionable sentences). Never invent clinical values not in the source.",
    "4. LEARNER-FACING `description`: Write 1-2 clear sentences telling the student what to accomplish in this stage (without giving away the diagnosis).",
    "5. RECHECK TRANSITIONS: Only use `stage_type: 'recheck_transition'` when the document explicitly includes a time jump (e.g. hours/days later) between two clinical encounters, and never as the first or last stage.",
    "6. STAGE TIMINGS: If the document specifies a suggested duration in minutes for a stage (e.g. 'History and examination — 6 min', 'Tracheal wash — 5 min'), capture that exact number in `suggested_duration_minutes`. Otherwise set `suggested_duration_minutes` to null.",
    "7. Allowed `stage_type` values: 'history', 'physical', 'diagnostic', 'laboratory', 'treatment', 'communication', 'recheck_transition', 'custom'.",
    "8. Allowed `persona_role_key` values: " +
      (allowedRoles.length > 0
        ? allowedRoles.join(", ")
        : "'owner', 'veterinary-nurse', 'veterinarian', 'lab-technician'"),
  ].join("\n");

  const userPrompt = JSON.stringify(
    {
      task: "Extract ordered simulation stages from the uploaded veterinary case source",
      caseMetadata: {
        title: title || "",
        species: species || "",
        condition: condition || "",
        selectedPersonaRoles: allowedRoles.length > 0 ? allowedRoles : undefined,
        personaDisplayNames: personaDisplayNames ?? undefined,
      },
      outputSchema: {
        summary: "Short 1-sentence summary of the extracted stage flow",
        stages: [
          {
            title: "Stage title matching the document",
            description: "1-2 sentence learner-facing objective (no diagnosis spoilers)",
            stage_type: "history | physical | diagnostic | laboratory | treatment | communication | recheck_transition | custom",
            persona_role_key:
              allowedRoles.length > 0
                ? allowedRoles.join(" | ")
                : "owner | veterinary-nurse | veterinarian | lab-technician",
            role_label: "Display label for the active persona in this stage",
            stage_prompt: "Stage-specific instructions, probing questions, or guidance from the document for this stage's persona",
            suggested_duration_minutes: "Optional number of minutes specified in the document for this stage (e.g. 6), or null if unspecified",
            transition_message: "Only for recheck_transition stages, otherwise null",
          },
        ],
      },
      sourceText: trimmedSource.slice(0, 60_000),
    },
    null,
    2,
  );

  try {
    const parsed = await generateCaseIntakeJson<{
      summary?: string;
      stages?: unknown[];
    }>({
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      maxOutputTokens: 4096,
    });

    const rawList = Array.isArray(parsed?.stages) ? parsed.stages : [];
    const sourceTimingEntries = extractSuggestedDurationsByTitle(trimmedSource);
    const stages = normalizeExtractedStages(
      rawList,
      selectedPersonaRoles,
      personaDisplayNames,
      sourceTimingEntries,
    );
    if (stages.length > 0) {
      return {
        stages,
        summary:
          typeof parsed?.summary === "string" && parsed.summary.trim()
            ? parsed.summary.trim()
            : `Extracted ${stages.length} stage${stages.length === 1 ? "" : "s"} from the case document.`,
        usedFallback: false,
      };
    }
  } catch (err) {
    console.warn("[stageExtractor] LLM stage extraction failed, falling back to deterministic parser:", err);
  }

  const fallbackStages = extractStagesDeterministically(
    trimmedSource,
    selectedPersonaRoles,
    personaDisplayNames,
  );
  return {
    stages: fallbackStages,
    summary:
      fallbackStages.length > 0
        ? `Extracted ${fallbackStages.length} stage${fallbackStages.length === 1 ? "" : "s"} from explicit headings in the document.`
        : "No explicit stages could be detected automatically in this text.",
    usedFallback: true,
  };
}
