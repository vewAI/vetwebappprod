import type { Stage } from "@/features/stages/types";
import { STAGE_TYPE_TO_PERSONA } from "../types";

const OWNER_HINTS = ["history", "owner", "client", "communication", "diagnostic"];
// Laboratory & test stages are handled by the NURSE in the live session —
// the nurse is the single gatekeeper of test results (released only on
// explicit request). The lab persona remains available via manual switch.
const NURSE_HINTS = ["nurse", "physical", "treatment", "exam", "technician", "test", "lab", "laboratory"];

/**
 * Resolve which persona answers for a given stage in the live session.
 *
 * Resolution order (most authoritative first):
 * 1. `settings.stage_type` → `STAGE_TYPE_TO_PERSONA`
 * 2. Title/role keyword inference (e.g. "History Taking" → owner). This is what
 *    makes the FIRST stage always talk to the OWNER, even when the DB row's
 *    `persona_role_key` was left as "veterinary-nurse".
 * 3. DB `personaRoleKey` — used only when the title gives no signal (custom stages).
 */
export function resolveLivePersonaRoleKey(stage: Stage | undefined | null): string {
  if (!stage) return "veterinary-nurse";

  const settings = stage.settings as Record<string, unknown> | undefined;
  const stageType = typeof settings?.stage_type === "string" ? settings.stage_type : "";

  // Explicit veterinarian / tutor assignment on a stage ALWAYS takes precedence
  // regardless of stage_type (so Tutor-led physical/diagnostic/custom stages open on the Tutor).
  if (
    stage.personaRoleKey &&
    (stage.personaRoleKey === "veterinarian" || stage.personaRoleKey.startsWith("veterinarian-"))
  ) {
    return stage.personaRoleKey;
  }

  if (stageType) {
    const mapped = STAGE_TYPE_TO_PERSONA[stageType];
    if (mapped) return mapped;
  }

  const text = `${stage.title ?? ""} ${stage.role ?? ""}`.toLowerCase();
  if (text.includes("veterinarian") || text.includes("tutor")) {
    return stage.personaRoleKey || "veterinarian";
  }
  if (OWNER_HINTS.some((hint) => text.includes(hint))) return "owner";
  if (NURSE_HINTS.some((hint) => text.includes(hint))) return "veterinary-nurse";

  if (stage.personaRoleKey) return stage.personaRoleKey;

  return "veterinary-nurse";
}
