import type { SupabaseClient } from "@supabase/supabase-js";
import type { NurseSpecialization } from "@/features/personas/models/nurseSpecialization";
import { normalizeSpeciesKey } from "@/features/cases/services/caseCompletion";
import { findDistinctAlternativeVoice, normalizeVoiceId } from "@/features/personas/utils/personaVoiceValidation";
import {
  isLegacyEquineSeedLabRanges,
  mergeRestoredEquineLabRanges,
} from "@/features/personas/data/defaultNurseSpecializations";

export async function getNurseForSpecies(supabase: SupabaseClient, species?: string | null): Promise<NurseSpecialization | null> {
  if (!species) return null;
  const trimmed = String(species).trim();
  const key = normalizeSpeciesKey(trimmed) ?? trimmed.toLowerCase();
  if (!key) return null;

  let { data, error } = await supabase.from("nurse_specializations").select("*").eq("species_key", key).limit(1).maybeSingle();

  if (error) {
    console.error("Failed to fetch nurse specialization", error);
    return null;
  }

  // Fallback to case-insensitive lookup in case a specialization row was saved with mixed casing (e.g. "Equine")
  if (!data) {
    const selectBuilder = supabase.from("nurse_specializations").select("*") as unknown as {
      ilike?: (col: string, pattern: string) => {
        limit: (n: number) => { maybeSingle: () => Promise<{ data: typeof data; error: typeof error }> };
      };
    };
    if (typeof selectBuilder?.ilike === "function") {
      const ilikeRes = await selectBuilder.ilike("species_key", key).limit(1).maybeSingle();
      if (!ilikeRes.error && ilikeRes.data) {
        data = ilikeRes.data;
      }
    }
  }

  if (!data) return null;

  const resolvedSpeciesKey = String(data.species_key ?? key).trim().toLowerCase();
  let effectiveLabRanges: Record<string, string> | null = data.lab_reference_ranges ?? null;

  // Non-destructively upgrade legacy 37/58-range Equine Nurse DB rows to the full
  // 203-parameter equine reference range library whenever the Equine Nurse is fetched
  // (Live sessions, Case Viewer, Case Entry, or Admin Personas), preserving custom
  // behavior prompts and any user-added parameters.
  if (
    resolvedSpeciesKey === "equine" &&
    data.lab_reference_ranges &&
    isLegacyEquineSeedLabRanges(data.lab_reference_ranges as Record<string, string>)
  ) {
    effectiveLabRanges = mergeRestoredEquineLabRanges(
      data.lab_reference_ranges as Record<string, string>,
    );
    if (data.id) {
      try {
        const table = supabase.from("nurse_specializations") as unknown as {
          update?: (payload: Record<string, unknown>) => {
            eq: (col: string, val: string) => Promise<{ error?: unknown }>;
          };
        };
        if (typeof table?.update === "function") {
          await table
            .update({
              lab_reference_ranges: effectiveLabRanges,
              updated_at: new Date().toISOString(),
            })
            .eq("id", data.id);
        }
      } catch {
        // Non-blocking best-effort DB sync (e.g. read-only/student RLS or mock clients)
      }
    }
  }

  // Map database fields to the TypeScript model shape
  const mapped: NurseSpecialization = {
    id: data.id,
    speciesKey: data.species_key ?? key,
    displayName: data.display_name ?? "",
    imageUrl: data.image_url ?? null,
    sex: data.sex ?? null,
    voiceId: data.voice_id ?? null,
    behaviorPrompt: data.behavior_prompt ?? "",
    skills: (data.skills as NurseSpecialization["skills"]) ?? [],
    labReferenceRanges: effectiveLabRanges,
    vitalReferenceRanges: data.vital_reference_ranges ?? null,
    commonPathologies: data.common_pathologies ?? null,
    bundledTests: (data.metadata?.bundled_tests as Record<string, string[]> | undefined) ?? data.bundled_tests ?? null,
    metadata: data.metadata ?? null,
    createdAt: data.created_at ?? undefined,
    updatedAt: data.updated_at ?? undefined,
  };

  return mapped;
}

