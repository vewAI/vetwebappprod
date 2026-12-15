import type { SupabaseClient } from "@supabase/supabase-js";
import type { PersonaSeed } from "@/features/personas/models/persona";
import { buildPersonaSeeds } from "@/features/personas/services/personaSeedService";
import {
  applySpecializedNurse,
  resolveCaseSpeciesKey,
} from "@/features/personas/services/nurseSpecializationService";
import { findDistinctAlternativeVoice, normalizeVoiceId } from "@/features/personas/utils/personaVoiceValidation";

type DbPersonaRow = {
  id?: string;
  case_id?: string;
  role_key?: string;
  display_name?: string;
  prompt?: string;
  behavior_prompt?: string;
  status?: string;
  image_url?: string | null;
  metadata?: unknown;
  generated_by?: string;
  last_generated_at?: string | null;
};

export type CustomCasePersonaInput = {
  roleKey: string;
  personaClass?: string;
  displayName?: string;
  imageUrl?: string | null;
  sex?: string | null;
  voiceId?: string | null;
  behaviorPrompt?: string | null;
  sourcePersonaId?: string | null;
};

export type EnsureCasePersonasOptions = {
  selectedRoles?: string[];
  customPersonas?: CustomCasePersonaInput[];
};

const VALID_SEX_VALUES = new Set(["male", "female", "neutral"]);

export function resolveSelectedPersonaRoles(
  caseBody: Record<string, unknown>,
  explicitRoles?: string[]
): Set<string> {
  if (Array.isArray(explicitRoles) && explicitRoles.length > 0) {
    return new Set(explicitRoles.map((r) => String(r).trim()).filter(Boolean));
  }
  const settings = toRecord(caseBody["settings"]);
  const fromSettings = settings?.selected_persona_roles;
  if (Array.isArray(fromSettings) && fromSettings.length > 0) {
    return new Set(fromSettings.map((r) => String(r).trim()).filter(Boolean));
  }
  return new Set(["owner", "veterinary-nurse"]);
}

/**
 * Ensures case_personas rows exist for a case.
 *
 * SIMPLIFIED APPROACH (case-only personas):
 * - Each case has its own independent personas in case_personas table
 * - Respects `selectedRoles` so cases can opt out of owner/nurse (e.g. vet-only cases)
 * - If admin selected a source persona (via AvatarSelector), we copy its data
 * - Otherwise we use generated defaults from persona templates
 */
