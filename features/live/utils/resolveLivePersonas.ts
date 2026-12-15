import type { LivePersonaRoleKey } from "@/features/live/components/live-controls";
import type { PersonaEntry } from "@/features/chat/hooks/usePersonaDirectory";
import { extractPersonaClass, type PersonaClassId } from "@/features/personas/models/personaClass";

const BASE_STANDARD_ROLES = new Set<string>([
  "owner",
  "veterinary-nurse",
  "veterinarian",
  "lab-technician",
]);

function normalizeBaseSelectableRole(roleKey: string | null | undefined): string | null {
  if (!roleKey) return null;
  const trimmed = roleKey.trim();
  if (!trimmed) return null;
  if (trimmed === "veterinarian" || trimmed.startsWith("veterinarian-")) return "veterinarian";
  if (trimmed === "owner" || trimmed === "veterinary-nurse" || trimmed === "lab-technician") {
    return trimmed;
  }
  return null;
}

export function isClinicalDataStaffRole(roleKey: string | null | undefined): boolean {
  if (!roleKey) return false;
  const trimmed = roleKey.trim();
  return (
    trimmed === "veterinary-nurse" ||
    trimmed.startsWith("veterinary-nurse-") ||
    trimmed === "lab-technician" ||
    trimmed.startsWith("lab-technician-")
  );
}

/**
 * Resolves concise UI labels and monogram fallback text for any standard or
 * additional custom persona (e.g. Yard Manager, second Vet, Clinical Professor).
 */
export function getLivePersonaUiMeta(
  roleKey: string,
  personaEntry?: PersonaEntry,
): { tabLabel: string; avatarLabel: string; fallbackText: string } {
  switch (roleKey) {
    case "owner":
      return { tabLabel: "OWNER", avatarLabel: "OWNER", fallbackText: "OWN" };
    case "veterinary-nurse":
      return { tabLabel: "NURSE", avatarLabel: "NURSE", fallbackText: "NUR" };
    case "veterinarian":
      return { tabLabel: "VET", avatarLabel: "VET", fallbackText: "VET" };
    case "lab-technician":
      return { tabLabel: "LAB", avatarLabel: "LAB", fallbackText: "LAB" };
  }

  const personaClass = extractPersonaClass(roleKey, personaEntry?.metadata ?? null);
  const classTitles: Record<PersonaClassId, { title: string; short: string; mono: string }> = {
    producer: { title: "Yard Manager", short: "YARD MGR", mono: "YRD" },
    owner: { title: "Owner", short: "OWNER", mono: "OWN" },
    veterinarian: { title: "Vet", short: "VET", mono: "VET" },
    professor: { title: "Tutor", short: "TUTOR", mono: "TUT" },
    "veterinary-nurse": { title: "Nurse", short: "NURSE", mono: "NUR" },
    "lab-technician": { title: "Lab Tech", short: "LAB", mono: "LAB" },
    "veterinary-assistant": { title: "Assistant", short: "ASST", mono: "AST" },
  };
  const classInfo = classTitles[personaClass] ?? { title: "Persona", short: "PERSONA", mono: "PER" };
  const rawName = (personaEntry?.displayName ?? "").trim();

  if (!rawName || rawName === roleKey) {
    return {
      tabLabel: classInfo.short,
      avatarLabel: classInfo.title,
      fallbackText: classInfo.mono,
    };
  }

  const words = rawName.split(/\s+/).filter(Boolean);
  const shortName =
    words.length >= 2 && /^(dr\.?|prof\.?|mr\.?|mrs\.?|ms\.?)$/i.test(words[0])
      ? `${words[0]} ${words[1]}`
      : words[0];

  const lowerName = rawName.toLowerCase();
  const nameAlreadyHasRole =
    (personaClass === "producer" && /\b(yard|manager|producer|farmer|trainer)\b/i.test(lowerName)) ||
    (personaClass === "professor" && /\b(prof|professor|tutor)\b/i.test(lowerName)) ||
    (personaClass === "veterinary-nurse" && /\bnurse\b/i.test(lowerName)) ||
    (personaClass === "lab-technician" && /\b(lab|tech)\b/i.test(lowerName)) ||
    (personaClass === "veterinary-assistant" && /\bassistant\b/i.test(lowerName)) ||
    (personaClass === "owner" && /\bowner\b/i.test(lowerName)) ||
    (personaClass === "veterinarian" && /\b(dr\.?|vet)\b/i.test(lowerName));

  const avatarLabel = nameAlreadyHasRole
    ? rawName.slice(0, 26)
    : `${shortName} (${classInfo.title})`;
  const tabLabel = nameAlreadyHasRole
    ? rawName.slice(0, 20).toUpperCase()
    : `${shortName.toUpperCase()} · ${classInfo.short}`;

  const initials = words
    .filter((w) => !/^(dr\.?|prof\.?|mr\.?|mrs\.?|ms\.?)$/i.test(w))
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");

  return {
    tabLabel,
    avatarLabel,
    fallbackText: initials || classInfo.mono,
  };
}

