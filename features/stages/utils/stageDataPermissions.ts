import { normalizeStageType } from "@/features/live/utils/normalizeStageType";

export type StageDataPermissions = {
  allowPhysical: boolean;
  allowDiagnostics: boolean;
  isExplicit: boolean;
};

/**
 * Default per-stage data permissions when explicit `settings.allow_physical` /
 * `settings.allow_diagnostics` flags are not set. Mirrors the classic staged
 * OSCE reveal rules so existing cases keep 100% identical behaviour.
 */
export function getDefaultStageDataPermissions(stageType: string): {
  allowPhysical: boolean;
  allowDiagnostics: boolean;
} {
  const normalized = normalizeStageType(stageType);
  if (normalized === "physical") {
    return { allowPhysical: true, allowDiagnostics: false };
  }
  if (normalized === "laboratory") {
    return { allowPhysical: false, allowDiagnostics: true };
  }
  return { allowPhysical: false, allowDiagnostics: false };
}

/**
 * Resolves effective physical-exam and diagnostic/lab reveal permissions for a
 * stage from its `settings` object, falling back to `stageType` defaults when
 * not explicitly configured.
 */
export function resolveStageDataPermissions(
  settings: unknown,
  stageType: string,
): StageDataPermissions {
  const defaults = getDefaultStageDataPermissions(stageType);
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
