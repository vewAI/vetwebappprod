import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { requireAdmin } from "@/app/api/_lib/auth";
import { getDefaultNurseSpecialization } from "@/features/personas/data/defaultNurseSpecializations";
import {
  buildCustomPersonaRoleKey,
  isPersonaClassId,
  type PersonaClassId,
} from "@/features/personas/models/personaClass";
import { refreshSpecializedNurseCases } from "@/features/personas/services/nurseSpecializationService";

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: "Admin client not available" }, { status: 500 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const speciesKey = typeof body.species_key === "string" ? body.species_key.trim().toLowerCase() : "";
  const rangesOnly = body.ranges_only === true;
  const migrateClassRaw = body.migrate_current_to_class;
  const migrateToClass: PersonaClassId | null = isPersonaClassId(migrateClassRaw)
    ? migrateClassRaw
    : null;

  if (!speciesKey) {
    return NextResponse.json({ error: "species_key is required" }, { status: 400 });
  }

  const defaultNurse = getDefaultNurseSpecialization(speciesKey);
  if (!defaultNurse) {
    return NextResponse.json(
      { error: `No canonical default nurse specialization is available for "${speciesKey}".` },
      { status: 400 }
    );
  }

  // 1. Read the current specialization row so we never lose a persona that overwrote it
  const { data: currentRow, error: readErr } = await supabase
    .from("nurse_specializations")
    .select("*")
    .eq("species_key", speciesKey)
    .maybeSingle();

  if (readErr) {
    return NextResponse.json({ error: readErr.message }, { status: 500 });
  }

  let migratedPersona: Record<string, unknown> | null = null;
  const previousDisplayName =
    typeof currentRow?.display_name === "string" ? currentRow.display_name.trim() : "";

  if (
    migrateToClass &&
    currentRow &&
    previousDisplayName &&
    previousDisplayName.toLowerCase() !== defaultNurse.display_name.toLowerCase()
  ) {
    // Preserve the displaced persona (e.g. Aaron Smith) in global_personas under the target Persona Class
    const baseRoleKey = buildCustomPersonaRoleKey(migrateToClass, previousDisplayName);

    // Check if an entry with this role_key already exists
    const { data: existingGlobal } = await supabase
      .from("global_personas")
      .select("id, role_key")
      .eq("role_key", baseRoleKey)
      .maybeSingle();

    const finalRoleKey = existingGlobal
      ? buildCustomPersonaRoleKey(migrateToClass, previousDisplayName, String(Date.now()).slice(-4))
      : baseRoleKey;

    const rawSex = typeof currentRow.sex === "string" ? currentRow.sex.trim().toLowerCase() : "";
    const currentSex: "male" | "female" | "neutral" =
      rawSex === "female" || rawSex === "male" || rawSex === "neutral" ? rawSex : "male";
    const currentVoiceId = (currentRow.voice_id as string | null) ?? (currentSex === "female" ? "alice" : "george");
    const existingMeta =
      currentRow.metadata && typeof currentRow.metadata === "object" && !Array.isArray(currentRow.metadata)
        ? (currentRow.metadata as Record<string, unknown>)
        : {};

    const migratedMetadata: Record<string, unknown> = {
      ...existingMeta,
      personaClass: migrateToClass,
      persona: migrateToClass,
      speciesKey,
      sex: currentSex,
      voiceId: currentVoiceId,
      isCustomPersona: true,
      migratedFromNurseSpecialization: true,
      identity: {
        fullName: previousDisplayName,
        sex: currentSex,
        voiceId: currentVoiceId,
      },
    };

    const { data: inserted, error: migrateError } = await supabase
      .from("global_personas")
      .insert({
        role_key: finalRoleKey,
        display_name: previousDisplayName,
        behavior_prompt: currentRow.behavior_prompt ?? "",
        prompt: `Photorealistic portrait of ${previousDisplayName}, a ${migrateToClass.replace(/-/g, " ")} working in ${speciesKey} veterinary medicine.`,
        image_url: currentRow.image_url ?? null,
        status: currentRow.image_url ? "ready" : "pending",
        metadata: migratedMetadata,
        generated_by: "manual",
      })
      .select("id, role_key, display_name, behavior_prompt, image_url, metadata, status, generated_by, updated_at")
      .single();

    if (migrateError) {
      return NextResponse.json(
        {
          error: `Could not preserve "${previousDisplayName}" before restoring: ${migrateError.message}`,
        },
        { status: 500 }
      );
    }

    migratedPersona = inserted as Record<string, unknown>;
  }

  // 2. Restore either full canonical default OR reference ranges only (preserving
  //    custom behavior_prompt, display_name, portrait, voice, skills, and bundles).
  const existingLabRanges =
    currentRow?.lab_reference_ranges &&
    typeof currentRow.lab_reference_ranges === "object" &&
    !Array.isArray(currentRow.lab_reference_ranges)
      ? (currentRow.lab_reference_ranges as Record<string, string>)
      : {};
  const existingVitalRanges =
    currentRow?.vital_reference_ranges &&
    typeof currentRow.vital_reference_ranges === "object" &&
    !Array.isArray(currentRow.vital_reference_ranges)
      ? (currentRow.vital_reference_ranges as Record<string, string>)
      : {};

  // Legacy 37-row seed keys superseded by compartmentalised defaults
  const LEGACY_SUPERSEDED_KEYS = new Set([
    "hemoglobin",
    "bun",
    "ph (venous)",
    "pco2 (venous)",
    "tp (peritoneal)",
    "wbc (peritoneal)",
  ]);
  const defaultLabLower = new Set(
    Object.keys(defaultNurse.lab_reference_ranges).map((k) => k.trim().toLowerCase()),
  );
  const preservedCustomLabRanges: Record<string, string> = {};
  for (const [k, v] of Object.entries(existingLabRanges)) {
    const low = k.trim().toLowerCase();
    if (!low || defaultLabLower.has(low) || LEGACY_SUPERSEDED_KEYS.has(low)) continue;
    if (typeof v === "string" && v.trim()) {
      preservedCustomLabRanges[k] = v;
    }
  }
  const mergedLabRanges: Record<string, string> = {
    ...defaultNurse.lab_reference_ranges,
    ...preservedCustomLabRanges,
  };
  const mergedVitalRanges: Record<string, string> = {
    ...defaultNurse.vital_reference_ranges,
    ...existingVitalRanges,
  };

  const restoreRow =
    rangesOnly && currentRow
      ? {
          species_key: defaultNurse.species_key,
          display_name: currentRow.display_name || defaultNurse.display_name,
          image_url: currentRow.image_url ?? defaultNurse.image_url,
          sex: currentRow.sex || defaultNurse.sex,
          voice_id: currentRow.voice_id || defaultNurse.voice_id,
          behavior_prompt:
            typeof currentRow.behavior_prompt === "string" && currentRow.behavior_prompt.trim()
              ? currentRow.behavior_prompt
              : defaultNurse.behavior_prompt,
          skills:
            Array.isArray(currentRow.skills) && currentRow.skills.length > 0
              ? currentRow.skills
              : defaultNurse.skills,
          lab_reference_ranges: mergedLabRanges,
          vital_reference_ranges: mergedVitalRanges,
          common_pathologies:
            Array.isArray(currentRow.common_pathologies) && currentRow.common_pathologies.length > 0
              ? currentRow.common_pathologies
              : defaultNurse.common_pathologies,
          metadata:
            currentRow.metadata && typeof currentRow.metadata === "object" && !Array.isArray(currentRow.metadata)
              ? currentRow.metadata
              : defaultNurse.metadata,
          updated_at: new Date().toISOString(),
        }
      : {
          species_key: defaultNurse.species_key,
          display_name: defaultNurse.display_name,
          image_url: defaultNurse.image_url,
          sex: defaultNurse.sex,
          voice_id: defaultNurse.voice_id,
          behavior_prompt: defaultNurse.behavior_prompt,
          skills: defaultNurse.skills,
          lab_reference_ranges: defaultNurse.lab_reference_ranges,
          vital_reference_ranges: defaultNurse.vital_reference_ranges,
          common_pathologies: defaultNurse.common_pathologies,
          metadata: defaultNurse.metadata,
          updated_at: new Date().toISOString(),
        };

  const { data: restored, error: restoreErr } = await supabase
    .from("nurse_specializations")
    .upsert(restoreRow, { onConflict: "species_key" })
    .select()
    .single();

  if (restoreErr) {
    return NextResponse.json({ error: restoreErr.message }, { status: 500 });
  }

  // 3. Refresh system-assigned case nurses so all equine cases regain full clinical knowledge
  let refreshedCases = 0;
  let warning: string | undefined;
  try {
    refreshedCases = await refreshSpecializedNurseCases(supabase, speciesKey);

    // If any auto-assigned case nurse picked up the displaced persona's name/prompt, restore Sarah Mitchell there too
    if (previousDisplayName && previousDisplayName.toLowerCase() !== defaultNurse.display_name.toLowerCase()) {
      await supabase
        .from("case_personas")
        .update({
          display_name: defaultNurse.display_name,
          behavior_prompt: defaultNurse.behavior_prompt,
          image_url: defaultNurse.image_url,
          sex: defaultNurse.sex,
        })
        .eq("role_key", "veterinary-nurse")
        .eq("generated_by", "system")
        .eq("display_name", previousDisplayName);
    }
  } catch (syncError) {
    console.error("Restored nurse specialization but failed to refresh case personas", syncError);
    warning =
      "Nurse specialization was restored, but existing case profiles could not all be refreshed automatically.";
  }

  return NextResponse.json({
    specialization: restored,
    migratedPersona,
    refreshedCases,
    rangesOnly,
    labRangeCount: Object.keys(mergedLabRanges).length,
    warning,
  });
}