/**
 * Resolves the default persona role for the current stage while respecting
 * `caseItem.selectedPersonaRoles`. Supports both the 4 standard slots and any
 * number of additional custom personas (e.g. `producer-*`, `professor-*`).
 */
export function resolveEffectiveStagePersonaRole(
  stageRoleKey: string,
  selectedPersonaRoles?: readonly string[],
  options?: { isFirstStage?: boolean; personaDirectoryKeys?: readonly string[] },
): string {
  if (!selectedPersonaRoles || selectedPersonaRoles.length === 0) {
    // Legacy fallback: if selected_persona_roles was not yet mirrored into cases.settings,
    // a case whose persona directory omits Owner but includes Veterinarian / Tutor still
    // opens Stage 1 on the Tutor rather than starting on the Nurse.
    if (options?.isFirstStage && options.personaDirectoryKeys && options.personaDirectoryKeys.length > 0) {
      const hasOwnerInDir = options.personaDirectoryKeys.includes("owner");
      const hasVetInDir = options.personaDirectoryKeys.some(
        (k) => k === "veterinarian" || k.startsWith("veterinarian-"),
      );
      if (!hasOwnerInDir && hasVetInDir) {
        return "veterinarian";
      }
    }
    return stageRoleKey;
  }

  const trimmedSelected = selectedPersonaRoles.map((r) => String(r).trim()).filter(Boolean);
  const trimmedStage = (stageRoleKey ?? "").trim();

  // If the stage was explicitly assigned to a custom additional persona (e.g. a Yard Manager
  // `producer-sarah-jenkins`) that belongs to this case, honor it directly — even on Stage 1.
  if (trimmedStage && !BASE_STANDARD_ROLES.has(trimmedStage) && trimmedSelected.includes(trimmedStage)) {
    return trimmedStage;
  }

  // On non-owner Tutor-led cases (e.g. Tutor + Nurse), always open Stage 1 on the
  // Veterinary Tutor when Stage 1 still points to a standard default role so the student
  // starts clinical reasoning with the Tutor and switches to the Nurse tab when needed.
  if (
    options?.isFirstStage &&
    !trimmedSelected.includes("owner") &&
    trimmedSelected.includes("veterinarian")
  ) {
    return "veterinarian";
  }

  if (trimmedStage && trimmedSelected.includes(trimmedStage)) {
    return trimmedStage;
  }

  const normalizedStage = normalizeBaseSelectableRole(trimmedStage);
  if (normalizedStage && trimmedSelected.includes(normalizedStage)) {
    return trimmedStage;
  }

  if (trimmedSelected.includes("veterinarian")) return "veterinarian";
  if (trimmedSelected.includes("owner")) return "owner";
  if (trimmedSelected.includes("veterinary-nurse")) return "veterinary-nurse";
  if (trimmedSelected.includes("lab-technician")) return "lab-technician";
  return trimmedSelected[0];
}

/**
 * Determines which persona tabs and avatar-switch buttons should appear in
 * Live mode, strictly honoring `selectedPersonaRoles` (both standard and
 * unlimited additional personas) when configured.
 */
