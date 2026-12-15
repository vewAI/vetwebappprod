import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/app/api/_lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { ensureSharedPersonas } from "@/features/personas/services/globalPersonaPersistence";
import {
  buildCustomPersonaRoleKey,
  isPersonaClassId,
  type PersonaClassId,
} from "@/features/personas/models/personaClass";

const VALID_SEXES = new Set(["male", "female", "neutral"]);

function normalizeSexValue(value: unknown): "male" | "female" | "neutral" | null {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  return VALID_SEXES.has(lower) ? (lower as "male" | "female" | "neutral") : null;
}

export async function GET(request: NextRequest) {
  // Allow any authenticated user to read global personas (needed for chat UI)
  const auth = await requireUser(request);
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase } = auth;

  try {
    await ensureSharedPersonas(supabase);

    const { data, error } = await supabase
      .from("global_personas")
      .select(
        "id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at"
      )
      .order("role_key", { ascending: true });

    if (error) {
      console.error("Failed to load global personas", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ personas: data ?? [] });
  } catch (error) {
    console.error("Unhandled global personas GET error", error);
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
    console.error("Failed to parse global persona payload", error);
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json(
      { error: "Persona update payload must be an object" },
      { status: 400 }
    );
  }

  const {
    id,
    role_key: roleKey,
    display_name: displayName,
    image_url: imageUrl,
    behavior_prompt: behaviorPrompt,
    metadata,
    prompt,
  } = payload as Record<string, unknown>;

  if (!id && !roleKey) {
    return NextResponse.json(
      { error: "Provide persona id or role_key" },
      { status: 400 }
    );
  }

  const updatePayload: Record<string, unknown> = {};
  if (typeof displayName === "string") {
    updatePayload.display_name = displayName;
  }
  if (typeof imageUrl === "string" || imageUrl === null) {
    updatePayload.image_url = imageUrl;
    updatePayload.status = imageUrl ? "ready" : "pending";
  }
  if (typeof behaviorPrompt === "string" || behaviorPrompt === null) {
    updatePayload.behavior_prompt = behaviorPrompt;
  }
  if (typeof prompt === "string" || prompt === null) {
    updatePayload.prompt = prompt;
  }
  if (
    metadata === null ||
    (typeof metadata === "object" && !Array.isArray(metadata))
  ) {
    updatePayload.metadata = metadata as Record<string, unknown> | null;
  }

  if (!Object.keys(updatePayload).length) {
    return NextResponse.json(
      { error: "No persona fields provided for update" },
      { status: 400 }
    );
  }

  updatePayload.generated_by = "manual";

  try {
    let query = supabase.from("global_personas").update(updatePayload);

    if (id && typeof id === "string") {
      query = query.eq("id", id);
    } else if (typeof roleKey === "string") {
      query = query.eq("role_key", roleKey);
    }

    const { data, error } = await query
      .select(
        "id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at"
      )
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        return NextResponse.json(
          { error: "Persona not found" },
          { status: 404 }
        );
      }
      console.error("Failed to update global persona", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json(
        { error: "Persona not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({ persona: data });
  } catch (error) {
    console.error("Unhandled global persona update error", error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireUser(request, { requireAdmin: true });
  if ("error" in auth) {
    return auth.error;
  }
  const db = getSupabaseAdminClient() ?? auth.supabase;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch (error) {
    console.error("Failed to parse global persona create payload", error);
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json(
      { error: "Persona payload must be an object" },
      { status: 400 }
    );
  }

  const {
    persona_class: rawClass,
    display_name: rawDisplayName,
    behavior_prompt: rawBehaviorPrompt,
    prompt: rawPrompt,
    image_url: rawImageUrl,
    species_key: rawSpeciesKey,
    sex: rawSex,
    voice_id: rawVoiceId,
    specialty: rawSpecialty,
    metadata: rawMetadata,
  } = payload as Record<string, unknown>;

  const personaClass: PersonaClassId | null = isPersonaClassId(rawClass)
    ? rawClass
    : null;
  const displayName =
    typeof rawDisplayName === "string" ? rawDisplayName.trim() : "";

  if (!personaClass) {
    return NextResponse.json(
      { error: "Valid persona_class is required (e.g. veterinarian, lab-technician, professor)." },
      { status: 400 }
    );
  }
  if (!displayName) {
    return NextResponse.json(
      { error: "display_name is required" },
      { status: 400 }
    );
  }

  const sex = normalizeSexValue(rawSex) ?? "neutral";
  const voiceId =
    typeof rawVoiceId === "string" && rawVoiceId.trim()
      ? rawVoiceId.trim()
      : sex === "female"
        ? "alice"
        : "george";
  const speciesKey =
    typeof rawSpeciesKey === "string" && rawSpeciesKey.trim()
      ? rawSpeciesKey.trim().toLowerCase()
      : null;
  const specialty =
    typeof rawSpecialty === "string" && rawSpecialty.trim()
      ? rawSpecialty.trim()
      : null;
  const behaviorPrompt =
    typeof rawBehaviorPrompt === "string" ? rawBehaviorPrompt.trim() : "";
  const imageUrl =
    typeof rawImageUrl === "string" && rawImageUrl.trim()
      ? rawImageUrl.trim()
      : null;

  const baseRoleKey = buildCustomPersonaRoleKey(personaClass, displayName);

  try {
    const { data: existing } = await db
      .from("global_personas")
      .select("id, display_name")
      .eq("role_key", baseRoleKey)
      .maybeSingle();

    if (existing) {
      return NextResponse.json(
        {
          error: `A persona named "${existing.display_name}" already exists in this class. Edit the existing persona or use a distinct name.`,
        },
        { status: 409 }
      );
    }

    const baseMeta =
      rawMetadata && typeof rawMetadata === "object" && !Array.isArray(rawMetadata)
        ? (rawMetadata as Record<string, unknown>)
        : {};

    const metadata: Record<string, unknown> = {
      ...baseMeta,
      personaClass,
      persona: personaClass,
      speciesKey,
      specialty,
      sex,
      voiceId,
      isCustomPersona: true,
      identity: {
        fullName: displayName,
        sex,
        voiceId,
      },
    };

    const promptText =
      typeof rawPrompt === "string" && rawPrompt.trim()
        ? rawPrompt.trim()
        : `Photorealistic portrait of ${displayName}, a ${personaClass.replace(/-/g, " ")}${speciesKey ? ` specializing in ${speciesKey} medicine` : ""}.`;

    const { data, error } = await db
      .from("global_personas")
      .insert({
        role_key: baseRoleKey,
        display_name: displayName,
        behavior_prompt: behaviorPrompt,
        prompt: promptText,
        image_url: imageUrl,
        status: imageUrl ? "ready" : "pending",
        metadata,
        generated_by: "manual",
      })
      .select(
        "id, role_key, display_name, status, image_url, prompt, behavior_prompt, metadata, generated_by, last_generated_at, updated_at"
      )
      .single();

    if (error) {
      console.error("Failed to create global persona", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ persona: data }, { status: 201 });
  } catch (error) {
    console.error("Unhandled global persona create error", error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireUser(request, { requireAdmin: true });
  if ("error" in auth) {
    return auth.error;
  }
  const db = getSupabaseAdminClient() ?? auth.supabase;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const id =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).id
      : null;

  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "Persona id is required" }, { status: 400 });
  }

  try {
    const { data: existing, error: readErr } = await db
      .from("global_personas")
      .select("id, role_key, generated_by, metadata")
      .eq("id", id)
      .maybeSingle();

    if (readErr) {
      return NextResponse.json({ error: readErr.message }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json({ error: "Persona not found" }, { status: 404 });
    }

    const meta = (existing.metadata ?? {}) as Record<string, unknown>;
    const isCustom = meta.isCustomPersona === true || existing.generated_by === "manual";
    if (!isCustom) {
      return NextResponse.json(
        { error: "Built-in system persona templates cannot be deleted." },
        { status: 400 }
      );
    }

    const { error: deleteErr } = await db
      .from("global_personas")
      .delete()
      .eq("id", id);

    if (deleteErr) {
      return NextResponse.json({ error: deleteErr.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
