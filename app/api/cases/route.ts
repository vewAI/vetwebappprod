import { NextResponse } from "next/server";
import OpenAi from "openai";
import crypto from "crypto";
import {
  ensureCasePersonas,
  type CustomCasePersonaInput,
} from "@/features/personas/services/casePersonaPersistence";
import {
  applySpecializedNurse,
  validateSpeciesNurseForCase,
} from "@/features/personas/services/nurseSpecializationService";
import { scheduleCasePersonaPortraitGeneration } from "@/features/personas/services/personaImageService";
import { scheduleCaseImageGeneration } from "@/features/cases/services/caseImageService";
import { normalizeCaseMedia, type CaseMediaItem } from "@/features/cases/models/caseMedia";
import {
  applyCaseDefaults,
  enrichCaseWithModel,
  mergeAugmentedFields,
  scrubConflictingSpeciesStrings,
} from "@/features/cases/services/caseCompletion";
import { requireUser } from "@/app/api/_lib/auth";
import { moveCaseAuthorFields, prepareCaseSettings, withCaseLastEditedAt } from "@/features/cases/utils/caseAuthorship";
import {
  hydrateCasePersonaInstructionFields,
  moveCasePersonaInstructionFields,
} from "@/features/cases/utils/casePersonaFields";
import { normalizeExtractedStages } from "@/features/stages/services/stageExtractor";
import {
  normalizeStructuredFindings,
  parseDiagnosticFindingsText,
  readStructuredFindings,
  serializeStructuredFindingsToText,
  withStructuredFindings,
} from "@/features/cases/models/structuredFindings";
import {
  CASE_KNOWLEDGE_BASE_SETTINGS_KEY,
  hasCaseKnowledgeBaseContent,
  normalizeCaseKnowledgeBase,
  readCaseKnowledgeBase,
  withCaseKnowledgeBase,
} from "@/features/cases/models/caseKnowledgeBase";
import { validatePersonaVoices, type PersonaVoiceEntry } from "@/features/personas/utils/personaVoiceValidation";

