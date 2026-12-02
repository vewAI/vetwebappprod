export type PersonaClassId =
  | "veterinarian"
  | "veterinary-nurse"
  | "lab-technician"
  | "owner"
  | "professor"
  | "producer"
  | "veterinary-assistant";

export interface PersonaClassDefinition {
  id: PersonaClassId;
  label: string;
  shortLabel: string;
  description: string;
  badgeClassName: string;
  defaultBehaviorTemplate: (displayName: string, speciesLabel?: string) => string;
}

export const PERSONA_CLASSES: PersonaClassDefinition[] = [
  {
    id: "veterinarian",
    label: "Veterinarian",
    shortLabel: "Vet",
    description:
      "Attending, referring, or specialist veterinarian (e.g. colleague handover, referral consultation, or senior vet discussion).",
    badgeClassName: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200",
    defaultBehaviorTemplate: (name, species) =>
      `You are ${name}, a${species ? `n ${species.toLowerCase()}` : ""} veterinarian collaborating on this case. Communicate concisely and clinically in character as a veterinary colleague without breaking role or taking over the student's consultation.`,
  },
  {
    id: "veterinary-nurse",
    label: "Veterinary Nurse",
    shortLabel: "Nurse",
    description: "Veterinary nurse supporting examination, monitoring, and treatment orders.",
    badgeClassName: "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200",
    defaultBehaviorTemplate: (name, species) =>
      `You are ${name}, an experienced ${species ? `${species.toLowerCase()} ` : ""}veterinary nurse. Assist the clinician calmly and accurately with recorded findings and treatment execution.`,
  },
  {
    id: "lab-technician",
    label: "Laboratory Technician",
    shortLabel: "Lab Tech",
    description: "Diagnostic laboratory technician reporting requested laboratory and imaging results.",
    badgeClassName: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-200",
    defaultBehaviorTemplate: (name) =>
      `You are ${name}, a veterinary laboratory technician. Provide exact recorded diagnostic values when requested without interpreting or diagnosing.`,
  },
  {
    id: "owner",
    label: "Client / Owner",
    shortLabel: "Owner",
    description: "Animal owner or primary caretaker providing history and receiving explanations in lay terms.",
    badgeClassName: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200",
    defaultBehaviorTemplate: (name) =>
      `You are ${name}, the animal's owner. Describe observed symptoms and routines in everyday lay language without using technical veterinary diagnoses.`,
  },
  {
    id: "professor",
    label: "Clinical Professor / Tutor",
    shortLabel: "Tutor",
    description: "Senior educator, clinical tutor, or examiner for rounds, debriefing, or teaching stages.",
    badgeClassName: "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-200",
    defaultBehaviorTemplate: (name) =>
      `You are ${name}, a veterinary clinical tutor/professor conducting clinical rounds. Ask focused coaching questions aligned to the case learning objectives without taking over the case.`,
  },
  {
    id: "producer",
    label: "Agricultural Producer / Yard Manager",
    shortLabel: "Producer",
    description: "Farm producer, trainer, or yard manager responsible for herd/yard logistics and daily care.",
    badgeClassName: "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200",
    defaultBehaviorTemplate: (name) =>
      `You are ${name}, the yard manager or agricultural producer responsible for day-to-day management. Answer questions pragmatically about management, feeding, workload, and practical constraints.`,
  },
  {
    id: "veterinary-assistant",
    label: "Veterinary Assistant",
    shortLabel: "Assistant",
    description: "Clinic assistant supporting restraint, preparation, equipment, and workflow.",
    badgeClassName: "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200",
    defaultBehaviorTemplate: (name) =>
      `You are ${name}, a veterinary assistant helping with patient preparation, restraint, and equipment readiness.`,
  },
];

export const PERSONA_CLASS_BY_ID: Record<PersonaClassId, PersonaClassDefinition> =
  PERSONA_CLASSES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<PersonaClassId, PersonaClassDefinition>
  );

export function isPersonaClassId(value: unknown): value is PersonaClassId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PERSONA_CLASS_BY_ID, value);
}

/**
 * Generates a collision-resistant, human-readable role_key for a reusable
 * persona stored in `global_personas` (e.g. `veterinarian-aaron-smith`).
 */
