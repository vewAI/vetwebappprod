import { normalizeStageType } from "@/features/live/utils/normalizeStageType";

export function namesFwec(text: string): boolean {
  return /\b(?:f[\s.-]*w[\s.-]*e[\s.-]*c|fweck?|fec|(?:fa?ecal\s+)?(?:worm\s+)?egg\s+counts?|fa?ecal\s+worm\s+eggs?|mcmaster)\b/i.test(text);
}

/** An explicitly named teaching stage reserves the first FWEC, never a later repeat. */
export function fwecStageDelay(titles: readonly string[], currentIndex: number): number {
  return Math.max(0, titles.findIndex(namesFwec) - currentIndex);
}

export type StageDataPermissions = {
  allowPhysical: boolean;
  allowDiagnostics: boolean;
  isExplicit: boolean;
};

export type StageDataPermissionOptions = {
  /**
   * True for non-owner Tutor team cases (`selected_persona_roles` includes
   * `veterinarian` and excludes `owner`). Used as the single shared fallback
   * across Stage Manager UI, Live findings API, and Nurse system prompts so
   * displayed checkboxes and runtime gating always match identically.
   */
  isNonOwnerTutorCase?: boolean;
};

/** Returns true when a case uses a Tutor team without an Owner persona. */
export function isNonOwnerTutorTeamRoles(roles?: readonly string[] | null): boolean {
  return Boolean(
    Array.isArray(roles) &&
      roles.length > 0 &&
      !roles.includes("owner") &&
      roles.includes("veterinarian"),
  );
}

/**
 * Default per-stage data permissions when explicit `settings.allow_physical` /
 * `settings.allow_diagnostics` flags are not set.
 * - Classic Owner + Nurse OSCE cases keep strict single-modality defaults.
 * - Non-owner Tutor + Nurse cases default History / Physical Exam stages to
 *   **exam-only** (`allowPhysical: true, allowDiagnostics: false`) so labs are
 *   never released prematurely in Stage 1, while Stage 2+ investigation / lab /
 *   treatment stages unlock both exam (for missed vitals) and diagnostics.
 */
export function getDefaultStageDataPermissions(
  stageType: string,
  opts?: StageDataPermissionOptions,
): {
  allowPhysical: boolean;
  allowDiagnostics: boolean;
} {
  const normalized = normalizeStageType(stageType);
  if (opts?.isNonOwnerTutorCase) {
    if (normalized === "history" || normalized === "physical") {
      return { allowPhysical: true, allowDiagnostics: false };
    }
    return { allowPhysical: true, allowDiagnostics: true };
  }
  if (normalized === "physical") {
    return { allowPhysical: true, allowDiagnostics: false };
  }
  if (normalized === "laboratory") {
    return { allowPhysical: false, allowDiagnostics: true };
  }
  return { allowPhysical: false, allowDiagnostics: false };
}

/**
 * Computes explicit `allow_physical` / `allow_diagnostics` flags written onto
 * newly extracted stages for non-owner Tutor + Nurse cases so educators never
 * need to manually tick and untick boxes after creating a case.
 */
export function getTutorNurseStageDataPermissions(
  stageType: string,
  activeStageIndex: number,
  totalActiveStages: number,
  stageTitle = "",
): {
  allowPhysical: boolean;
  allowDiagnostics: boolean;
} {
  if (totalActiveStages <= 1) {
    return { allowPhysical: true, allowDiagnostics: true };
  }
  const normalized = normalizeStageType(stageType);
  const titleExplicitlyLabs =
    /\b(?:ha?ematology|biochem|blood\s*(?:work|test)|lab(?:oratory)?|fa?ecal|fwec|baermann|trach(?:eal)?\s+wash|\bbal\b|bronchoalveolar|radiograph|ultrasound|endoscop|imaging|investigations?)\b/i.test(
      stageTitle,
    );
  if (
    normalized === "history" ||
    normalized === "physical" ||
    (activeStageIndex === 0 && !titleExplicitlyLabs)
  ) {
    return { allowPhysical: true, allowDiagnostics: false };
  }
  return { allowPhysical: true, allowDiagnostics: true };
}

/**
 * Resolves effective physical-exam and diagnostic/lab reveal permissions for a
 * stage from its `settings` object, falling back to `stageType` defaults when
 * not explicitly configured.
 */
export function resolveStageDataPermissions(
  settings: unknown,
  stageType: string,
  opts?: StageDataPermissionOptions,
): StageDataPermissions {
  const defaults = getDefaultStageDataPermissions(stageType, opts);
  const obj =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {};

  const hasExplicitPhysical = typeof obj.allow_physical === "boolean";
  const hasExplicitDiagnostics = typeof obj.allow_diagnostics === "boolean";

  return {
    allowPhysical: hasExplicitPhysical ? (obj.allow_physical as boolean) : defaults.allowPhysical,
    allowDiagnostics: hasExplicitDiagnostics
      ? (obj.allow_diagnostics as boolean)
      : defaults.allowDiagnostics,
    isExplicit: hasExplicitPhysical || hasExplicitDiagnostics,
  };
}