let openaiInstance: OpenAi | null = null;
function getOpenAI() {
  if (!openaiInstance) {
    openaiInstance = new OpenAi({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openaiInstance;
}

function normalizeIncomingMedia(raw: unknown): CaseMediaItem[] {
  const normalized = normalizeCaseMedia(raw);
  return normalized.map((item) => {
    const hasId = typeof item.id === "string" && item.id.trim().length > 0;
    const generatedId =
      typeof (crypto as unknown as { randomUUID?: () => string }).randomUUID === "function"
        ? (crypto as unknown as { randomUUID: () => string }).randomUUID()
        : `${Date.now()}-${Math.random()}`;
    return {
      metadata: item.metadata ?? null,
      ...item,
      id: hasId ? item.id.trim() : generatedId,
    } satisfies CaseMediaItem;
  });
}

/**
 * Moves per-test diagnostic chunks into `settings.structured_findings` and keeps
 * `diagnostic_findings` as a readable concatenation for legacy readers.
 */
function moveStructuredFindingsFields(body: Record<string, unknown>): Record<string, unknown> {
  const next = { ...body };
  const hasIncoming = Object.prototype.hasOwnProperty.call(next, "_structuredFindings");
  const raw = hasIncoming ? next["_structuredFindings"] : next["structured_findings"];
  delete next["_structuredFindings"];
  const hasExplicitKey = Object.prototype.hasOwnProperty.call(next, "structured_findings");
  delete next["structured_findings"];

  if (!hasIncoming && !hasExplicitKey) {
    // Automatic Phase-1 generation for uploads / auto-fill / LLM intake: when the
    // case already has structured blocks keep them; otherwise split a newly
    // authored diagnostic_findings text into per-test chunks (only when at least
    // two headings exist, so plain free text stays untouched).
    const existingBlocks = readStructuredFindings(next["settings"]);
    if (existingBlocks.length > 0) return next;
    const diagText = typeof next["diagnostic_findings"] === "string" ? next["diagnostic_findings"] : "";
    if (!diagText.trim()) return next;
    const derived = parseDiagnosticFindingsText(diagText);
    if (derived.length < 2) return next;
    next["settings"] = withStructuredFindings(next["settings"], derived);
    return next;
  }

  const blocks = normalizeStructuredFindings(raw);
  next["settings"] = withStructuredFindings(next["settings"], blocks);
  next["diagnostic_findings"] = serializeStructuredFindingsToText(blocks);
  return next;
}

function moveCaseKnowledgeBaseFields(body: Record<string, unknown>): Record<string, unknown> {
  const next = { ...body };
  const hasUnderscore = Object.prototype.hasOwnProperty.call(next, "_knowledgeBase");
  const hasSnake = Object.prototype.hasOwnProperty.call(next, "knowledge_base");
  const raw = hasUnderscore ? next["_knowledgeBase"] : next["knowledge_base"];
  delete next["_knowledgeBase"];
  delete next["knowledge_base"];
  if (!hasUnderscore && !hasSnake) return next;
  next["settings"] = withCaseKnowledgeBase(next["settings"], normalizeCaseKnowledgeBase(raw));
  return next;
}

// The optional column is absent on older deployments. The editor replaces its
// entire form with the save response, so writes must expose the same breed as GET.
function withSavedBreed(row: Record<string, unknown>) {
  if (typeof row.patient_breed === "string" && row.patient_breed.trim()) return row;
  const settings = row.settings;
  if (!settings || typeof settings !== "object" || !("patient_breed" in settings)) return row;
  const breed = settings.patient_breed;
  return { ...row, patient_breed: typeof breed === "string" ? breed.trim() || null : null };
}

function normalizeCaseBody(body: Record<string, unknown>): Record<string, unknown> {
  const next = moveCaseKnowledgeBaseFields(
    moveStructuredFindingsFields(
      moveCasePersonaInstructionFields(moveCaseAuthorFields(body)),
    ),
  );

  // Remove temporary UI-only fields that aren't database columns
  delete next["_ownerPersonaConfig"];
  delete next["_nursePersonaConfig"];
  delete next["owner_persona_config"];
  delete next["nurse_persona_config"];
  delete next["_selectedPersonaRoles"];
  delete next["selected_persona_roles"];
  delete next["_customPersonas"];
  delete next["custom_personas"];
  delete next["_extractedStages"];
  delete next["extracted_stages"];
  delete next["structured_findings"];

  // patient_breed: normalize and mirror to settings so it is always preserved
  if (next["patient_breed"] !== undefined) {
    const breedStr = String(next["patient_breed"] ?? "").trim();
    next["patient_breed"] = breedStr || null;
    const currentSettings =
      typeof next["settings"] === "object" && next["settings"] !== null && !Array.isArray(next["settings"])
        ? { ...(next["settings"] as Record<string, unknown>) }
        : {};
    currentSettings.patient_breed = breedStr || null;
    next["settings"] = currentSettings;
  }

  // estimated_time
  if (next["estimated_time"] !== undefined && next["estimated_time"] !== "") {
    const n = Number(next["estimated_time"]);
    next["estimated_time"] = isNaN(n) ? null : n;
  } else {
    next["estimated_time"] = null;
  }

  // details
  if (next["details"] !== undefined && next["details"] !== "") {
    try {
      if (typeof next["details"] === "string") {
        next["details"] = JSON.parse(next["details"] as string);
      }
    } catch {
      // keep as string
    }
  } else {
    next["details"] = null;
  }

  // media
  if (Object.prototype.hasOwnProperty.call(next, "media")) {
    const rawMedia = next["media"];
    let parsedMedia: unknown = rawMedia;
    if (typeof rawMedia === "string") {
      try {
        parsedMedia = JSON.parse(rawMedia);
      } catch {
        parsedMedia = [];
      }
    }
    next["media"] = normalizeIncomingMedia(parsedMedia);
  } else {
    next["media"] = [];
  }

  // tags
  if (next["tags"] !== undefined) {
    if (typeof next["tags"] === "string") {
      next["tags"] = next["tags"]
        .split(",")
        .map((t: string) => t.trim())
        .filter((t: string) => t.length > 0);
    } else if (!Array.isArray(next["tags"])) {
      next["tags"] = [];
    }
  }

  // is_published
  if (next["is_published"] !== undefined) {
    if (typeof next["is_published"] === "string") {
      next["is_published"] = next["is_published"] === "true";
    } else {
      next["is_published"] = Boolean(next["is_published"]);
    }
  }

  // version
  if (next["version"] !== undefined && next["version"] !== "") {
    const v = Number(next["version"]);
    next["version"] = isNaN(v) ? 1 : Math.floor(v);
  } else {
    next["version"] = 1;
  }

  return next;
}

export async function GET(req: Request) {
  const auth = await requireUser(req, { requireAdmin: true });
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase } = auth;
  const url = new URL(req.url);
  const caseId = url.searchParams.get("id")?.trim() ?? "";
  const includeArchived = url.searchParams.get("includeArchived") === "true";

  if (caseId) {
    const { data, error } = await supabase.from("cases").select("*").eq("id", caseId).limit(1);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
    if (!row) {
      return NextResponse.json({ error: "Case not found" }, { status: 404 });
    }
    if (row && typeof row === "object") {
      const r = hydrateCasePersonaInstructionFields(row as Record<string, unknown>);
      return NextResponse.json([withSavedBreed(r)]);
    }
    return NextResponse.json([row]);
  }

  const { data, error } = await supabase.from("cases").select("*").order("created_at", { ascending: false }).limit(200);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = (Array.isArray(data) ? data : []).map((row) => {
    if (row && typeof row === "object") {
      const r = hydrateCasePersonaInstructionFields(row as Record<string, unknown>);
      return withSavedBreed(r);
    }
    return row;
  });
  if (includeArchived) {
    return NextResponse.json(rows);
  }

  const activeRows = rows.filter((row) => {
    const settings = row && typeof row === "object" ? (row as Record<string, unknown>).settings : null;
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      return true;
    }
    return (settings as Record<string, unknown>).archived !== true;
  });

  return NextResponse.json(activeRows);
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  if (auth.role !== "admin" && auth.role !== "professor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const supabase = auth.adminSupabase ?? auth.supabase;
  try {
    // Read raw text first and provide a clearer error for empty or malformed bodies.
    const raw = await req.text();
    if (!raw || raw.trim() === "") {
      return NextResponse.json({ error: "Empty request body" }, { status: 400 });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // If JSON.parse fails, try the structured parser as a fallback.
      try {
        parsed = await req.json();
      } catch {
        // Last resort: store raw text under details so we don't lose data.
        parsed = { details: raw };
      }
    }

    // Work with a typed record so we can safely read/write keys without `any`.
    let body: Record<string, unknown> = {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    } else {
      body = { details: String(parsed ?? "") };
    }

    // Extract optional selected persona roles and custom personas before normalizeCaseBody strips UI-only keys
    const rawSelectedRoles = body["_selectedPersonaRoles"] ?? body["selected_persona_roles"];
    const selectedRoles: string[] | undefined = Array.isArray(rawSelectedRoles)
      ? rawSelectedRoles.map((r) => String(r).trim()).filter(Boolean)
      : undefined;
    const rawCustomPersonas = body["_customPersonas"] ?? body["custom_personas"];
    const customPersonas: CustomCasePersonaInput[] = Array.isArray(rawCustomPersonas)
      ? (rawCustomPersonas.filter((p) => p && typeof p === "object") as CustomCasePersonaInput[])
      : [];
    const rawExtractedStages = body["_extractedStages"] ?? body["extracted_stages"];
    const incomingExtractedStages = Array.isArray(rawExtractedStages) ? rawExtractedStages : [];
    const explicitKnowledgeBaseSubmitted =
      Object.prototype.hasOwnProperty.call(body, "_knowledgeBase") ||
      Object.prototype.hasOwnProperty.call(body, "knowledge_base");
    const explicitStructuredFindingsSubmitted =
      Object.prototype.hasOwnProperty.call(body, "_structuredFindings") ||
      Object.prototype.hasOwnProperty.call(body, "structured_findings");

    // Validate persona voices if supplied in payload: all selected personas must have distinct voices
    const rawOwner = (body["_ownerPersonaConfig"] ?? body["owner_persona_config"]) as Record<string, unknown> | undefined;
    const rawNurse = (body["_nursePersonaConfig"] ?? body["nurse_persona_config"]) as Record<string, unknown> | undefined;
    if (rawOwner || rawNurse || customPersonas.length > 0) {
      const personasToValidate: PersonaVoiceEntry[] = [];
      if (rawOwner && typeof rawOwner === "object" && (!selectedRoles || selectedRoles.includes("owner"))) {
        personasToValidate.push({
          role: "Owner",
          displayName: typeof rawOwner.displayName === "string" ? rawOwner.displayName : undefined,
          voiceId: typeof (rawOwner.voiceId ?? rawOwner.voice_id) === "string" ? String(rawOwner.voiceId ?? rawOwner.voice_id) : undefined,
        });
      }
      if (rawNurse && typeof rawNurse === "object" && (!selectedRoles || selectedRoles.includes("veterinary-nurse"))) {
        personasToValidate.push({
          role: "Veterinary Nurse",
          displayName: typeof rawNurse.displayName === "string" ? rawNurse.displayName : undefined,
          voiceId: typeof (rawNurse.voiceId ?? rawNurse.voice_id) === "string" ? String(rawNurse.voiceId ?? rawNurse.voice_id) : undefined,
        });
      }
      for (const cp of customPersonas) {
        if (selectedRoles && !selectedRoles.includes(cp.roleKey)) continue;
        personasToValidate.push({
          role: cp.personaClass || cp.roleKey,
          displayName: cp.displayName,
          voiceId: cp.voiceId ?? undefined,
        });
      }
      if (personasToValidate.length > 1) {
        const validation = validatePersonaVoices(personasToValidate);
        if (!validation.valid) {
          return NextResponse.json({ error: validation.error }, { status: 400 });
        }
      }
    }

    // Normalize fields (estimated_time, details, media, tags, etc.)
    body = normalizeCaseBody(body);

    // Mirror selected_persona_roles into settings so downstream APIs know which roles participate
    if (selectedRoles && selectedRoles.length > 0) {
      const currentSettings =
        typeof body["settings"] === "object" && body["settings"] !== null && !Array.isArray(body["settings"])
          ? { ...(body["settings"] as Record<string, unknown>) }
          : {};
      currentSettings.selected_persona_roles = selectedRoles;
      body["settings"] = currentSettings;
    }

    // Enforce species-specialized nurse invariant: a nurse without a matching species specialization
    // and reference ranges must never be assigned to a case.
    const postIncludesNurse = !selectedRoles || selectedRoles.includes("veterinary-nurse");
    if (postIncludesNurse) {
      const nurseCheck = await validateSpeciesNurseForCase(supabase, body);
      if (!nurseCheck.valid) {
        return NextResponse.json({ error: nurseCheck.error }, { status: 400 });
      }
    }

    // Validate required fields (customize as needed)
    // If no id provided, generate one from title or uuid so the UI doesn't have to supply it.
    if (!body["title"] || String(body["title"]).trim() === "") {
      return NextResponse.json({ error: "title is required" }, { status: 400 });
    }
    if (!body["id"] || String(body["id"]).trim() === "") {
      // generate a safe id: slug of title + random suffix
      const slug = String(body["title"] ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      const suffix = crypto?.randomUUID ? crypto.randomUUID().split("-")[0] : String(Date.now());
      body["id"] = `${slug}-${suffix}`;
    }

    // Save a checkpoint of the raw incoming payload before any augmentation.
    try {
      await supabase.from("case_checkpoints").insert([
        {
          case_id: body["id"] ?? null,
          payload: body,
          created_at: new Date().toISOString(),
        },
      ]);
    } catch (ckErr) {
      // Non-fatal: log and continue. Checkpoint table may not exist in some envs.
      console.warn("Could not write case checkpoint:", ckErr);
    }

    const baseSpecies = typeof body["species"] === "string" ? body["species"] : null;
    scrubConflictingSpeciesStrings(body, baseSpecies);
    applyCaseDefaults(body, { selectedRoles });
    const submittedSettings = body["settings"];

    // Attempt to enrich and expand case fields by asking the LLM to complete
    // any missing or terse fields. The model is asked to return a JSON object
    // with the same keys. This is best-effort — failures here will not block
    // insertion.
    try {
      const parsedFromModel = await enrichCaseWithModel(body, getOpenAI());
      body = mergeAugmentedFields(body, parsedFromModel, {
        species: baseSpecies,
      });
      body = moveCasePersonaInstructionFields(moveCaseAuthorFields(body));
      if (submittedSettings) body["settings"] = submittedSettings;
      else delete body["settings"];
    } catch (llmErr) {
      console.warn("LLM enrichment failed for new case:", llmErr);
    }

    const { data: existingCase, error: existingCaseError } = await supabase
      .from("cases")
      .select("created_at, settings")
      .eq("id", String(body["id"]))
      .maybeSingle();
    if (existingCaseError) {
      return NextResponse.json({ error: existingCaseError.message }, { status: 500 });
    }
    const preparedSettings = prepareCaseSettings(body["settings"], existingCase?.settings, auth.user.id, !existingCase);
    body["settings"] = existingCase ? withCaseLastEditedAt(preparedSettings) : preparedSettings;
    if (existingCase?.created_at) body["created_at"] = existingCase.created_at;
    else delete body["created_at"];
    delete body["updated_at"];

    // Upsert into Supabase: insert if new, update if exists (based on id conflict)
    // This prevents duplicate key errors when saving a case that already exists
    let { data, error } = await supabase.from("cases").upsert([body], { onConflict: "id" }).select();
    if (error && (error.message?.includes("patient_breed") || (error as any).details?.includes("patient_breed"))) {
      console.warn("Retrying upsert without patient_breed root column (safely stored in settings)...");
      const fallbackBody = { ...body };
      delete fallbackBody.patient_breed;
      const retryResult = await supabase.from("cases").upsert([fallbackBody], { onConflict: "id" }).select();
      data = retryResult.data;
      error = retryResult.error;
    }
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const insertedCase = Array.isArray(data) ? data[0] : data;

    if (insertedCase?.id) {
      await ensureCasePersonas(supabase, insertedCase.id, body, {
        selectedRoles,
        customPersonas,
      });

      // If stages were extracted from the uploaded document during intake, persist them to case_stages
      // when the case does not yet have saved stages.
      let seededExtractedStages = false;
      if (incomingExtractedStages.length > 0) {
        try {
          const { data: existingStages } = await supabase
            .from("case_stages")
            .select("id")
            .eq("case_id", insertedCase.id)
            .limit(1);

          if (!existingStages || existingStages.length === 0) {
            const personaNames: Partial<Record<"owner" | "veterinary-nurse" | "veterinarian" | "lab-technician", string>> = {};
            for (const cp of customPersonas) {
              if ((cp.roleKey === "veterinarian" || cp.roleKey === "lab-technician") && cp.displayName) {
                personaNames[cp.roleKey] = cp.displayName;
              }
            }
            const normalizedStages = normalizeExtractedStages(
              incomingExtractedStages,
              selectedRoles,
              personaNames,
            );
            if (normalizedStages.length > 0) {
              const stageRows = normalizedStages.map((s, idx) => ({
                case_id: insertedCase.id,
                sort_order: idx,
                title: s.title,
                description: s.description,
                persona_role_key: s.persona_role_key,
                role_label: s.role_label,
                role_info_key: s.role_info_key,
                feedback_prompt_key: s.feedback_prompt_key,
                stage_prompt: s.stage_prompt,
                transition_message: s.transition_message,
                is_active: s.is_active,
                min_user_turns: s.min_user_turns,
                min_assistant_turns: s.min_assistant_turns,
                settings: s.settings,
              }));
              const { error: insertStagesErr } = await supabase.from("case_stages").insert(stageRows);
              if (!insertStagesErr) {
                seededExtractedStages = true;
              }
            }
          }
        } catch (extractSeedErr) {
          console.warn("Could not save extracted stages for new case:", extractSeedErr);
        }
      }

      // If this case explicitly omits Owner (e.g. a Veterinarian-only or Tutor + Nurse case)
      // and no stages were extracted from the document, seed a starter stage so Live and Stage Manager
      // open directly with the Veterinarian/primary persona instead of hardcoded Owner stages.
      if (
        !seededExtractedStages &&
        selectedRoles &&
        selectedRoles.length > 0 &&
        !selectedRoles.includes("owner") &&
        (selectedRoles.includes("veterinarian") || !selectedRoles.includes("veterinary-nurse"))
      ) {
        try {
          const { data: existingStages } = await supabase
            .from("case_stages")
            .select("id")
            .eq("case_id", insertedCase.id)
            .limit(1);

          if (!existingStages || existingStages.length === 0) {
            const primaryRole = selectedRoles.includes("veterinarian")
              ? "veterinarian"
              : selectedRoles[0];
            const primaryCustom = customPersonas.find((cp) => cp.roleKey === primaryRole);
            const roleLabel =
              primaryCustom?.displayName ||
              (primaryRole === "veterinarian" ? "Veterinarian" : "Laboratory Technician");

            await supabase.from("case_stages").insert([
              {
                case_id: insertedCase.id,
                sort_order: 0,
                title: "Clinical Consultation",
                description: `Conduct the clinical discussion with ${roleLabel}.`,
                persona_role_key: primaryRole,
                role_label: roleLabel,
                role_info_key: null,
                feedback_prompt_key: null,
                stage_prompt: null,
                is_active: true,
                min_user_turns: 0,
                min_assistant_turns: 0,
                settings: { stage_type: "custom" },
              },
            ]);
          }
        } catch (stageSeedErr) {
          console.warn("Could not seed starter stage for custom-persona case:", stageSeedErr);
        }
      }

      scheduleCasePersonaPortraitGeneration(supabase, getOpenAI(), insertedCase.id);
      scheduleCaseImageGeneration(supabase, getOpenAI(), insertedCase as Record<string, unknown>, { force: !insertedCase?.image_url });
    }
    const saved = Array.isArray(data) ? data.map(withSavedBreed) : data && withSavedBreed(data);
    return NextResponse.json({ success: true, data: saved });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}

// Allow updating an existing case via PUT
export async function PUT(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  if (auth.role !== "admin" && auth.role !== "professor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { supabase } = auth;
  try {
    let body = await req.json();
    console.log(`[cases PUT] Updating case id="${body?.id}"`);

    if (!body || !body.id) {
      return NextResponse.json({ error: "id is required for update" }, { status: 400 });
    }

    const bodyKeys = Object.keys(body).filter((key) => key !== "id");
    if (bodyKeys.length === 1 && bodyKeys[0] === "is_published") {
      const isPublished =
        typeof body["is_published"] === "string" ? body["is_published"] === "true" : Boolean(body["is_published"]);
      const { data, error } = await supabase
        .from("cases")
        .update({ is_published: isPublished })
        .eq("id", body.id)
        .select();
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const updatedCase = Array.isArray(data) ? data[0] : data;
      if (!updatedCase) {
        return NextResponse.json({ error: `Case with id "${body.id}" not found` }, { status: 404 });
      }
      return NextResponse.json({ success: true, data: withSavedBreed(updatedCase) });
    }

    // Extract optional selected persona roles and custom personas before normalizeCaseBody strips UI-only keys
    const rawSelectedRoles = body["_selectedPersonaRoles"] ?? body["selected_persona_roles"];
    const selectedRoles: string[] | undefined = Array.isArray(rawSelectedRoles)
      ? rawSelectedRoles.map((r) => String(r).trim()).filter(Boolean)
      : undefined;
    const rawCustomPersonas = body["_customPersonas"] ?? body["custom_personas"];
    const customPersonas: CustomCasePersonaInput[] = Array.isArray(rawCustomPersonas)
      ? (rawCustomPersonas.filter((p) => p && typeof p === "object") as CustomCasePersonaInput[])
      : [];
    const rawExtractedStages = body["_extractedStages"] ?? body["extracted_stages"];
    const incomingExtractedStages = Array.isArray(rawExtractedStages) ? rawExtractedStages : [];
    const explicitKnowledgeBaseSubmitted =
      Object.prototype.hasOwnProperty.call(body, "_knowledgeBase") ||
      Object.prototype.hasOwnProperty.call(body, "knowledge_base");
    const explicitStructuredFindingsSubmitted =
      Object.prototype.hasOwnProperty.call(body, "_structuredFindings") ||
      Object.prototype.hasOwnProperty.call(body, "structured_findings");

    // Validate persona voices if supplied in payload: all selected personas must not share a voice
    const rawOwner = (body["_ownerPersonaConfig"] ?? body["owner_persona_config"]) as Record<string, unknown> | undefined;
    const rawNurse = (body["_nursePersonaConfig"] ?? body["nurse_persona_config"]) as Record<string, unknown> | undefined;
    if (rawOwner || rawNurse || customPersonas.length > 0) {
      const personasToValidate: PersonaVoiceEntry[] = [];
      if (rawOwner && typeof rawOwner === "object" && (!selectedRoles || selectedRoles.includes("owner"))) {
        personasToValidate.push({
          role: "Owner",
          displayName: typeof rawOwner.displayName === "string" ? rawOwner.displayName : undefined,
          voiceId: typeof (rawOwner.voiceId ?? rawOwner.voice_id) === "string" ? String(rawOwner.voiceId ?? rawOwner.voice_id) : undefined,
        });
      }
      if (rawNurse && typeof rawNurse === "object" && (!selectedRoles || selectedRoles.includes("veterinary-nurse"))) {
        personasToValidate.push({
          role: "Veterinary Nurse",
          displayName: typeof rawNurse.displayName === "string" ? rawNurse.displayName : undefined,
          voiceId: typeof (rawNurse.voiceId ?? rawNurse.voice_id) === "string" ? String(rawNurse.voiceId ?? rawNurse.voice_id) : undefined,
        });
      }
      for (const cp of customPersonas) {
        if (selectedRoles && !selectedRoles.includes(cp.roleKey)) continue;
        personasToValidate.push({
          role: cp.personaClass || cp.roleKey,
          displayName: cp.displayName,
          voiceId: cp.voiceId ?? undefined,
        });
      }
      if (personasToValidate.length > 1) {
        const validation = validatePersonaVoices(personasToValidate);
        if (!validation.valid) {
          return NextResponse.json({ error: validation.error }, { status: 400 });
        }
      }
    }

    body = normalizeCaseBody(body);
    delete body.created_at;
    delete body.updated_at;

    // Enforce species-specialized nurse invariant when updating a case with Veterinary Nurse selected
    const putIncludesNurse = Boolean(selectedRoles && selectedRoles.includes("veterinary-nurse"));
    if (putIncludesNurse) {
      const nurseCheck = await validateSpeciesNurseForCase(auth.adminSupabase ?? supabase, body);
      if (!nurseCheck.valid) {
        return NextResponse.json({ error: nurseCheck.error }, { status: 400 });
      }
    }

    // Mirror selected_persona_roles into settings when updated during edit
    if (selectedRoles && selectedRoles.length > 0) {
      const currentSettings =
        typeof body["settings"] === "object" && body["settings"] !== null && !Array.isArray(body["settings"])
          ? { ...(body["settings"] as Record<string, unknown>) }
          : {};
      currentSettings.selected_persona_roles = selectedRoles;
      body["settings"] = currentSettings;
    }

    const { data: existingCase, error: existingCaseError } = await supabase
      .from("cases")
      .select("settings")
      .eq("id", String(body.id))
      .maybeSingle();
    if (existingCaseError) {
      return NextResponse.json({ error: existingCaseError.message }, { status: 500 });
    }
    const submittedSettingsSnapshot = Object.prototype.hasOwnProperty.call(body, "settings")
      ? body.settings
      : {};
    const mergedSettings = withCaseLastEditedAt(
      prepareCaseSettings(submittedSettingsSnapshot, existingCase?.settings, auth.user.id, false),
    );
    if (
      explicitKnowledgeBaseSubmitted &&
      !hasCaseKnowledgeBaseContent(readCaseKnowledgeBase(submittedSettingsSnapshot))
    ) {
      delete mergedSettings[CASE_KNOWLEDGE_BASE_SETTINGS_KEY];
    }
    if (
      explicitStructuredFindingsSubmitted &&
      readStructuredFindings(submittedSettingsSnapshot).length === 0
    ) {
      delete mergedSettings["structured_findings"];
    }
    body.settings = mergedSettings;

    // Try to update the row
    console.log(`[cases PUT] Calling supabase.update for case id="${body.id}"`);
    let { data, error } = await supabase.from("cases").update(body).eq("id", body.id).select();

    if (error && (error.message?.includes("patient_breed") || (error as any).details?.includes("patient_breed"))) {
      console.warn("Retrying update without patient_breed root column (safely stored in settings)...");
      const fallbackBody = { ...body };
      delete fallbackBody.patient_breed;
      const retryResult = await supabase.from("cases").update(fallbackBody).eq("id", body.id).select();
      data = retryResult.data;
      error = retryResult.error;
    }

    if (error) {
      console.error(
        `[cases PUT] Supabase update FAILED:`,
        JSON.stringify({
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        }),
      );
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Handle both single and multiple row responses
    const updatedCase = Array.isArray(data) ? data[0] : data;

    if (!updatedCase) {
      console.error(`[cases PUT] No rows updated for case id="${body.id}"`);
      return NextResponse.json({ error: `Case with id "${body.id}" not found` }, { status: 404 });
    }

    console.log(`[cases PUT] Supabase update SUCCESS for case id="${updatedCase?.id}"`);

    if (updatedCase?.id) {
      const personaDb = auth.adminSupabase ?? supabase;

      // Sync selected personas when edited from Review and Edit Cases
      if (selectedRoles && selectedRoles.length > 0) {
        try {
          // Remove any case_personas rows (standard OR previously added custom personas)
          // whose role_key is no longer in selectedRoles.
          const selectedSet = new Set(selectedRoles);
          const { data: existingPersonaRows } = await personaDb
            .from("case_personas")
            .select("role_key")
            .eq("case_id", updatedCase.id);
          const removedRoles = (existingPersonaRows ?? [])
            .map((row) => (typeof row?.role_key === "string" ? row.role_key : ""))
            .filter((rk) => rk.length > 0 && !selectedSet.has(rk));
          if (removedRoles.length > 0) {
            await personaDb
              .from("case_personas")
              .delete()
              .eq("case_id", updatedCase.id)
              .in("role_key", removedRoles);
          }

          await ensureCasePersonas(personaDb, updatedCase.id, body, {
            selectedRoles,
            customPersonas,
          });

          // If this case now omits Owner (e.g. converted to Tutor-only or Tutor + Nurse) and has no stages yet,
          // seed a starter stage assigned to the Veterinarian / primary selected persona.
          if (
            !selectedRoles.includes("owner") &&
            (selectedRoles.includes("veterinarian") || !selectedRoles.includes("veterinary-nurse"))
          ) {
            const { data: existingStages } = await personaDb
              .from("case_stages")
              .select("id")
              .eq("case_id", updatedCase.id)
              .limit(1);

            if (!existingStages || existingStages.length === 0) {
              const primaryRole = selectedRoles.includes("veterinarian")
                ? "veterinarian"
                : selectedRoles[0];
              const primaryCustom = customPersonas.find((cp) => cp.roleKey === primaryRole);
              const roleLabel =
                primaryCustom?.displayName ||
                (primaryRole === "veterinarian" ? "Veterinarian" : "Laboratory Technician");

              await personaDb.from("case_stages").insert([
                {
                  case_id: updatedCase.id,
                  sort_order: 0,
                  title: "Clinical Consultation",
                  description: `Conduct the clinical discussion with ${roleLabel}.`,
                  persona_role_key: primaryRole,
                  role_label: roleLabel,
                  role_info_key: null,
                  feedback_prompt_key: null,
                  stage_prompt: null,
                  is_active: true,
                  min_user_turns: 0,
                  min_assistant_turns: 0,
                  settings: { stage_type: "custom" },
                },
              ]);
            }
          }
        } catch (personaSyncErr) {
          console.warn("[cases PUT] Failed to sync selected personas", personaSyncErr);
        }
      } else {
        // Legacy update without explicit selectedRoles: re-apply species-specialized nurse when species changes
        const newSpecies = String(body["species"] ?? "").trim();
        if (newSpecies) {
          try {
            await applySpecializedNurse(personaDb, updatedCase.id, newSpecies);
          } catch (e) {
            console.warn("[cases PUT] Failed to re-apply specialized nurse", e);
          }
        }
      }

      try {
        scheduleCasePersonaPortraitGeneration(personaDb, getOpenAI(), updatedCase.id);
        scheduleCaseImageGeneration(personaDb, getOpenAI(), updatedCase as Record<string, unknown>, { force: !updatedCase?.image_url });
      } catch (scheduleErr) {
        console.error(`[cases PUT] Image scheduling FAILED:`, scheduleErr);
        // Don't fail the whole request for scheduling issues
      }
    }

    return NextResponse.json({ success: true, data: withSavedBreed(updatedCase) });
  } catch (err: unknown) {
    console.error(`[cases PUT] Unhandled exception:`, err);
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}

// Delete a case by id (query param ?id=...). Also handles the soft
// archive/restore modes used by the case viewer:
//   ?mode=archive  -> mark archived + unpublished (admins and professors)
//   ?mode=restore  -> clear archive markers (admins and professors)
//   (no mode)      -> HARD delete — admins only.
export async function DELETE(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  if (auth.role !== "admin" && auth.role !== "professor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const db = auth.adminSupabase ?? auth.supabase;
  const isAdmin = auth.role === "admin";
  const { user } = auth;
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    const mode = url.searchParams.get("mode");
    if (!id) {
      return NextResponse.json({ error: "id query param is required" }, { status: 400 });
    }

    // Restore mode: remove archive markers and keep the case available in admin lists.
    if (mode === "restore") {
      const { data: row, error: fetchError } = await db.from("cases").select("settings").eq("id", id).maybeSingle();

      if (fetchError) {
        return NextResponse.json({ error: fetchError.message }, { status: 500 });
      }

      if (!row) {
        return NextResponse.json({ error: "Case not found" }, { status: 404 });
      }

      const baseSettings =
        row && typeof row === "object" && row.settings && typeof row.settings === "object" && !Array.isArray(row.settings)
          ? ({ ...(row.settings as Record<string, unknown>) } as Record<string, unknown>)
          : {};

      delete baseSettings.archived;
      delete baseSettings.archivedAt;
      delete baseSettings.archivedBy;

      const { error: restoreError } = await db.from("cases").update({ settings: baseSettings }).eq("id", id);

      if (restoreError) {
        return NextResponse.json({ error: restoreError.message }, { status: 500 });
      }

      return NextResponse.json({ success: true, restored: true });
    }

    // Soft archive mode: keep row but mark it archived and unpublished.
    if (mode === "archive") {
      console.log(`[ARCHIVE] Beginning archive for case: ${id}`);
      const { data: row, error: fetchError } = await db.from("cases").select("settings").eq("id", id).maybeSingle();

      if (fetchError) {
        console.error(`[ARCHIVE] Fetch error:`, fetchError);
        return NextResponse.json({ error: fetchError.message }, { status: 500 });
      }

      if (!row) {
        console.error(`[ARCHIVE] Case not found: ${id}`);
        return NextResponse.json({ error: "Case not found" }, { status: 404 });
      }

      const baseSettings =
        row && typeof row === "object" && row.settings && typeof row.settings === "object" && !Array.isArray(row.settings)
          ? (row.settings as Record<string, unknown>)
          : {};

      const nextSettings: Record<string, unknown> = {
        ...baseSettings,
        archived: true,
        archivedAt: new Date().toISOString(),
        archivedBy: user.id,
      };

      console.log(`[ARCHIVE] Updated settings object:`, nextSettings);

      const { error: archiveError, data: updateResult } = await db
        .from("cases")
        .update({
          is_published: false,
          settings: nextSettings,
        })
        .eq("id", id)
        .select();

      console.log(`[ARCHIVE] Update result:`, { error: archiveError, data: updateResult });

      if (archiveError) {
        console.error(`[ARCHIVE] Archive error:`, archiveError);
        return NextResponse.json({ error: archiveError.message }, { status: 500 });
      }

      if (!updateResult || updateResult.length === 0) {
        console.error(`[ARCHIVE] No rows updated for case: ${id}`);
        return NextResponse.json({ error: "Failed to update case" }, { status: 500 });
      }

      console.log(`[ARCHIVE] Archive successful for case: ${id}`);
      return NextResponse.json({ success: true, archived: true });
    }

    // Hard delete: admins only, and only when no mode was requested.
    if (!isAdmin) {
      return NextResponse.json(
        { error: "mode query param is required (archive|restore)" },
        { status: 400 }
      );
    }

    const { error } = await db.from("cases").delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
