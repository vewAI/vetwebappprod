import { caseFieldMeta, type CaseFieldKey, type CaseFieldMeta } from "@/features/cases/fieldMeta";

export type CasePersonaInstructionRole = "veterinarian" | "veterinary-nurse" | "lab-technician";

export type CasePersonaInstructions = Partial<Record<CasePersonaInstructionRole, string>>;

export const PERSONA_INSTRUCTION_FIELD_TO_ROLE = {
  veterinarian_instructions: "veterinarian",
  nurse_instructions: "veterinary-nurse",
  lab_technician_instructions: "lab-technician",
} as const satisfies Record<string, CasePersonaInstructionRole>;

export type PersonaInstructionFieldKey = keyof typeof PERSONA_INSTRUCTION_FIELD_TO_ROLE;

export type CaseFieldDisplayMeta = CaseFieldMeta & {
  personaBadge?: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function getCasePersonaInstructions(settings: unknown): CasePersonaInstructions {
  const root = asRecord(settings);
  const raw = asRecord(root.persona_instructions);
  const result: CasePersonaInstructions = {};

  for (const role of Object.values(PERSONA_INSTRUCTION_FIELD_TO_ROLE)) {
    const value = raw[role];
    if (typeof value === "string" && value.trim().length > 0) {
      result[role] = value.trim();
    }
  }
  return result;
}

export function getCaseSelectedPersonaRoles(settings: unknown): string[] | undefined {
  const root = asRecord(settings);
  const raw = root.selected_persona_roles;
  if (!Array.isArray(raw)) return undefined;
  const roles = raw
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean);
  return roles.length > 0 ? roles : undefined;
}

/**
 * Moves virtual per-persona instruction form keys (`veterinarian_instructions`,
 * `nurse_instructions`, `lab_technician_instructions`) into
 * `body.settings.persona_instructions` and deletes the top-level keys so
 * Supabase table writes never fail on unknown columns.
 */
export function moveCasePersonaInstructionFields(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...body };
  const settings = { ...asRecord(next.settings) };
  const existingInstructions = { ...asRecord(settings.persona_instructions) };
  let touched = false;

  for (const [fieldKey, roleKey] of Object.entries(PERSONA_INSTRUCTION_FIELD_TO_ROLE)) {
    if (Object.prototype.hasOwnProperty.call(next, fieldKey)) {
      const rawVal = next[fieldKey];
      existingInstructions[roleKey] = typeof rawVal === "string" ? rawVal.trim() : "";
      delete next[fieldKey];
      touched = true;
    }
  }

  if (touched) {
    settings.persona_instructions = existingInstructions;
    next.settings = settings;
  }

  return next;
}

/**
 * Hydrates the virtual form fields from `record.settings.persona_instructions`
 * onto a shallow copy of the case record for case-viewer / API responses.
 */
export function hydrateCasePersonaInstructionFields(
  record: Record<string, unknown>,
): Record<string, unknown> {
  const instructions = getCasePersonaInstructions(record.settings);
  return {
    ...record,
    veterinarian_instructions: instructions.veterinarian ?? "",
    nurse_instructions: instructions["veterinary-nurse"] ?? "",
    lab_technician_instructions: instructions["lab-technician"] ?? "",
  };
}

const OWNER_ONLY_FIELDS: ReadonlySet<CaseFieldKey> = new Set([
  "owner_background",
  "owner_follow_up",
  "owner_diagnosis",
  "owner_follow_up_feedback",
]);

const CLINICAL_DATA_FIELDS: ReadonlySet<CaseFieldKey> = new Set([
  "physical_exam_findings",
  "diagnostic_findings",
]);

/**
 * Determines whether a case form field should be visible based on the personas
 * selected for this case.
 *
 * - Owner-specific boxes appear only when `owner` is selected.
 * - Veterinarian/Tutor instructions appear only when `veterinarian` is selected.
 * - Nurse case instructions appear only when `veterinary-nurse` is selected.
 * - Lab tech case instructions appear only when `lab-technician` is selected.
 * - Physical exam & diagnostic findings appear whenever any clinical role
 *   (`veterinarian`, `veterinary-nurse`, `lab-technician`) is selected (or if
 *   no roles are selected yet).
 * - Findings release strategy appears for nurse / lab-technician roles.
 */
export function isCaseFieldVisibleForPersonas(
  key: CaseFieldKey,
  selectedRoles: readonly string[],
): boolean {
  const hasOwner = selectedRoles.includes("owner");
  const hasNurse = selectedRoles.includes("veterinary-nurse");
  const hasVet = selectedRoles.includes("veterinarian");
  const hasTech = selectedRoles.includes("lab-technician");
  const hasClinicalRole = selectedRoles.length === 0 || hasNurse || hasVet || hasTech;

  if (OWNER_ONLY_FIELDS.has(key)) {
    return hasOwner;
  }
  if (key === "veterinarian_instructions") {
    return hasVet;
  }
  if (key === "nurse_instructions") {
    return hasNurse;
  }
  if (key === "lab_technician_instructions") {
    return hasTech;
  }
  if (key === "findings_release_strategy") {
    return hasNurse || hasTech;
  }
  if (CLINICAL_DATA_FIELDS.has(key)) {
    return hasClinicalRole;
  }
  return true;
}