export function resolveCaseSpeciesKey(caseBody: Record<string, unknown> | null | undefined): string | null {
  if (!caseBody) return null;
  return (
    normalizeSpeciesKey(typeof caseBody["species"] === "string" ? caseBody["species"] : null) ??
    normalizeSpeciesKey(typeof caseBody["category"] === "string" ? caseBody["category"] : null) ??
    normalizeSpeciesKey(typeof caseBody["title"] === "string" ? caseBody["title"] : null) ??
    normalizeSpeciesKey(typeof caseBody["description"] === "string" ? caseBody["description"] : null)
  );
}

/**
 * Validates that a case selecting `veterinary-nurse` has a resolvable species
 * AND a configured species-specialized nurse with reference ranges.
 * A nurse without a matching species specialization must never be used.
 */
export async function validateSpeciesNurseForCase(
  supabase: SupabaseClient,
  caseBody: Record<string, unknown>,
): Promise<{ valid: true; speciesKey: string; nurse: NurseSpecialization } | { valid: false; error: string }> {
  const speciesKey = resolveCaseSpeciesKey(caseBody);
  if (!speciesKey) {
    return {
      valid: false,
      error:
        "A case species is required when a Veterinary Nurse is selected, so the correct species-specialized nurse and reference ranges are used.",
    };
  }

  const nurse = await getNurseForSpecies(supabase, speciesKey);
  if (!nurse) {
    const label = speciesKey.charAt(0).toUpperCase() + speciesKey.slice(1);
    return {
      valid: false,
      error: `No species-specialized nurse is configured for "${label}". A nurse without a specified species cannot be used — add one under Admin → Personas → Nurses or uncheck Veterinary Nurse.`,
    };
  }

  return { valid: true, speciesKey, nurse };
}

/**
 * Applies a specialized nurse to a case by upserting a `case_personas` row
 * for role_key = 'veterinary-nurse'. Returns true if applied/matched, false if
 * no matching species-specialized nurse exists.
 */
