import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { requireAdmin } from "@/app/api/_lib/auth";
import { refreshSpecializedNurseCases } from "@/features/personas/services/nurseSpecializationService";
import {
  DEFAULT_EQUINE_NURSE,
  isLegacyEquineSeedLabRanges,
  mergeRestoredEquineLabRanges,
} from "@/features/personas/data/defaultNurseSpecializations";

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: "Admin client not available" }, { status: 500 });
  }

  const { data, error } = await supabase
    .from("nurse_specializations")
    .select("*")
    .order("species_key", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Non-destructive one-time auto-upgrade: if the Equine Nurse row is still stuck
  // on the legacy 37/58-range seed ("TP (peritoneal)" / "WBC (peritoneal)" with no
  // fluid cytology ranges), automatically restore Marco's full 203-parameter equine
  // lab library while preserving display_name, custom behavior_prompt, portrait,
  // skills, bundled_tests, and any custom ranges.
  const rows = Array.isArray(data) ? [...data] : [];
  const equineIdx = rows.findIndex(
    (r) => typeof r?.species_key === "string" && r.species_key.trim().toLowerCase() === "equine",
  );
  if (equineIdx !== -1) {
    const equineRow = rows[equineIdx];
    const currentLab =
      equineRow?.lab_reference_ranges &&
      typeof equineRow.lab_reference_ranges === "object" &&
      !Array.isArray(equineRow.lab_reference_ranges)
        ? (equineRow.lab_reference_ranges as Record<string, string>)
        : {};
    if (isLegacyEquineSeedLabRanges(currentLab)) {
      const mergedLab = mergeRestoredEquineLabRanges(
        currentLab,
        DEFAULT_EQUINE_NURSE.lab_reference_ranges,
      );
      const currentVitals =
        equineRow?.vital_reference_ranges &&
        typeof equineRow.vital_reference_ranges === "object" &&
        !Array.isArray(equineRow.vital_reference_ranges)
          ? (equineRow.vital_reference_ranges as Record<string, string>)
          : {};
      const mergedVitals = {
        ...DEFAULT_EQUINE_NURSE.vital_reference_ranges,
        ...currentVitals,
      };
      const { data: upgraded, error: upgradeErr } = await supabase
        .from("nurse_specializations")
        .update({
          lab_reference_ranges: mergedLab,
          vital_reference_ranges: mergedVitals,
          updated_at: new Date().toISOString(),
        })
        .eq("species_key", equineRow.species_key)
        .select()
        .single();
      if (!upgradeErr && upgraded) {
        rows[equineIdx] = upgraded;
        try {
          await refreshSpecializedNurseCases(supabase, "equine");
        } catch (syncErr) {
          console.error("Auto-upgraded equine lab ranges but failed to refresh case personas", syncErr);
        }
      }
    }
  }

  return NextResponse.json({ specializations: rows });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: "Admin client not available" }, { status: 500 });
  }

  const body = await request.json();
  const {
    species_key,
    display_name,
    behavior_prompt,
    skills,
    lab_reference_ranges,
    vital_reference_ranges,
    common_pathologies,
    sex,
    voice_id,
    image_url,
    metadata,
    mode,
  } = body;

  const normalizedSpeciesKey =
    typeof species_key === "string" ? species_key.trim().toLowerCase() : "";

  if (!normalizedSpeciesKey || !display_name) {
    return NextResponse.json({ error: "species_key and display_name are required" }, { status: 400 });
  }

  // Prevent accidentally overwriting an existing species nurse when creating a new entry
  if (mode === "create") {
    const { data: existing, error: checkError } = await supabase
      .from("nurse_specializations")
      .select("id, display_name")
      .eq("species_key", normalizedSpeciesKey)
      .maybeSingle();

    if (checkError) {
      return NextResponse.json({ error: checkError.message }, { status: 500 });
    }

    if (existing) {
      return NextResponse.json(
        {
          error: `A nurse specialization for "${normalizedSpeciesKey}" already exists (${existing.display_name}). Edit the existing nurse card instead, or create this persona under another Persona Class (e.g. Veterinarian).`,
        },
        { status: 409 }
      );
    }
  }

  const row = {
    species_key: normalizedSpeciesKey,
    display_name,
    behavior_prompt: behavior_prompt ?? "",
    skills: skills ?? [],
    lab_reference_ranges: lab_reference_ranges ?? {},
    vital_reference_ranges: vital_reference_ranges ?? {},
    common_pathologies: common_pathologies ?? [],
    sex: sex ?? null,
    voice_id: voice_id ?? null,
    image_url: image_url ?? null,
    metadata: metadata ?? {},
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("nurse_specializations")
    .upsert(row, { onConflict: "species_key" })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  try {
    const refreshedCases = await refreshSpecializedNurseCases(supabase, normalizedSpeciesKey);
    return NextResponse.json({ specialization: data, refreshedCases });
  } catch (syncError) {
    console.error("Saved nurse specialization but failed to refresh case personas", syncError);
    return NextResponse.json({
      specialization: data,
      warning: "Specialization saved, but existing case nurses could not be refreshed. Please ask an administrator to check the case profiles.",
    });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: "Admin client not available" }, { status: 500 });
  }

  const { species_key } = await request.json();
  if (!species_key) {
    return NextResponse.json({ error: "species_key is required" }, { status: 400 });
  }

  const { error } = await supabase
    .from("nurse_specializations")
    .delete()
    .eq("species_key", species_key);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