export function resolveVisibleLivePersonaRoles(params: {
  selectedPersonaRoles?: readonly string[];
  stageRoles: ReadonlySet<string>;
  personaDirectoryKeys: readonly string[];
  activePersonaKey?: string;
  hasLabStage: boolean;
}): LivePersonaRoleKey[] {
  const { selectedPersonaRoles, stageRoles, personaDirectoryKeys, activePersonaKey, hasLabStage } = params;

  if (selectedPersonaRoles && selectedPersonaRoles.length > 0) {
    const selectedBaseSet = new Set<string>();
    const additionalRoles: string[] = [];
    const seenAdditional = new Set<string>();

    for (const raw of selectedPersonaRoles) {
      const trimmed = String(raw ?? "").trim();
      if (!trimmed) continue;
      if (BASE_STANDARD_ROLES.has(trimmed)) {
        selectedBaseSet.add(trimmed);
      } else if (!seenAdditional.has(trimmed)) {
        seenAdditional.add(trimmed);
        additionalRoles.push(trimmed);
      }
    }

    const baseOrder: string[] = selectedBaseSet.has("owner")
      ? ["owner", "veterinary-nurse", "veterinarian", "lab-technician"]
      : ["veterinarian", "veterinary-nurse", "lab-technician"];

    const visible = [
      ...baseOrder.filter((role) => selectedBaseSet.has(role)),
      ...additionalRoles,
    ];
    if (visible.length > 0) {
      return visible;
    }
  }

  const normalizedActive = normalizeBaseSelectableRole(activePersonaKey);
  const dirHas = (role: string) =>
    personaDirectoryKeys.some((k) => normalizeBaseSelectableRole(k) === role);
  const stageHas = (role: string) =>
    Array.from(stageRoles).some((k) => normalizeBaseSelectableRole(k) === role);

  const hasVet = normalizedActive === "veterinarian" || stageHas("veterinarian") || dirHas("veterinarian");
  const hasOwner = normalizedActive === "owner" || stageHas("owner") || dirHas("owner");
  const hasNurse = normalizedActive === "veterinary-nurse" || stageHas("veterinary-nurse") || dirHas("veterinary-nurse");
  const hasLab = hasLabStage || normalizedActive === "lab-technician" || dirHas("lab-technician");

  const visible: LivePersonaRoleKey[] = [];
  if (hasOwner || (!hasVet && !hasLab)) visible.push("owner");
  if (hasNurse || (!hasVet && !hasLab)) visible.push("veterinary-nurse");
  if (hasVet) visible.push("veterinarian");
  if (hasLab) visible.push("lab-technician");

  // Preserve any custom additional stage/active roles in legacy cases without selectedPersonaRoles
  const extraCustomRoles = new Set<string>();
  for (const sr of stageRoles) {
    const trimmed = String(sr ?? "").trim();
    if (trimmed && !BASE_STANDARD_ROLES.has(trimmed) && !trimmed.startsWith("veterinarian-")) {
      extraCustomRoles.add(trimmed);
    }
  }
  const activeTrimmed = String(activePersonaKey ?? "").trim();
  if (activeTrimmed && !BASE_STANDARD_ROLES.has(activeTrimmed) && !activeTrimmed.startsWith("veterinarian-")) {
    extraCustomRoles.add(activeTrimmed);
  }
  for (const extra of extraCustomRoles) {
    if (!visible.includes(extra)) visible.push(extra);
  }

  return visible;
}

/**
 * Returns true when a nurse or lab technician is also participating in this
 * case alongside the veterinary tutor, so the tutor should delegate raw exam
 * findings and lab result requests to the nurse/lab tab rather than reciting
 * values directly.
 */
export function hasNurseOrLabPartnerForTutor(params: {
  selectedPersonaRoles?: readonly string[];
  personaDirectoryKeys: readonly string[];
}): boolean {
  const { selectedPersonaRoles, personaDirectoryKeys } = params;
  if (selectedPersonaRoles && selectedPersonaRoles.length > 0) {
    return selectedPersonaRoles.some((k) => isClinicalDataStaffRole(k));
  }
  return personaDirectoryKeys.some((k) => isClinicalDataStaffRole(k));
}