/**
 * Returns persona-contextualized label, placeholder, help text, and role badge
 * for a case form field.
 */
export function getCaseFieldDisplayMeta(
  key: CaseFieldKey,
  selectedRoles: readonly string[],
): CaseFieldDisplayMeta {
  const base = caseFieldMeta[key];
  const hasOwner = selectedRoles.includes("owner");
  const hasNurse = selectedRoles.includes("veterinary-nurse");
  const hasVet = selectedRoles.includes("veterinarian");
  const hasTech = selectedRoles.includes("lab-technician");

  if (OWNER_ONLY_FIELDS.has(key)) {
    return {
      ...base,
      personaBadge: "Owner only",
    };
  }

  if (key === "veterinarian_instructions") {
    return {
      ...base,
      personaBadge: "Veterinarian / Tutor only",
    };
  }

  if (key === "nurse_instructions") {
    return {
      ...base,
      personaBadge: "Veterinary Nurse only",
    };
  }

  if (key === "lab_technician_instructions") {
    return {
      ...base,
      personaBadge: "Lab Tech only",
    };
  }

  if (key === "findings_release_strategy") {
    return {
      ...base,
      personaBadge: "Nurse / Lab Tech",
    };
  }

  if (key === "physical_exam_findings") {
    const clinicalRolesLabel = [
      hasVet ? "Tutor" : null,
      hasNurse ? "Nurse" : null,
      hasTech ? "Lab Tech" : null,
    ]
      .filter(Boolean)
      .join(" / ");
    return {
      ...base,
      help:
        !hasNurse && hasVet
          ? "Physical examination findings available to the veterinary tutor as clinical reference data (only shared when the student asks; never shown to owners)."
          : base.help,
      personaBadge: clinicalRolesLabel ? `Clinical data (${clinicalRolesLabel})` : "Clinical team only",
    };
  }

  if (key === "diagnostic_findings") {
    const clinicalRolesLabel = [
      hasVet ? "Tutor" : null,
      hasNurse ? "Nurse" : null,
      hasTech ? "Lab Tech" : null,
    ]
      .filter(Boolean)
      .join(" / ");
    return {
      ...base,
      help:
        !hasNurse && !hasTech && hasVet
          ? "Diagnostic and laboratory results available to the veterinary tutor when the student explicitly requests a test or finding (never shown to owners)."
          : base.help,
      personaBadge: clinicalRolesLabel ? `Clinical data (${clinicalRolesLabel})` : "Clinical team only",
    };
  }

  if (key === "history_feedback" && !hasOwner) {
    return {
      ...base,
      label: "Clinical Reasoning & Assessment Rubric",
      placeholder:
        "What clinical reasoning steps, key questions, differentials, and diagnostic justifications should the student demonstrate?",
      help: "Defines what strong clinical thinking and reasoning look like for THIS case. Used by end-of-session AI feedback to evaluate the student.",
      personaBadge: hasVet ? "Tutor feedback rubric" : "Session rubric",
    };
  }

  return base;
}

function isBoilerplateOwnerText(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith("Role: Animal owner or primary caretaker.\nPatient:") ||
    trimmed.startsWith("Role: Animal owner or caretaker seeking clarity on next steps.\nPatient:") ||
    trimmed.startsWith("Role: Animal owner receiving diagnostic results and management plan.\nPatient:")
  );
}

/**
 * Extracts any educator-authored notes stored in hidden Owner fields so they
 * can be safely copied into `veterinarian_instructions` with one click when
 * converting an Owner case to a Tutor-only case.
 */
export function extractLegacyOwnerNotesForTutor(record: Record<string, unknown>): string {
  const sections: Array<{ heading: string; key: "owner_background" | "owner_follow_up" | "owner_diagnosis" }> = [
    { heading: "Context & Instructions (from Owner Personality & Context)", key: "owner_background" },
    { heading: "Discussion Points & Questions (from Owner Post-Exam Questions)", key: "owner_follow_up" },
    { heading: "Diagnosis & Plan Guidance (from Owner Diagnosis Reaction)", key: "owner_diagnosis" },
  ];

  const parts: string[] = [];
  for (const { heading, key } of sections) {
    const raw = record[key];
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed || isBoilerplateOwnerText(trimmed)) continue;
    parts.push(`${heading}:\n${trimmed}`);
  }

  return parts.join("\n\n");
}