export async function ensureCasePersonas(
  supabase: SupabaseClient,
  caseId: string,
  caseBody: Record<string, unknown>,
  options?: EnsureCasePersonasOptions
): Promise<void> {
  const allowedRoles = resolveSelectedPersonaRoles(caseBody, options?.selectedRoles);
  // NEVER seed a generic unspecialized `veterinary-nurse` from templates — nurses must
  // ALWAYS come strictly from a species-matched row in `nurse_specializations`.
  const seeds = buildPersonaSeeds(caseId, caseBody).filter(
    (seed) => allowedRoles.has(seed.roleKey) && seed.roleKey !== "veterinary-nurse",
  );

  const { data: existingRows, error: fetchError } = await supabase
    .from("case_personas")
    .select("role_key, status, generated_by, display_name, prompt, behavior_prompt, metadata, image_url, last_generated_at")
    .eq("case_id", caseId);

  if (fetchError) {
    console.error("Failed to read existing case personas", fetchError);
    return;
  }

  const existingRoleMap = new Map<string, DbPersonaRow>();
  (existingRows ?? []).forEach((row) => {
    if (row?.role_key) {
      existingRoleMap.set(row.role_key, row);
    }
  });

  // Cache for source personas (when copying from another case's persona)
  const sourcePersonaCache = new Map<string, DbPersonaRow | null>();

  // Track assigned voices to avoid collisions among seeded personas
  const assignedVoiceIds: string[] = [];
  existingRoleMap.forEach((row) => {
    const meta = toRecord(row.metadata);
    const vId = (meta?.voiceId ?? toRecord(meta?.identity)?.voiceId) as string | undefined;
    if (vId) assignedVoiceIds.push(vId);
  });

  const pendingInserts: DbPersonaRow[] = [];
  const pendingUpdates: Record<string, unknown>[] = [];

  for (const seed of seeds) {
    const existing = existingRoleMap.get(seed.roleKey);

    // If a source persona ID was specified (from AvatarSelector), load it to copy data
    const sourcePersona = seed.sharedPersonaKey ? await loadSourcePersona(supabase, seed.sharedPersonaKey, sourcePersonaCache) : null;

    // Build the persona data - prefer source persona data if available, then existing, then seed defaults
    const displayName = sourcePersona?.display_name ?? existing?.display_name ?? seed.displayName;
    const prompt = sourcePersona?.prompt ?? existing?.prompt ?? seed.prompt;
    const behaviorPrompt = sourcePersona?.behavior_prompt ?? existing?.behavior_prompt ?? seed.behaviorPrompt;
    const imageUrl = seed.imageUrl ?? sourcePersona?.image_url ?? existing?.image_url ?? null;
    const status = imageUrl ? "ready" : (existing?.status ?? "pending");

    // Merge metadata
    const mergedMetadata = buildMetadata(sourcePersona?.metadata, existing?.metadata, seed);

    // Ensure seeded voice does not collide with other personas in the same case
    let candidateVoice = (mergedMetadata?.voiceId ?? toRecord(mergedMetadata?.identity)?.voiceId) as string | undefined;
    if (candidateVoice && assignedVoiceIds.some((taken) => normalizeVoiceId(taken) === normalizeVoiceId(candidateVoice))) {
      const candidateSex = (mergedMetadata?.sex ?? toRecord(mergedMetadata?.identity)?.sex) as string | undefined;
      const altVoice = findDistinctAlternativeVoice(assignedVoiceIds, candidateSex, candidateVoice);
      candidateVoice = altVoice;
      if (mergedMetadata) {
        mergedMetadata.voiceId = altVoice;
        if (mergedMetadata.identity && typeof mergedMetadata.identity === "object") {
          (mergedMetadata.identity as Record<string, unknown>).voiceId = altVoice;
        }
      }
    }
    if (candidateVoice) {
      assignedVoiceIds.push(candidateVoice);
    }

    if (!existing) {
      // Insert new persona for this case
      pendingInserts.push({
        case_id: caseId,
        role_key: seed.roleKey,
        display_name: displayName,
        prompt,
        behavior_prompt: behaviorPrompt,
        metadata: mergedMetadata,
        status,
        image_url: imageUrl,
        generated_by: "system",
      });
      continue;
    }

    // Only update if system-managed (respect manual edits)
    const isManuallyEdited = existing.generated_by === "manual";
    if (isManuallyEdited) {
      continue;
    }

    // Update existing persona with new data
    pendingUpdates.push({
      case_id: caseId,
      role_key: seed.roleKey,
      display_name: displayName,
      prompt,
      behavior_prompt: behaviorPrompt,
      metadata: mergedMetadata,
      status,
      image_url: imageUrl,
    });
  }

  if (pendingInserts.length) {
    const { error: insertError } = await supabase.from("case_personas").insert(pendingInserts);
    if (insertError) {
      console.error("Failed to insert case personas", insertError);
    }
  }

  if (pendingUpdates.length) {
    const { error: updateError } = await supabase.from("case_personas").upsert(pendingUpdates, { onConflict: "case_id,role_key" });
    if (updateError) {
      console.error("Failed to update case personas", updateError);
    }
  }

  // Apply a species-specialized nurse ONLY when veterinary-nurse is selected for this case.
  // Never leave a generic/unspecialized nurse behind if no species nurse exists.
  if (allowedRoles.has("veterinary-nurse")) {
    try {
      const resolvedSpeciesKey = resolveCaseSpeciesKey(caseBody);
      const applied = resolvedSpeciesKey
        ? await applySpecializedNurse(supabase, caseId, resolvedSpeciesKey, { force: true })
        : false;
      if (!applied) {
        console.warn(
          `[ensureCasePersonas] No species-specialized nurse available for case "${caseId}" (species="${resolvedSpeciesKey ?? "unspecified"}") — removing any unspecialized nurse row.`,
        );
        await supabase
          .from("case_personas")
          .delete()
          .eq("case_id", caseId)
          .eq("role_key", "veterinary-nurse");
      }
    } catch (e) {
      console.warn("Failed to apply specialized nurse", e);
    }
  }

  // Persist any selected additional personas (e.g. Veterinarian / Tutor, Lab Technician)
  const customList = options?.customPersonas ?? [];
  if (customList.length > 0) {
    const customUpserts: Record<string, unknown>[] = [];
    for (const cp of customList) {
      const roleKey = String(cp.roleKey ?? "").trim();
      if (!roleKey || !allowedRoles.has(roleKey)) continue;
      const displayName = String(cp.displayName ?? "").trim() || roleKey;
      const rawSex = typeof cp.sex === "string" ? cp.sex.trim().toLowerCase() : "";
      const sex = VALID_SEX_VALUES.has(rawSex) ? rawSex : null;
      const voiceId = typeof cp.voiceId === "string" && cp.voiceId.trim() ? cp.voiceId.trim() : undefined;
      const imageUrl = typeof cp.imageUrl === "string" && cp.imageUrl.trim() ? cp.imageUrl.trim() : null;
      const behaviorPrompt = typeof cp.behaviorPrompt === "string" ? cp.behaviorPrompt.trim() : "";
      const personaClass = cp.personaClass || roleKey;
      const existingCustom = existingRoleMap.get(roleKey);
      const existingCustomMeta = toRecord(existingCustom?.metadata);

      let nurseSpecMeta: Record<string, unknown> | undefined;
      if (
        typeof cp.sourcePersonaId === "string" &&
        cp.sourcePersonaId.startsWith("nurse-spec:")
      ) {
        const specId = cp.sourcePersonaId.slice("nurse-spec:".length).trim();
        if (specId) {
          try {
            const { data: specRow } = await supabase
              .from("nurse_specializations")
              .select(
                "id, species_key, display_name, image_url, sex, voice_id, skills, lab_reference_ranges, vital_reference_ranges, common_pathologies, metadata",
              )
              .eq("id", specId)
              .maybeSingle();
            if (specRow) {
              const specMeta = toRecord(specRow.metadata);
              nurseSpecMeta = {
                id: specRow.id,
                speciesKey: specRow.species_key,
                displayName: specRow.display_name,
                imageUrl: specRow.image_url,
                sex: specRow.sex,
                voiceId: specRow.voice_id,
                skills: specRow.skills,
                labReferenceRanges: specRow.lab_reference_ranges,
                vitalReferenceRanges: specRow.vital_reference_ranges,
                commonPathologies: specRow.common_pathologies,
                ...(specMeta?.bundled_tests ? { bundledTests: specMeta.bundled_tests } : {}),
              };
            }
          } catch (specErr) {
            console.warn("[ensureCasePersonas] Failed to copy nurseSpecialization metadata for custom persona", specErr);
          }
        }
      } else if (
        personaClass === "veterinary-nurse" &&
        existingCustomMeta?.nurseSpecialization &&
        existingCustomMeta?.sourcePersonaId === (cp.sourcePersonaId ?? undefined)
      ) {
        nurseSpecMeta = existingCustomMeta.nurseSpecialization as Record<string, unknown>;
      }

      const metadata: Record<string, unknown> = {
        persona: personaClass,
        personaClass,
        sex: sex ?? undefined,
        voiceId,
        sourcePersonaId: cp.sourcePersonaId ?? undefined,
        ...(nurseSpecMeta ? { nurseSpecialization: nurseSpecMeta } : {}),
        identity: {
          fullName: displayName,
          sex: sex ?? "neutral",
          voiceId: voiceId ?? "george",
        },
      };

      customUpserts.push({
        case_id: caseId,
        role_key: roleKey,
        display_name: displayName,
        behavior_prompt: behaviorPrompt,
        prompt: `Photorealistic portrait of ${displayName}, a ${personaClass.replace(/-/g, " ")} in a veterinary clinical setting.`,
        image_url: imageUrl,
        sex,
        metadata,
        status: imageUrl ? "ready" : "pending",
        generated_by: "manual",
      });
    }

    if (customUpserts.length > 0) {
      const { error: customError } = await supabase
        .from("case_personas")
        .upsert(customUpserts, { onConflict: "case_id,role_key" });
      if (customError) {
        console.error("Failed to upsert custom case personas", customError);
      }
    }
  }
}

