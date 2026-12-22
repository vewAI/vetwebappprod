import { NextRequest, NextResponse } from "next/server";
import {
  normalizeCaseMentalState,
  normalizeOwnerPersonality,
} from "@/features/personas/utils/ownerBehaviorProfile";

import { requireUser } from "@/app/api/_lib/auth";
import { normalizeSpeciesKey } from "@/features/cases/services/caseCompletion";
import { classifyChatPersonaLabel } from "@/features/chat/utils/persona-guardrails";

export async function GET(request: NextRequest) {
  const auth = await requireUser(request);
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase } = auth;
  const adminDb = auth.adminSupabase ?? supabase;
  const caseId = request.nextUrl.searchParams.get("caseId");
  if (!caseId) {
    return NextResponse.json(
      { error: "caseId query param is required" },
      { status: 400 }
    );
  }

  console.log(`[personas GET] Loading personas for caseId="${caseId}"`);
  
  try {
    const { data, error } = await adminDb
      .from("case_personas")
      .select(
        "id, case_id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at, sex"
      )
      .eq("case_id", caseId)
      .order("role_key", { ascending: true });

    if (error) {
      console.error(
        "[personas GET] FAILED to load personas",
        JSON.stringify({ caseId, message: error.message, code: error.code, details: error.details, hint: error.hint })
      );
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    console.log(`[personas GET] Loaded ${data?.length ?? 0} personas for caseId="${caseId}"`, 
      data?.map(p => ({ roleKey: p.role_key, displayName: p.display_name, sex: p.sex, hasMetadata: !!p.metadata })));

    let basePersonas = data ?? [];

    // Reassign missing, unspecialized, or wrong-species nurses (e.g. legacy Martin Lambert,
    // unspecialized pool names like Isabella Chen, or a canine nurse on an equine case).
    try {
      const { data: caseRow } = await adminDb
        .from("cases")
        .select("id, species, category, title, description, settings")
        .eq("id", caseId)
        .maybeSingle();

      const caseSettings =
        caseRow?.settings && typeof caseRow.settings === "object" && !Array.isArray(caseRow.settings)
          ? (caseRow.settings as Record<string, unknown>)
          : null;
      const configuredRoles = Array.isArray(caseSettings?.selected_persona_roles)
        ? (caseSettings.selected_persona_roles as string[])
        : null;
      const nurseExcludedByCase = Boolean(
        configuredRoles && configuredRoles.length > 0 && !configuredRoles.includes("veterinary-nurse")
      );

      // Resolve species sequentially across species, category, title, description so a generic
      // category like "Internal Medicine" never hides "Equine" / "horse" in the title.
      const expectedSpeciesKey =
        normalizeSpeciesKey(typeof caseRow?.species === "string" ? caseRow.species : null) ??
        normalizeSpeciesKey(typeof caseRow?.category === "string" ? caseRow.category : null) ??
        normalizeSpeciesKey(typeof caseRow?.title === "string" ? caseRow.title : null) ??
        normalizeSpeciesKey(typeof caseRow?.description === "string" ? caseRow.description : null);

      const nursePersona = basePersonas.find((p) => p.role_key === "veterinary-nurse");
      const currentSpec = (nursePersona?.metadata as Record<string, unknown> | null)
        ?.nurseSpecialization as Record<string, unknown> | undefined;
      const currentSpecKey =
        typeof currentSpec?.speciesKey === "string" ? currentSpec.speciesKey.trim().toLowerCase() : "";

      if (nurseExcludedByCase) {
        // Never leak a nurse row when the case explicitly excludes Veterinary Nurse
        basePersonas = basePersonas.filter((p) => p.role_key !== "veterinary-nurse");
      } else if (expectedSpeciesKey) {
        const { applySpecializedNurse, getNurseForSpecies } = await import(
          "@/features/personas/services/nurseSpecializationService"
        );
        const expectedNurse = await getNurseForSpecies(adminDb, expectedSpeciesKey);

        if (!expectedNurse) {
          // Never return an unspecialized or wrong-species nurse if no specialization exists
          basePersonas = basePersonas.filter((p) => p.role_key !== "veterinary-nurse");
        } else {
          const nameMismatchesCanonical = Boolean(
            expectedNurse.displayName &&
              nursePersona?.display_name &&
              nursePersona.display_name !== expectedNurse.displayName,
          );

          const needsSpecializedNurse =
            !nursePersona ||
            nursePersona.display_name === "Martin Lambert" ||
            !currentSpec ||
            currentSpecKey !== expectedSpeciesKey ||
            nameMismatchesCanonical;

          if (needsSpecializedNurse) {
            const applied = await applySpecializedNurse(adminDb, caseId, expectedSpeciesKey, { force: true });

            if (applied) {
              const { data: refetched } = await adminDb
                .from("case_personas")
                .select(
                  "id, case_id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at, sex"
                )
                .eq("case_id", caseId)
                .order("role_key", { ascending: true });

              if (refetched && refetched.length > 0) {
                basePersonas = refetched;
              }
            }

            // Guarantee the response NEVER serves a stale or wrong-species nurse even if the DB upsert failed
            const updatedNurse = basePersonas.find((p) => p.role_key === "veterinary-nurse");
            const updatedSpec = (updatedNurse?.metadata as Record<string, unknown> | null)
              ?.nurseSpecialization as Record<string, unknown> | undefined;
            const updatedSpecKey =
              typeof updatedSpec?.speciesKey === "string" ? updatedSpec.speciesKey.trim().toLowerCase() : "";
            const stillMismatched =
              !updatedNurse ||
              updatedSpecKey !== expectedSpeciesKey ||
              (expectedNurse.displayName && updatedNurse.display_name !== expectedNurse.displayName);

            if (stillMismatched) {
              const rawSex = typeof expectedNurse.sex === "string" ? expectedNurse.sex.trim().toLowerCase() : "";
              const normalizedSex =
                rawSex === "male" || rawSex === "female" || rawSex === "neutral" ? rawSex : null;
              const synthesizedNurse = {
                id: updatedNurse?.id ?? `specialized-nurse-${expectedNurse.speciesKey}`,
                case_id: caseId,
                role_key: "veterinary-nurse",
                display_name: expectedNurse.displayName,
                status: "ready",
                image_url: expectedNurse.imageUrl ?? null,
                prompt: updatedNurse?.prompt ?? null,
                behavior_prompt: expectedNurse.behaviorPrompt ?? "",
                metadata: {
                  sex: normalizedSex ?? undefined,
                  voiceId: expectedNurse.voiceId ?? undefined,
                  identity: {
                    sex: normalizedSex ?? undefined,
                    voiceId: expectedNurse.voiceId ?? undefined,
                  },
                  nurseSpecialization: {
                    id: expectedNurse.id,
                    speciesKey: expectedNurse.speciesKey,
                    displayName: expectedNurse.displayName,
                    imageUrl: expectedNurse.imageUrl,
                    sex: normalizedSex ?? expectedNurse.sex,
                    voiceId: expectedNurse.voiceId,
                    skills: expectedNurse.skills,
                    labReferenceRanges: expectedNurse.labReferenceRanges,
                    vitalReferenceRanges: expectedNurse.vitalReferenceRanges,
                    commonPathologies: expectedNurse.commonPathologies,
                    bundledTests: expectedNurse.bundledTests,
                  },
                },
                generated_by: "system",
                last_generated_at: updatedNurse?.last_generated_at ?? null,
                updated_at: new Date().toISOString(),
                sex: normalizedSex,
              };
              basePersonas = [
                ...basePersonas.filter((p) => p.role_key !== "veterinary-nurse"),
                synthesizedNurse,
              ];
            }
          } else if (
            nursePersona &&
            nursePersona.generated_by === "system" &&
            typeof expectedNurse.behaviorPrompt === "string" &&
            (nursePersona.behavior_prompt ?? "").trim() !== expectedNurse.behaviorPrompt.trim()
          ) {
            // Keep existing auto-assigned case nurses synced with updated Admin innate behavior_prompt
            basePersonas = basePersonas.map((p) =>
              p.id === nursePersona.id
                ? { ...p, behavior_prompt: expectedNurse.behaviorPrompt }
                : p,
            );
            void adminDb
              .from("case_personas")
              .update({ behavior_prompt: expectedNurse.behaviorPrompt })
              .eq("id", nursePersona.id)
              .eq("generated_by", "system")
              .then(({ error: syncErr }) => {
                if (syncErr) {
                  console.warn("[personas GET] Failed to persist synced nurse behavior_prompt", syncErr);
                }
              });
          }
        }
      } else {
        // Never allow any nurse when case species is unspecified
        basePersonas = basePersonas.filter((p) => p.role_key !== "veterinary-nurse");
      }
    } catch (autoAssignErr) {
      console.warn("[personas GET] Auto-assigning specialized nurse failed non-blocking", autoAssignErr);
    }

    // Include custom reusable personas from global_personas (e.g. Veterinarians like Aaron Smith)
    // so stages assigned to custom persona classes resolve cleanly without overwriting case-owned rows.
    let combinedPersonas = [...basePersonas];
    try {
      const { data: globalCustom } = await adminDb
        .from("global_personas")
        .select(
          "id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at"
        )
        .eq("generated_by", "manual");

      if (globalCustom && globalCustom.length > 0) {
        const existingKeys = new Set(basePersonas.map((p) => p.role_key));
        const hasCaseOwnedVet = basePersonas.some(
          (p) => typeof p.role_key === "string" && (p.role_key === "veterinarian" || p.role_key.startsWith("veterinarian-")),
        );
        for (const gp of globalCustom) {
          if (!gp.role_key || existingKeys.has(gp.role_key)) continue;
          const lowerRoleKey = String(gp.role_key).toLowerCase();
          const classifiedGlobalRole = classifyChatPersonaLabel(gp.role_key);
          if (
            lowerRoleKey === "owner" ||
            lowerRoleKey === "veterinary-nurse" ||
            lowerRoleKey.startsWith("veterinary-nurse-") ||
            lowerRoleKey.includes("nurse") ||
            lowerRoleKey.includes("assistant") ||
            classifiedGlobalRole === "owner" ||
            classifiedGlobalRole === "veterinary-nurse"
          ) {
            continue;
          }
          if (hasCaseOwnedVet && (gp.role_key === "veterinarian" || gp.role_key.startsWith("veterinarian-"))) {
            continue;
          }
          const gpMeta = (gp.metadata ?? {}) as Record<string, unknown>;
          const gpIdentity = (gpMeta.identity ?? {}) as Record<string, unknown>;
          const resolvedSex =
            typeof gpMeta.sex === "string"
              ? gpMeta.sex
              : typeof gpIdentity.sex === "string"
                ? gpIdentity.sex
                : null;
          combinedPersonas.push({
            ...gp,
            sex: resolvedSex,
            case_id: caseId,
          });
        }
      }
    } catch (globalErr) {
      console.warn("[personas GET] Non-blocking global custom persona merge failed", globalErr);
    }

    return NextResponse.json({ personas: combinedPersonas });
  } catch (error) {
    console.error("Unhandled personas API error", error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireUser(request, { requireAdmin: true });
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase } = auth;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch (error) {
    console.error("Failed to parse persona update payload", error);
    return NextResponse.json(
      { error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json(
      { error: "Persona update payload must be an object" },
      { status: 400 }
    );
  }

  const {
    id,
    caseId,
    case_id: caseidAlt,
    roleKey,
    role_key: roleKeyAlt,
    displayName,
    display_name: displayNameAlt,
    imageUrl,
    image_url: imageUrlAlt,
    behaviorPrompt,
    behavior_prompt: behaviorPromptAlt,
    metadata: rawMetadata,
    prompt,
    sex,
    voiceId,
    sourcePersonaId,
    ownerPersonality,
    caseMentalState,
  } = payload as Record<string, unknown>;

  // Normalize field names (support both camelCase and snake_case)
  const effectiveCaseId = (caseId ?? caseidAlt) as string | undefined;
  const effectiveRoleKey = (roleKey ?? roleKeyAlt) as string | undefined;
  const effectiveDisplayName = (displayName ?? displayNameAlt) as string | undefined;
  const effectiveImageUrl = (imageUrl ?? imageUrlAlt) as string | null | undefined;
  const effectiveBehaviorPrompt = (behaviorPrompt ?? behaviorPromptAlt) as string | null | undefined;

  if (!id && (!effectiveCaseId || !effectiveRoleKey)) {
    return NextResponse.json(
      { error: "Provide persona id or caseId and roleKey" },
      { status: 400 }
    );
  }

  // Preserve existing metadata keys when updating so structured fields (e.g. behaviour profiles)
  // are never accidentally wiped by partial updates.
  let existingMetadata: Record<string, unknown> = {};
  try {
    let existingQuery = supabase.from("case_personas").select("metadata");
    if (id && typeof id === "string") {
      existingQuery = existingQuery.eq("id", id);
    } else if (effectiveCaseId && effectiveRoleKey) {
      existingQuery = existingQuery.eq("case_id", effectiveCaseId).eq("role_key", effectiveRoleKey);
    }
    const { data: existingRow } = await existingQuery.maybeSingle();
    if (existingRow?.metadata && typeof existingRow.metadata === "object" && !Array.isArray(existingRow.metadata)) {
      existingMetadata = existingRow.metadata as Record<string, unknown>;
    }
  } catch (metaReadErr) {
    console.warn("[personas PUT] Could not read existing metadata before merge", metaReadErr);
  }

  const hasExplicitMetadata =
    rawMetadata !== undefined ||
    Boolean(sex) ||
    Boolean(voiceId) ||
    sourcePersonaId !== undefined ||
    ownerPersonality !== undefined ||
    caseMentalState !== undefined;

  let metadata: Record<string, unknown> | null | undefined = undefined;
  if (rawMetadata === null) {
    metadata = null;
  } else if (hasExplicitMetadata) {
    const incomingMeta =
      rawMetadata && typeof rawMetadata === "object" && !Array.isArray(rawMetadata)
        ? (rawMetadata as Record<string, unknown>)
        : {};
    metadata = {
      ...existingMetadata,
      ...incomingMeta,
    };
    if (sex || voiceId) {
      const identity =
        metadata.identity && typeof metadata.identity === "object" && !Array.isArray(metadata.identity)
          ? { ...(metadata.identity as Record<string, unknown>) }
          : {};
      if (sex) {
        identity.sex = sex;
        metadata.sex = sex;
      }
      if (voiceId) {
        identity.voiceId = voiceId;
        metadata.voiceId = voiceId;
      }
      metadata.identity = identity;
    }
    if (typeof sourcePersonaId === "string" && sourcePersonaId.trim()) {
      metadata.sourcePersonaId = sourcePersonaId.trim();
    } else if (sourcePersonaId === null) {
      delete metadata.sourcePersonaId;
    }
    if (ownerPersonality !== undefined) {
      const normalizedPersonality =
        ownerPersonality === null ? undefined : normalizeOwnerPersonality(ownerPersonality);
      if (normalizedPersonality) {
        metadata.ownerPersonality = normalizedPersonality;
      } else {
        delete metadata.ownerPersonality;
      }
    }
    if (caseMentalState !== undefined) {
      const normalizedState =
        caseMentalState === null ? undefined : normalizeCaseMentalState(caseMentalState);
      if (normalizedState) {
        metadata.caseMentalState = normalizedState;
      } else {
        delete metadata.caseMentalState;
      }
    }
  }

  // Enforce voice uniqueness rule across case personas
  if (voiceId && typeof voiceId === "string" && effectiveCaseId) {
    const normRequestedVoice = voiceId.trim().toLowerCase();
    const { data: siblings } = await supabase
      .from("case_personas")
      .select("id, role_key, display_name, metadata")
      .eq("case_id", effectiveCaseId);

    if (siblings && siblings.length > 0) {
      const conflict = siblings.find((sibling) => {
        if (id && sibling.id === id) return false;
        if (effectiveRoleKey && sibling.role_key === effectiveRoleKey) return false;
        const sMeta = sibling.metadata as Record<string, unknown> | null;
        const sVoice = (sMeta?.voiceId ?? (sMeta?.identity as Record<string, unknown>)?.voiceId) as string | undefined;
        return sVoice && sVoice.trim().toLowerCase() === normRequestedVoice;
      });

      if (conflict) {
        const otherName = conflict.display_name || conflict.role_key || "another persona";
        return NextResponse.json(
          {
            error: `Voice conflict: The persona "${otherName}" for this case already uses the voice "${voiceId}". Each persona must have a distinct voice.`,
          },
          { status: 400 },
        );
      }
    }
  }

  const updatePayload: Record<string, unknown> = {};

  if (typeof effectiveDisplayName === "string") {
    updatePayload.display_name = effectiveDisplayName;
  }
  if (typeof effectiveImageUrl === "string" || effectiveImageUrl === null) {
    updatePayload.image_url = effectiveImageUrl;
  }
  if (typeof effectiveBehaviorPrompt === "string" || effectiveBehaviorPrompt === null) {
    updatePayload.behavior_prompt = effectiveBehaviorPrompt;
  }
  if (typeof sex === "string" && ["male", "female", "neutral"].includes(sex)) {
    updatePayload.sex = sex;
  }
  if (
    metadata === null ||
    (typeof metadata === "object" && !Array.isArray(metadata))
  ) {
    updatePayload.metadata = metadata as Record<string, unknown> | null;
  }
  if (typeof prompt === "string" || prompt === null) {
    updatePayload.prompt = prompt;
  }

  // Mark manual edits so automated refresh jobs do not overwrite admin changes.
  updatePayload.generated_by = "manual";

  if (!Object.keys(updatePayload).length) {
    return NextResponse.json(
      { error: "No persona fields provided for update" },
      { status: 400 }
    );
  }

  console.log(`[personas PUT] Attempting update:`, JSON.stringify({
    id,
    caseId: effectiveCaseId,
    roleKey: effectiveRoleKey,
    updatePayload,
  }));

  try {
    // First, try to update existing persona
    let query = supabase.from("case_personas").update(updatePayload);

    if (id && typeof id === "string") {
      query = query.eq("id", id);
    } else {
      query = query.eq("case_id", effectiveCaseId).eq("role_key", effectiveRoleKey);
    }

    const { data, error } = await query
      .select(
        "id, case_id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at, sex"
      )
      .single();

    if (error) {
      console.log(`[personas PUT] Update returned error code="${error.code}", message="${error.message}"`);
      
      // If persona doesn't exist, create it (upsert)
      if (error.code === "PGRST116" && effectiveCaseId && effectiveRoleKey) {
        const insertPayload = {
          case_id: effectiveCaseId,
          role_key: effectiveRoleKey,
          ...updatePayload,
          status: updatePayload.image_url ? "ready" : "pending",
        };
        
        console.log(`[personas PUT] Persona not found, attempting upsert:`, JSON.stringify(insertPayload));
        
        const { data: insertedData, error: insertError } = await supabase
          .from("case_personas")
          .upsert(insertPayload, { onConflict: "case_id,role_key" })
          .select(
            "id, case_id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at, sex"
          )
          .single();

        if (insertError) {
          console.error(`[personas PUT] UPSERT FAILED:`, JSON.stringify({
            code: insertError.code,
            message: insertError.message,
            details: insertError.details,
            hint: insertError.hint,
          }));
          return NextResponse.json({ error: insertError.message }, { status: 500 });
        }

        console.log(`[personas PUT] Upsert SUCCESS:`, JSON.stringify({
          id: insertedData?.id,
          roleKey: insertedData?.role_key,
          displayName: insertedData?.display_name,
          sex: insertedData?.sex,
        }));
        return NextResponse.json({ persona: insertedData });
      }
      
      console.error(`[personas PUT] UPDATE FAILED:`, JSON.stringify({
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      }));
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!data) {
      console.log(`[personas PUT] Update returned no data (persona not found)`);
      return NextResponse.json(
        { error: "Persona not found" },
        { status: 404 }
      );
    }

    console.log(`[personas PUT] Update SUCCESS:`, JSON.stringify({
      id: data.id,
      roleKey: data.role_key,
      displayName: data.display_name,
      sex: data.sex,
      metadata: data.metadata,
    }));
    return NextResponse.json({ persona: data });
  } catch (error) {
    console.error("Unhandled persona update error", error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