export async function applySpecializedNurse(
  supabase: SupabaseClient,
  caseId: string,
  species?: string | null,
  options?: { force?: boolean },
): Promise<boolean> {
  if (!caseId) return false;
  const nurse = await getNurseForSpecies(supabase, species ?? null);
  if (!nurse) return false;

  // Check existing persona for the case
  const { data: existing, error: fetchError } = await supabase
    .from("case_personas")
    .select("generated_by, id, display_name, metadata")
    .eq("case_id", caseId)
    .eq("role_key", "veterinary-nurse")
    .maybeSingle();

  if (fetchError) {
    console.error("Failed to check existing case persona", fetchError);
    // continue with upsert (best-effort)
  }

  // Respect truly manual edits by professors ONLY when the nurse already belongs to the
  // matching species specialization AND its display name matches the specialization record.
  // Always replace legacy generic placeholders (e.g. Martin Lambert, unspecialized pool names
  // like Isabella Chen) or nurses belonging to a different species.
  const existingSpec = (existing?.metadata as Record<string, unknown> | null)?.nurseSpecialization as
    | Record<string, unknown>
    | undefined;
  const existingSpecSpecies =
    typeof existingSpec?.speciesKey === "string" ? existingSpec.speciesKey.trim().toLowerCase() : "";
  const existingSpecName =
    typeof existingSpec?.displayName === "string" ? existingSpec.displayName.trim() : "";
  const matchesTargetSpecies = Boolean(
    existingSpec &&
      existingSpecSpecies &&
      existingSpecSpecies === nurse.speciesKey.trim().toLowerCase() &&
      (!existingSpecName || existing?.display_name === existingSpecName),
  );
  if (
    !options?.force &&
    existing &&
    existing.generated_by === "manual" &&
    existing.display_name !== "Martin Lambert" &&
    matchesTargetSpecies
  ) {
    return true;
  }

  // Check if owner persona exists on this case and avoid duplicate voices
  let effectiveNurseVoice = nurse.voiceId ?? undefined;
  const { data: siblingPersonas } = await supabase
    .from("case_personas")
    .select("role_key, metadata")
    .eq("case_id", caseId);

  if (siblingPersonas && siblingPersonas.length > 0 && effectiveNurseVoice) {
    const takenVoiceIds: string[] = [];
    siblingPersonas.forEach((p) => {
      if (p.role_key === "veterinary-nurse") return;
      const m = p.metadata as Record<string, unknown> | null;
      const v = (m?.voiceId ?? (m?.identity as Record<string, unknown>)?.voiceId) as string | undefined;
      if (v) takenVoiceIds.push(v);
    });
    if (takenVoiceIds.some((taken) => normalizeVoiceId(taken) === normalizeVoiceId(effectiveNurseVoice))) {
      effectiveNurseVoice = findDistinctAlternativeVoice(takenVoiceIds, nurse.sex, effectiveNurseVoice);
    }
  }

  const rawSex = typeof nurse.sex === "string" ? nurse.sex.trim().toLowerCase() : "";
  const normalizedSex =
    rawSex === "male" || rawSex === "female" || rawSex === "neutral" ? rawSex : null;

  const metadata: Record<string, unknown> = {
    sex: normalizedSex ?? undefined,
    voiceId: effectiveNurseVoice,
    identity: {
      sex: normalizedSex ?? undefined,
      voiceId: effectiveNurseVoice,
    },
    nurseSpecialization: {
      id: nurse.id,
      speciesKey: nurse.speciesKey,
      displayName: nurse.displayName,
      imageUrl: nurse.imageUrl,
      sex: normalizedSex ?? nurse.sex,
      voiceId: effectiveNurseVoice,
      skills: nurse.skills,
      labReferenceRanges: nurse.labReferenceRanges,
      vitalReferenceRanges: nurse.vitalReferenceRanges,
      commonPathologies: nurse.commonPathologies,
      bundledTests: nurse.bundledTests,
    },
  };

  const upsertRow = {
    case_id: caseId,
    role_key: "veterinary-nurse",
    display_name: nurse.displayName,
    behavior_prompt: nurse.behaviorPrompt,
    metadata,
    image_url: nurse.imageUrl ?? null,
    sex: normalizedSex,
    status: "ready",
    generated_by: "system",
  };

  const { error: upsertError } = await supabase.from("case_personas").upsert(upsertRow, { onConflict: "case_id,role_key" });

  if (upsertError) {
    console.error("Failed to upsert specialized nurse persona", upsertError);
    return false;
  }
  return true;
}

/** Refresh clinical knowledge in automatically assigned case nurses after an admin save. */
export async function refreshSpecializedNurseCases(
  supabase: SupabaseClient,
  speciesKey: string,
): Promise<number> {
  const nurse = await getNurseForSpecies(supabase, speciesKey);
  if (!nurse) throw new Error("Saved nurse specialization could not be reloaded");

  const { data: personas, error: fetchError } = await supabase
    .from("case_personas")
    .select("id, metadata")
    .eq("role_key", "veterinary-nurse")
    .eq("generated_by", "system")
    .contains("metadata", { nurseSpecialization: { speciesKey: nurse.speciesKey } });
  if (fetchError) throw fetchError;

  for (const persona of personas ?? []) {
    const metadata = (persona.metadata ?? {}) as Record<string, unknown>;
    const previous = (metadata.nurseSpecialization ?? {}) as Record<string, unknown>;
    const { error: updateError } = await supabase
      .from("case_personas")
      .update({
        display_name: nurse.displayName,
        behavior_prompt: nurse.behaviorPrompt,
        image_url: nurse.imageUrl ?? null,
        metadata: {
          ...metadata,
          nurseSpecialization: {
            ...previous,
            id: nurse.id,
            speciesKey: nurse.speciesKey,
            displayName: nurse.displayName,
            imageUrl: nurse.imageUrl,
            skills: nurse.skills,
            labReferenceRanges: nurse.labReferenceRanges,
            vitalReferenceRanges: nurse.vitalReferenceRanges,
            commonPathologies: nurse.commonPathologies,
            bundledTests: nurse.bundledTests,
          },
        },
      })
      .eq("id", persona.id)
      .eq("generated_by", "system");
    if (updateError) throw updateError;
  }

  return personas?.length ?? 0;
}