/**
 * Load a source persona to copy data from.
 * Format: "case:{uuid}" - references a case_personas row by ID
 * Format: "global:{uuid}" - legacy format, looks up global_personas for migration
 * Legacy: plain string - search by role_key in case_personas
 */
async function loadSourcePersona(supabase: SupabaseClient, sourceKey: string, cache: Map<string, DbPersonaRow | null>): Promise<DbPersonaRow | null> {
  if (cache.has(sourceKey)) {
    return cache.get(sourceKey) ?? null;
  }

  // Format: "case:{uuid}" - direct lookup by ID
  if (sourceKey.startsWith("case:")) {
    const personaId = sourceKey.slice(5);
    const { data, error } = await supabase
      .from("case_personas")
      .select("id, case_id, role_key, display_name, prompt, behavior_prompt, status, image_url, metadata")
      .eq("id", personaId)
      .maybeSingle();

    if (error) {
      console.error("Failed to load source persona by ID", error);
      cache.set(sourceKey, null);
      return null;
    }

    cache.set(sourceKey, data ?? null);
    return data ?? null;
  }

  // Legacy format: "global:{uuid}" - look up from global_personas for backwards compatibility
  // This allows older cases with global references to still load their selected persona data
  if (sourceKey.startsWith("global:")) {
    const personaId = sourceKey.slice(7);
    const { data, error } = await supabase
      .from("global_personas")
      .select("id, role_key, display_name, prompt, behavior_prompt, status, image_url, metadata")
      .eq("id", personaId)
      .maybeSingle();

    if (error) {
      console.warn(`Failed to load legacy global persona: ${sourceKey}`, error);
      cache.set(sourceKey, null);
      return null;
    }

    if (data) {
      // Convert to DbPersonaRow format (case_id is undefined since it's from global)
      const row: DbPersonaRow = {
        ...data,
        case_id: undefined,
      };
      cache.set(sourceKey, row);
      return row;
    }

    cache.set(sourceKey, null);
    return null;
  }

  // Legacy fallback: search by role_key (for old data)
  const { data, error } = await supabase
    .from("case_personas")
    .select("id, case_id, role_key, display_name, prompt, behavior_prompt, status, image_url, metadata")
    .eq("role_key", sourceKey)
    .not("image_url", "is", null)
    .order("created_at", { ascending: true })
    .limit(1);

  if (error) {
    console.error("Failed to load source persona by role_key", error);
    cache.set(sourceKey, null);
    return null;
  }

  const row = data?.[0] ?? null;
  cache.set(sourceKey, row);
  return row;
}

/**
 * Build merged metadata for a persona
 */
function buildMetadata(sourceMetadata: unknown, existingMetadata: unknown, seed: PersonaSeed): Record<string, unknown> | null {
  const source = toRecord(sourceMetadata);
  const existing = toRecord(existingMetadata);
  const seedMeta = seed.metadata ?? {};

  const merged: Record<string, unknown> = {
    ...(source ?? {}),
    ...(existing ?? {}),
    ...seedMeta,
  };

  // Preserve identity from seed (generated based on case context)
  if (seedMeta.identity) {
    merged.identity = seedMeta.identity;
  }
  if (seedMeta.sex) {
    merged.sex = seedMeta.sex;
  }
  if (seedMeta.voiceId) {
    merged.voiceId = seedMeta.voiceId;
  }

  // Track source if we copied from another persona
  if (seed.sharedPersonaKey) {
    merged.copiedFrom = seed.sharedPersonaKey;
  }

  return Object.keys(merged).length ? merged : null;
}

function toRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}
