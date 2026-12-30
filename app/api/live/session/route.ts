import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess } from "@/app/api/_lib/authorization";
import { isAttemptCollaborator } from "@/app/api/_lib/attemptGroup";
import {
  computeAttemptLimitStatus,
  resolveEffectiveMaxAttempts,
} from "@/features/attempts/utils/attemptLimit";
import type { SupabaseClient } from "@supabase/supabase-js";

async function resolveSessionMaxAttempts(params: {
  supabase: SupabaseClient;
  adminSupabase?: SupabaseClient;
  role?: string | null;
  sessionId?: string | null;
}): Promise<{ maxAttempts: number | null; scopeBySession: boolean }> {
  let sessionAttemptLimit: number | null = null;
  if (params.sessionId) {
    try {
      const client = params.adminSupabase ?? params.supabase;
      const { data: sessionRow } = await client
        .from("case_sessions")
        .select("attempt_limit_per_student")
        .eq("id", params.sessionId)
        .maybeSingle();
      const rawLimit = (sessionRow as { attempt_limit_per_student?: number | null } | null)
        ?.attempt_limit_per_student;
      if (typeof rawLimit === "number" && Number.isInteger(rawLimit) && rawLimit > 0) {
        sessionAttemptLimit = rawLimit;
      }
    } catch {
      // Fallback cleanly to default student cap when session table lookup is unavailable.
    }
  }
  return {
    maxAttempts: resolveEffectiveMaxAttempts({
      role: params.role,
      sessionAttemptLimit,
    }),
    scopeBySession: Boolean(params.sessionId && sessionAttemptLimit !== null),
  };
}