export function buildCustomPersonaRoleKey(
  personaClass: PersonaClassId,
  displayName: string,
  suffix?: string
): string {
  const slug = displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  const base = slug ? `${personaClass}-${slug}` : `${personaClass}-persona`;
  return suffix ? `${base}-${suffix}` : base;
}

/**
 * Infers the PersonaClassId from metadata (preferred) or role_key prefix.
 */
export function extractPersonaClass(
  roleKey?: string | null,
  metadata?: Record<string, unknown> | null
): PersonaClassId {
  const fromMeta = metadata?.personaClass ?? metadata?.persona;
  if (isPersonaClassId(fromMeta)) return fromMeta;

  const key = (roleKey ?? "").trim().toLowerCase();
  if (key === "veterinarian" || key.startsWith("veterinarian-")) return "veterinarian";
  if (key === "lab-technician" || key.startsWith("lab-technician-")) return "lab-technician";
  if (key === "veterinary-assistant" || key.startsWith("veterinary-assistant-")) return "veterinary-assistant";
  if (key === "veterinary-nurse" || key.startsWith("veterinary-nurse-")) return "veterinary-nurse";
  if (key === "professor" || key.startsWith("professor-")) return "professor";
  if (key === "producer" || key.startsWith("producer-")) return "producer";
  if (key === "owner" || key.startsWith("owner-")) return "owner";

  return "veterinarian";
}

/**
 * Returns true if a global_personas row represents a user/admin-managed library
 * persona (as opposed to auto-generated avatar pool entries like `owner-pool-12`).
 */
export function isLibraryPersonaRow(row: {
  role_key?: string | null;
  generated_by?: string | null;
  metadata?: Record<string, unknown> | null;
}): boolean {
  const roleKey = (row.role_key ?? "").toLowerCase();
  if (row.metadata?.isCustomPersona === true) return true;
  if (row.generated_by === "manual") return true;
  // Exclude bulk avatar pool rows seeded by seed-persona-pool.ts
  if (row.generated_by === "seed-script") return false;
  if (/^(owner-pool-|veterinary-nurse-\d+$)/.test(roleKey)) return false;
  return true;
}

export type PersonaAdminTabId = "nurses" | "vets-tutors" | "techs" | "owners";

export interface PersonaAdminTabDefinition {
  id: PersonaAdminTabId;
  label: string;
  heading: string;
  subheading: string;
  addButtonLabel: string;
  classes: PersonaClassId[];
  defaultCreateClass: PersonaClassId;
}

export const PERSONA_ADMIN_TABS: PersonaAdminTabDefinition[] = [
  {
    id: "nurses",
    label: "Nurses",
    heading: "Species Nurses",
    subheading:
      "Species-specific veterinary nurses with clinical skills, vital and laboratory reference ranges, bundled test panels, and common pathologies.",
    addButtonLabel: "Add Species Nurse",
    classes: ["veterinary-nurse"],
    defaultCreateClass: "veterinary-nurse",
  },
  {
    id: "vets-tutors",
    label: "Vets / Tutors",
    heading: "Veterinarians & Clinical Tutors",
    subheading:
      "Attending, referring, or specialist veterinarians (e.g. Aaron Smith) and clinical tutors/professors.",
    addButtonLabel: "Add Vet / Tutor",
    classes: ["veterinarian", "professor"],
    defaultCreateClass: "veterinarian",
  },
  {
    id: "techs",
    label: "Techs",
    heading: "Lab Technicians & Assistants",
    subheading:
      "Diagnostic laboratory technicians and veterinary assistants supporting sampling, imaging, and procedures.",
    addButtonLabel: "Add Tech",
    classes: ["lab-technician", "veterinary-assistant"],
    defaultCreateClass: "lab-technician",
  },
  {
    id: "owners",
    label: "Owners & Producers",
    heading: "Clients, Owners & Yard Managers",
    subheading:
      "Reusable client/owner and agricultural producer or yard manager personas for case scenarios.",
    addButtonLabel: "Add Owner / Producer",
    classes: ["owner", "producer"],
    defaultCreateClass: "owner",
  },
];
