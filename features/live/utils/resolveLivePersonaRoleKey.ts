import type { Stage } from "@/features/stages/types";
import { STAGE_TYPE_TO_PERSONA } from "../types";

const OWNER_HINTS = ["history", "owner", "client", "communication", "diagnostic"];
// Laboratory & test stages are handled by the NURSE in the live session —
// the nurse is the single gatekeeper of test results (released only on
// explicit request). The lab persona remains available via manual switch.
const NURSE_HINTS = ["nurse", "physical", "treatment", "exam", "technician", "test", "lab", "laboratory"];

const STANDARD_FALLBACK_STAGE_ROLES = new Set(["owner", "veterinary-nurse", "lab-technician"]);

/**
 * Resolve which persona answers for a given stage in the live session.
 *
 * Resolution order (most authoritative first):
 * 1. Explicit `veterinarian` / custom additional persona `personaRoleKey` (e.g.
 *    `producer-sarah-jenkins`, `professor-dr-evans`, `veterinary-assistant-alex`,
 *    or any custom slug explicitly assigned in Stage Manager).
 * 2. `settings.stage_type` → `STAGE_TYPE_TO_PERSONA`
 * 3. Title/role keyword inference (e.g. "History Taking" → owner). This is what
 *    makes the FIRST stage always talk to the OWNER, even when the DB row's
 *    `persona_role_key` was left as "veterinary-nurse".
 * 4. DB `personaRoleKey` — used when the title gives no signal (custom stages).
 */
export function resolveLivePersonaRoleKey(stage: Stage | undefined | null): string {
  if (!stage) return "veterinary-nurse";

  const settings = stage.settings as Record<string, unknown> | undefined;
  const stageType = typeof settings?.stage_type === "string" ? settings.stage_type : "";
  const explicitKey = typeof stage.personaRoleKey === "string" ? stage.personaRoleKey.trim() : "";

  // Explicit veterinarian / tutor OR any custom additional persona (e.g. Yard Manager
  // `producer-*`, Clinical Professor `professor-*`, second Owner/Nurse/Vet) assigned on
  // a stage ALWAYS takes precedence regardless of stage_type or title keywords.
  if (explicitKey && !STANDARD_FALLBACK_STAGE_ROLES.has(explicitKey)) {
    return explicitKey;
  }

  if (stageType) {
    const mapped = STAGE_TYPE_TO_PERSONA[stageType];
    if (mapped) return mapped;
  }

  const text = `${stage.title ?? ""} ${stage.role ?? ""}`.toLowerCase();
  if (text.includes("veterinarian") || text.includes("tutor")) {
    return explicitKey || "veterinarian";
  }
  if (OWNER_HINTS.some((hint) => text.includes(hint))) return "owner";
  if (NURSE_HINTS.some((hint) => text.includes(hint))) return "veterinary-nurse";

  if (explicitKey) return explicitKey;

  return "veterinary-nurse";
}