async function listUserAttemptsForQuota(params: {
  supabase: SupabaseClient;
  userId: string;
  caseId: string;
  sessionId?: string | null;
  scopeBySession: boolean;
}): Promise<{ count: number; hasInProgress: boolean; error: string | null }> {
  try {
    let query = params.supabase
      .from("attempts")
      .select("id, completion_status")
      .eq("case_id", params.caseId)
      .eq("user_id", params.userId);
    if (params.scopeBySession && params.sessionId) {
      query = query.eq("session_id", params.sessionId);
    }
    const { data, error } = await query;
    if (error) {
      return { count: 0, hasInProgress: false, error: error.message };
    }
    const rows = Array.isArray(data)
      ? (data as Array<{ id?: string; completion_status?: string | null }>)
      : [];
    return {
      count: rows.length,
      hasInProgress: rows.some((r) => r.completion_status === "in_progress"),
      error: null,
    };
  } catch (err: unknown) {
    return {
      count: 0,
      hasInProgress: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function collaboratorFollowSession(
  admin: SupabaseClient | undefined,
  attemptId: string,
  caseId: string,
  userId: string,
) {
  if (!admin || !(await isAttemptCollaborator(admin, attemptId, userId))) return null;
  const { data: attempt } = await admin
    .from("attempts")
    .select("id, case_id, last_stage_index, completion_status")
    .eq("id", attemptId)
    .maybeSingle();
  if (!attempt || attempt.case_id !== caseId) return null;
  return {
    attemptId: attempt.id as string,
    currentStageIndex: attempt.last_stage_index ?? 0,
    resumed: false,
    messages: [],
    follow: true,
    status: attempt.completion_status ?? "in_progress",
  };
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase, user } = auth;

  try {
    const body = await req.json();
    const caseId = body?.caseId;
    const specificAttemptId = typeof body?.attemptId === "string" ? body.attemptId.trim() : null;
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : null;
    const testMode = body?.testMode === true;

    if (!caseId) {
      return NextResponse.json({ error: "caseId is required" }, { status: 400 });
    }

    if (testMode) {
      if (auth.role !== "admin" || specificAttemptId || sessionId) {
        return NextResponse.json({ error: "Case testing is available to administrators only" }, { status: 403 });
      }
      const { data: testAttempt, error: testError } = await supabase
        .from("attempts")
        .insert({
          case_id: caseId,
          user_id: user.id,
          title: `Case test — ${new Date().toISOString()}`,
          last_stage_index: 0,
          completion_status: "in_progress",
          time_spent_seconds: 0,
        })
        .select("id")
        .single();
      if (testError) {
        return NextResponse.json({ error: testError.message }, { status: 500 });
      }
      return NextResponse.json({ attemptId: testAttempt.id, currentStageIndex: 0, resumed: false, messages: [] });
    }

    if (specificAttemptId) {
      const { data: specificAttempt } = await supabase
        .from("attempts")
        .select("id, last_stage_index, time_spent_seconds, session_id")
        .eq("id", specificAttemptId)
        .eq("user_id", user.id)
        .eq("case_id", caseId)
        .eq("completion_status", "in_progress")
        .maybeSingle();

      if (specificAttempt) {
        if (sessionId && specificAttempt.session_id !== sessionId) {
          return NextResponse.json({ error: "Attempt does not belong to this session" }, { status: 403 });
        }

        const { data: storedMessages } = await supabase
          .from("attempt_messages")
          .select("id, role, content, timestamp, stage_index, display_role, persona_role_key")
          .eq("attempt_id", specificAttempt.id)
          .order("timestamp", { ascending: true })
          .limit(1000);

        const hasMessages = Array.isArray(storedMessages) && storedMessages.length > 0;
        const effectiveSessionId = sessionId ?? (specificAttempt.session_id as string | null) ?? null;
        const { maxAttempts, scopeBySession } = await resolveSessionMaxAttempts({
          supabase,
          adminSupabase: auth.adminSupabase,
          role: auth.role,
          sessionId: effectiveSessionId,
        });
        const quotaRows = await listUserAttemptsForQuota({
          supabase,
          userId: user.id,
          caseId,
          sessionId: effectiveSessionId,
          scopeBySession,
        });
        const quota = computeAttemptLimitStatus({
          attemptsUsed: Math.max(1, quotaRows.count),
          maxAttempts,
        });

        return NextResponse.json({
          attemptId: specificAttempt.id,
          currentStageIndex: specificAttempt.last_stage_index ?? 0,
          resumed: hasMessages || (specificAttempt.last_stage_index ?? 0) > 0,
          timeSpentSeconds: specificAttempt.time_spent_seconds ?? 0,
          attemptsUsed: quota.attemptsUsed,
          maxAttempts: quota.maxAttempts,
          attemptsRemaining: quota.attemptsRemaining,
          messages: (storedMessages ?? []).map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            timestamp: message.timestamp,
            stageIndex: message.stage_index,
            displayRole: message.display_role ?? undefined,
            personaRoleKey:
              typeof (message as { persona_role_key?: string | null }).persona_role_key === "string"
                ? (message as { persona_role_key?: string | null }).persona_role_key!
                : undefined,
            status: "sent",
          })),
        });
      }
      // Group attempts: a teammate who joined with the code follows the
      // host's session read-only; only the owner can drive it.
      const follow = await collaboratorFollowSession(auth.adminSupabase, specificAttemptId, caseId, user.id);
      if (follow) {
        return NextResponse.json(follow);
      }
      return NextResponse.json({ error: "This attempt is no longer available to continue" }, { status: 404 });
    }

    const { maxAttempts, scopeBySession } = await resolveSessionMaxAttempts({
      supabase,
      adminSupabase: auth.adminSupabase,
      role: auth.role,
      sessionId,
    });
    const priorQuota = await listUserAttemptsForQuota({
      supabase,
      userId: user.id,
      caseId,
      sessionId,
      scopeBySession,
    });
    if (priorQuota.error) {
      return NextResponse.json({ error: priorQuota.error }, { status: 500 });
    }
    if (maxAttempts !== null && !priorQuota.hasInProgress && priorQuota.count >= maxAttempts) {
      return NextResponse.json(
        {
          error: `You have reached the maximum of ${maxAttempts} ${maxAttempts === 1 ? "attempt" : "attempts"} for this case. No more attempts are possible.`,
          code: "ATTEMPT_LIMIT_REACHED",
          attemptsUsed: priorQuota.count,
          maxAttempts,
          attemptsRemaining: 0,
        },
        { status: 403 },
      );
    }

    // F4.2: Prefer the atomic RPC (select+insert serialized via FOR UPDATE)
    // so concurrent tabs resume the same attempt instead of duplicating it.
    // Falls back to the legacy non-atomic flow when the migration hasn't
    // been applied yet.
    let claimed: {
      attempt_id: string;
      last_stage_index: number | null;
      time_spent_seconds: number | null;
      resumed: boolean;
    } | null = null;
    try {
      const { data, error: rpcError } = await (supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }).rpc("claim_live_attempt", { p_case_id: caseId, p_user_id: user.id });

      if (!rpcError && Array.isArray(data) && data.length > 0) {
        const row = data[0] as {
          attempt_id?: string;
          last_stage_index?: number | null;
          time_spent_seconds?: number | null;
          resumed?: boolean;
        };
        if (row?.attempt_id) {
          claimed = {
            attempt_id: row.attempt_id,
            last_stage_index: row.last_stage_index ?? null,
            time_spent_seconds: row.time_spent_seconds ?? null,
            resumed: row.resumed ?? true,
          };
        }
      } else if (rpcError) {
        console.warn("claim_live_attempt unavailable, using legacy flow:", rpcError.message);
      }
    } catch (rpcErr) {
      console.warn("claim_live_attempt threw, using legacy flow:", rpcErr);
    }

    if (claimed?.attempt_id) {
      const { data: storedMessages } = await supabase
        .from("attempt_messages")
        .select("id, role, content, timestamp, stage_index, display_role, persona_role_key")
        .eq("attempt_id", claimed.attempt_id)
        .order("timestamp", { ascending: true })
        .limit(1000);

      const usedAfterClaim = priorQuota.hasInProgress
        ? Math.max(1, priorQuota.count)
        : priorQuota.count + 1;
      const quota = computeAttemptLimitStatus({
        attemptsUsed: usedAfterClaim,
        maxAttempts,
      });

      return NextResponse.json({
        attemptId: claimed.attempt_id,
        currentStageIndex: claimed.last_stage_index ?? 0,
        resumed: claimed.resumed,
        timeSpentSeconds: claimed.time_spent_seconds ?? 0,
        attemptsUsed: quota.attemptsUsed,
        maxAttempts: quota.maxAttempts,
        attemptsRemaining: quota.attemptsRemaining,
        messages: (storedMessages ?? []).map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          timestamp: message.timestamp,
          stageIndex: message.stage_index,
          displayRole: message.display_role ?? undefined,
          personaRoleKey:
            typeof (message as { persona_role_key?: string | null }).persona_role_key === "string"
              ? (message as { persona_role_key?: string | null }).persona_role_key!
              : undefined,
          status: "sent",
        })),
      });
    }

    // Resume the latest in-progress attempt for this case instead of losing
    // the student's persisted transcript when the Live page is reopened.
    const { data: existingAttempt } = await supabase
      .from("attempts")
      .select("id, last_stage_index, time_spent_seconds")
      .eq("case_id", caseId)
      .eq("user_id", user.id)
      .eq("completion_status", "in_progress")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingAttempt) {
      const { data: storedMessages } = await supabase
        .from("attempt_messages")
        .select("id, role, content, timestamp, stage_index, display_role, persona_role_key")
        .eq("attempt_id", existingAttempt.id)
        .order("timestamp", { ascending: true })
        .limit(1000);

      const quota = computeAttemptLimitStatus({
        attemptsUsed: Math.max(1, priorQuota.count),
        maxAttempts,
      });

      return NextResponse.json({
        attemptId: existingAttempt.id,
        currentStageIndex: existingAttempt.last_stage_index ?? 0,
        resumed: true,
        timeSpentSeconds: existingAttempt.time_spent_seconds ?? 0,
        attemptsUsed: quota.attemptsUsed,
        maxAttempts: quota.maxAttempts,
        attemptsRemaining: quota.attemptsRemaining,
        messages: (storedMessages ?? []).map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          timestamp: message.timestamp,
          stageIndex: message.stage_index,
          displayRole: message.display_role ?? undefined,
          personaRoleKey:
            typeof (message as { persona_role_key?: string | null }).persona_role_key === "string"
              ? (message as { persona_role_key?: string | null }).persona_role_key!
              : undefined,
          status: "sent",
        })),
      });
    }

    // Create a new attempt when no in-progress attempt exists.
    const title = `Live — ${new Date().toISOString()}`;
    const { data: attempt, error: attemptErr } = await supabase
      .from("attempts")
      .insert({
        case_id: caseId,
        user_id: user.id,
        title,
        last_stage_index: 0,
        completion_status: "in_progress",
        time_spent_seconds: 0,
        ...(sessionId ? { session_id: sessionId } : {}),
      })
      .select("id")
      .single();

    if (attemptErr) {
      return NextResponse.json(
        { error: attemptErr.message },
        { status: 500 }
      );
    }

    const quota = computeAttemptLimitStatus({
      attemptsUsed: priorQuota.count + 1,
      maxAttempts,
    });

    return NextResponse.json({
      attemptId: attempt.id,
      currentStageIndex: 0,
      resumed: false,
      attemptsUsed: quota.attemptsUsed,
      maxAttempts: quota.maxAttempts,
      attemptsRemaining: quota.attemptsRemaining,
      messages: [],
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase, user } = auth;

  try {
    const body = await req.json();
    const attemptId = body?.attemptId;
    const currentStageIndex = body?.currentStageIndex;
    const status = body?.status;

    if (!attemptId) {
      return NextResponse.json({ error: "attemptId is required" }, { status: 400 });
    }

    const access = await authorizeAttemptAccess(
      auth.adminSupabase ?? supabase,
      attemptId,
      auth.user.id,
      auth.role,
    );
    if (access.error) {
      return NextResponse.json({ error: "Failed to verify permissions" }, { status: 500 });
    }
    if (access.notFound) {
      return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
    }
    if (!access.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const updates: Record<string, unknown> = {};
    if (typeof currentStageIndex === "number") {
      updates.last_stage_index = currentStageIndex;
    }
    if (status) {
      updates.completion_status = status;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No updates provided" }, { status: 400 });
    }

    const { error } = await supabase
      .from("attempts")
      .update(updates)
      .eq("id", attemptId)
      .eq("user_id", user.id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
