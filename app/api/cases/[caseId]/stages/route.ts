import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { requireAdmin, requireUser } from "@/app/api/_lib/auth";
import { caseConfig } from "@/features/config/case-config";
import { resolveChatPersonaRoleKey } from "@/features/chat/utils/persona-guardrails";
import { publicStageSettings, validateRecheckOutcomes } from "@/features/stages/recheckPlan";
import { withCaseLastEditedAt } from "@/features/cases/utils/caseAuthorship";
import {
  resolveCaseStageDurationsSeconds,
  resolveExplicitStageDurationSeconds,
} from "@/features/stages/utils/stageTimer";

function collectTextFromCheckpointPayload(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const parts: string[] = [];
  for (const value of Object.values(payload as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim().length > 0 && value.length <= 40_000) {
      parts.push(value);
    }
  }
  return parts.join("\n");
}

type RouteContext = { params: Promise<{ caseId: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireUser(request);
  if ("error" in auth) return auth.error;

  const { caseId } = await context.params;
  if (!caseId) {
    return NextResponse.json({ error: "Missing caseId" }, { status: 400 });
  }

  const supabase = getSupabaseAdminClient();
  if (supabase) {
    const { data, error } = await supabase
      .from("case_stages")
      .select("*")
      .eq("case_id", caseId)
      .order("sort_order", { ascending: true });

    if (!error && data && data.length > 0) {
      let enrichedRows = data;

      // For older cases whose stage rows predate automatic duration extraction,
      // non-destructively infer suggested durations from stage text, case details,
      // uploaded case_knowledge chunks, or intake checkpoints (never overriding
      // explicit saved durations or explicit timer_mode === "none").
      const needsDurationInference = data.some((row) => {
        const s = (row.settings && typeof row.settings === "object"
          ? row.settings
          : {}) as Record<string, unknown>;
        if (row.is_active === false || s.stage_type === "recheck_transition") return false;
        if (s.timer_mode === "none") return false;
        return resolveExplicitStageDurationSeconds(row) === null;
      });

      if (needsDurationInference) {
        try {
          const textParts: string[] = [];
          const { data: caseRow } = await supabase
            .from("cases")
            .select("description, details, learning_objectives")
            .eq("id", caseId)
            .maybeSingle();
          if (caseRow) {
            if (typeof caseRow.details === "string") textParts.push(caseRow.details);
            if (typeof caseRow.description === "string") textParts.push(caseRow.description);
            if (typeof caseRow.learning_objectives === "string") {
              textParts.push(caseRow.learning_objectives);
            }
          }

          let resolved = resolveCaseStageDurationsSeconds(data, textParts.join("\n\n"));
          const stillMissing = resolved.some((sec, idx) => {
            const r = data[idx];
            const s = (r.settings && typeof r.settings === "object"
              ? r.settings
              : {}) as Record<string, unknown>;
            return (
              sec === null &&
              r.is_active !== false &&
              s.stage_type !== "recheck_transition" &&
              s.timer_mode !== "none"
            );
          });

          if (stillMissing) {
            const { data: chunks } = await supabase
              .from("case_knowledge")
              .select("content")
              .eq("case_id", caseId)
              .ilike("content", "%min%")
              .limit(20);
            if (Array.isArray(chunks)) {
              for (const ch of chunks) {
                if (typeof ch?.content === "string") textParts.push(ch.content);
              }
            }
            const { data: checkpoints } = await supabase
              .from("case_checkpoints")
              .select("payload")
              .eq("case_id", caseId)
              .order("created_at", { ascending: false })
              .limit(2);
            if (Array.isArray(checkpoints)) {
              for (const cp of checkpoints) {
                const cpText = collectTextFromCheckpointPayload(cp?.payload);
                if (cpText) textParts.push(cpText);
              }
            }
            resolved = resolveCaseStageDurationsSeconds(data, textParts.join("\n\n"));
          }

          enrichedRows = data.map((row, idx) => {
            const inferredSec = resolved[idx];
            if (inferredSec === null || resolveExplicitStageDurationSeconds(row) !== null) {
              return row;
            }
            const existingSettings =
              row.settings && typeof row.settings === "object"
                ? (row.settings as Record<string, unknown>)
                : {};
            if (existingSettings.timer_mode === "none") return row;
            const mins = Math.round((inferredSec / 60) * 10) / 10;
            return {
              ...row,
              settings: {
                ...existingSettings,
                suggested_duration_minutes: mins,
                time_limit_seconds: inferredSec,
                timer_mode: existingSettings.timer_mode ?? "suggested",
              },
            };
          });
        } catch {
          // Non-critical fallback: return raw DB stages untouched if auxiliary tables fail
        }
      }

      // Internal stage prompts are only needed by trusted server/admin flows.
      // Keep runtime clients on a deliberately small DTO.
      const stages = auth.role === "admin"
        ? enrichedRows
        : enrichedRows.map((stage) => {
            const publicStage = { ...stage };
            delete publicStage.stage_prompt;
            publicStage.settings = publicStageSettings(stage.settings);
            return publicStage;
          });
      return NextResponse.json({ stages, source: "db" });
    }
  }

  const fallback = caseConfig[caseId] ?? caseConfig["case-1"];
  if (!fallback) {
    return NextResponse.json({ error: "No stages found" }, { status: 404 });
  }

  const now = new Date().toISOString();
  const fallbackRows = fallback.map((stage, idx) => ({
    id: `${caseId}-${stage.id ?? idx}`,
    case_id: caseId,
    sort_order: idx,
    title: stage.title,
    description: stage.description,
    persona_role_key: resolveChatPersonaRoleKey(stage.title, stage.role),
    role_label: stage.role,
    role_info_key: stage.roleInfoKey ?? null,
    feedback_prompt_key: stage.feedbackPromptKey ?? null,
    stage_prompt: null,
    transition_message: null,
    is_active: true,
    min_user_turns: 0,
    min_assistant_turns: 0,
    settings: {},
    created_at: now,
    updated_at: now,
  }));

  return NextResponse.json({ stages: fallbackRows, source: "hardcoded" });
}

export async function PUT(request: NextRequest, context: RouteContext) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const { caseId } = await context.params;
  if (!caseId) {
    return NextResponse.json({ error: "Missing caseId" }, { status: 400 });
  }

  const payload = (await request.json().catch(() => null)) as {
    stages?: Array<Record<string, unknown>>;
  } | null;

  const stages = payload?.stages;
  if (!Array.isArray(stages)) {
    return NextResponse.json({ error: "stages must be an array" }, { status: 400 });
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: "supabase-unavailable" }, { status: 500 });
  }

  for (let i = 0; i < stages.length; i += 1) {
    const stage = stages[i] as Record<string, unknown>;
    if (typeof stage.title !== "string" || stage.title.trim().length === 0) {
      return NextResponse.json({ error: `Stage ${i + 1}: title is required` }, { status: 400 });
    }
    if (typeof stage.persona_role_key !== "string" || stage.persona_role_key.trim().length === 0) {
      return NextResponse.json({ error: `Stage ${i + 1}: persona_role_key is required` }, { status: 400 });
    }
    const settings = stage.settings as Record<string, unknown> | undefined;
    if (stage.is_active !== false && settings?.stage_type === "recheck_transition") {
      const hasPreviousEncounter = stages.slice(0, i).some((previous) => previous.is_active !== false &&
        (previous.settings as Record<string, unknown> | undefined)?.stage_type !== "recheck_transition");
      const hasNextEncounter = stages.slice(i + 1).some((following) => following.is_active !== false &&
        (following.settings as Record<string, unknown> | undefined)?.stage_type !== "recheck_transition");
      if (typeof stage.transition_message !== "string" || !stage.transition_message.trim() ||
          !hasPreviousEncounter || !hasNextEncounter) {
        return NextResponse.json({ error: `Stage ${i + 1}: recheck transition needs a message between two active encounters` }, { status: 400 });
      }
      if (settings.recheck_outcomes !== undefined) {
        const outcomeError = validateRecheckOutcomes(settings.recheck_outcomes);
        if (outcomeError) return NextResponse.json({ error: `Stage ${i + 1}: ${outcomeError}` }, { status: 400 });
      }
    }
  }

  const { error: deleteError } = await supabase.from("case_stages").delete().eq("case_id", caseId);
  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }

  const rows = stages.map((stage, idx) => ({
    case_id: caseId,
    sort_order: idx,
    title: String(stage.title ?? ""),
    description: String(stage.description ?? ""),
    persona_role_key: String(stage.persona_role_key ?? "owner"),
    role_label: stage.role_label != null ? String(stage.role_label) : null,
    role_info_key: stage.role_info_key != null ? String(stage.role_info_key) : null,
    feedback_prompt_key: stage.feedback_prompt_key != null ? String(stage.feedback_prompt_key) : null,
    stage_prompt: stage.stage_prompt != null ? String(stage.stage_prompt) : null,
    transition_message: stage.transition_message != null ? String(stage.transition_message) : null,
    is_active: stage.is_active !== false,
    min_user_turns: Number(stage.min_user_turns ?? 0),
    min_assistant_turns: Number(stage.min_assistant_turns ?? 0),
    settings: typeof stage.settings === "object" && stage.settings ? stage.settings : {},
  }));

  const { data, error } = await supabase.from("case_stages").insert(rows).select("*").order("sort_order", { ascending: true });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Record the case edit timestamp non-blockingly so Review and Edit Cases reflects stage edits.
  try {
    const { data: existingCase } = await supabase
      .from("cases")
      .select("settings")
      .eq("id", caseId)
      .maybeSingle();
    if (existingCase) {
      await supabase
        .from("cases")
        .update({ settings: withCaseLastEditedAt(existingCase.settings) })
        .eq("id", caseId);
    }
  } catch {
    // non-blocking
  }

  return NextResponse.json({ stages: data ?? [], count: data?.length ?? 0 });
}
