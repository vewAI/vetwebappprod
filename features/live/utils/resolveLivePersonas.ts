import type { LivePersonaRoleKey } from "@/features/live/components/live-controls";

function normalizeSelectableRole(roleKey: string | null | undefined): LivePersonaRoleKey | null {
  if (!roleKey) return null;
  if (roleKey === "veterinarian" || roleKey.startsWith("veterinarian-")) return "veterinarian";
  if (roleKey === "owner" || roleKey === "veterinary-nurse" || roleKey === "lab-technician") {
    return roleKey;
  }
  return null;
}

/**
 * Resolves the default persona role for the current stage while respecting
 * `caseItem.selectedPersonaRoles`. For example, if an educator converts an
 * existing case to Tutor + Nurse (unchecking Owner) while legacy stages still
 * point to `owner`, this automatically opens the session on `veterinarian`.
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

  // On non-owner Tutor-led cases (e.g. Tutor + Nurse), always open Stage 1 on the
  // Veterinary Tutor so the student starts clinical reasoning with the Tutor and
  // switches to the Nurse tab whenever exam findings or lab results are needed.
  if (
    options?.isFirstStage &&
    !selectedPersonaRoles.includes("owner") &&
    selectedPersonaRoles.includes("veterinarian")
  ) {
    return "veterinarian";
  }

  const normalizedStage = normalizeSelectableRole(stageRoleKey);
  if (normalizedStage && selectedPersonaRoles.includes(normalizedStage)) {
    return stageRoleKey;
  }

  if (selectedPersonaRoles.includes("veterinarian")) return "veterinarian";
  if (selectedPersonaRoles.includes("owner")) return "owner";
  if (selectedPersonaRoles.includes("veterinary-nurse")) return "veterinary-nurse";
  if (selectedPersonaRoles.includes("lab-technician")) return "lab-technician";
  return selectedPersonaRoles[0];
}

/**
 * Determines which persona tabs and avatar-switch buttons should appear in
 * Live mode, strictly honoring `selectedPersonaRoles` when configured.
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
    const selectedSet = new Set<LivePersonaRoleKey>();
    for (const raw of selectedPersonaRoles) {
      const normalized = normalizeSelectableRole(raw);
      if (normalized) selectedSet.add(normalized);
    }

    const order: LivePersonaRoleKey[] = selectedSet.has("owner")
      ? ["owner", "veterinary-nurse", "veterinarian", "lab-technician"]
      : ["veterinarian", "veterinary-nurse", "lab-technician"];

    const visible = order.filter((role) => selectedSet.has(role));
    if (visible.length > 0) {
      return visible;
    }
  }

  const normalizedActive = normalizeSelectableRole(activePersonaKey);
  const dirHas = (role: LivePersonaRoleKey) =>
    personaDirectoryKeys.some((k) => normalizeSelectableRole(k) === role);
  const stageHas = (role: LivePersonaRoleKey) =>
    Array.from(stageRoles).some((k) => normalizeSelectableRole(k) === role);

  const hasVet = normalizedActive === "veterinarian" || stageHas("veterinarian") || dirHas("veterinarian");
  const hasOwner = normalizedActive === "owner" || stageHas("owner") || dirHas("owner");
  const hasNurse = normalizedActive === "veterinary-nurse" || stageHas("veterinary-nurse") || dirHas("veterinary-nurse");
  const hasLab = hasLabStage || normalizedActive === "lab-technician" || dirHas("lab-technician");

  const visible: LivePersonaRoleKey[] = [];
  if (hasOwner || (!hasVet && !hasLab)) visible.push("owner");
  if (hasNurse || (!hasVet && !hasLab)) visible.push("veterinary-nurse");
  if (hasVet) visible.push("veterinarian");
  if (hasLab) visible.push("lab-technician");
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
    return (
      selectedPersonaRoles.includes("veterinary-nurse") ||
      selectedPersonaRoles.includes("lab-technician")
    );
  }
  return personaDirectoryKeys.some(
    (k) => k === "veterinary-nurse" || k === "lab-technician",
  );
}
