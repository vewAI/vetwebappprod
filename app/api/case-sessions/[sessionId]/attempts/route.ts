import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { countCollaboratorsByAttempt, listCollaboratedAttemptIds } from "@/app/api/_lib/attemptGroup";
import { loadStudentCaseAttemptQuota } from "@/app/api/_lib/attemptQuota";
import {
  accessCodesMatch,
  fetchCaseSessionRow,
  fetchProfileYearGroup,
  mapRowToCaseSession,
  studentCanAccessSession,
} from "@/app/api/_lib/caseSessions";
import { deriveStatus } from "@/features/case-sessions/models/caseSession";
import type { SessionAttemptRow } from "@/features/case-sessions/models/caseSession";
import { transformAttempt } from "@/features/attempts/mappers/attempt-mappers";
import { formatAttemptLimitBlockedMessage } from "@/features/attempts/utils/attemptLimit";

type RouteContext = { params: Promise<{ sessionId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireUser(request);
  if ("error" in auth) return auth.error;

  const { sessionId } = await context.params;
  const supabase = auth.adminSupabase ?? auth.supabase;

  const { data: row, error: loadErr } = await fetchCaseSessionRow(supabase, sessionId);
  if (loadErr) {
    return NextResponse.json({ error: loadErr.message }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  const session = mapRowToCaseSession(row);
  if (auth.role === "student") {
    const profile = await fetchProfileYearGroup(supabase, auth.user.id);
    if (profile.error) {
      return NextResponse.json({ error: profile.error.message }, { status: 500 });
    }
    if (!studentCanAccessSession(auth.role, profile.yearGroupId, session.yearGroupId)) {
      return NextResponse.json({ error: "This session is not available for your year group" }, { status: 403 });
    }
  }
  if (deriveStatus(session) !== "active") {
    return NextResponse.json({ error: "Session is not active" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const accessCode = typeof body?.accessCode === "string" ? body.accessCode : undefined;

  if (!accessCodesMatch(row.access_code, accessCode)) {
    return NextResponse.json({ error: "Invalid or missing access code" }, { status: 403 });
  }

  const quota = await loadStudentCaseAttemptQuota({
    supabase,
    adminSupabase: auth.adminSupabase,
    userId: auth.user.id,
    role: auth.role,
    caseId: row.case_id,
    sessionId,
  });
  if (quota.error) {
    return NextResponse.json({ error: quota.error }, { status: 500 });
  }
  if (
    quota.maxAttempts !== null &&
    (quota.hasCompletedWithFeedback || quota.attemptsUsed >= quota.maxAttempts)
  ) {
    return NextResponse.json(
      {
        error: formatAttemptLimitBlockedMessage({
          maxAttempts: quota.maxAttempts,
          hasCompletedWithFeedback: quota.hasCompletedWithFeedback,
        }),
        code: "ATTEMPT_LIMIT_REACHED",
      },
      { status: 403 },
    );
  }

  const title = `Attempt - ${new Date().toISOString()}`;

  const { data: inserted, error: insertErr } = await supabase
    .from("attempts")
    .insert({
      user_id: auth.user.id,
      case_id: row.case_id,
      title,
      last_stage_index: 0,
      completion_status: "in_progress",
      time_spent_seconds: 0,
      session_id: sessionId,
    })
    .select()
    .single();

  if (insertErr) {
    console.error("POST session attempt insert", insertErr);
    return NextResponse.json({ error: insertErr.message }, { status: 500 });
  }

  return NextResponse.json({ attempt: transformAttempt(inserted) });
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireUser(request);
  if ("error" in auth) return auth.error;

  const { sessionId } = await context.params;
  const supabase = auth.adminSupabase ?? auth.supabase;

  const { data: row, error: loadErr } = await fetchCaseSessionRow(supabase, sessionId);
  if (loadErr) {
    return NextResponse.json({ error: loadErr.message }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const isCreatorOrAdmin =
    auth.role === "admin" || row.created_by === auth.user.id;

  let query = supabase
    .from("attempts")
    .select(
      isCreatorOrAdmin
        ? "id, user_id, case_id, session_id, completion_status, created_at, completed_at, time_spent_seconds, profiles!attempts_profiles_user_id_fkey(full_name, email)"
        : "id, user_id, case_id, session_id, completion_status, created_at, completed_at, time_spent_seconds"
    )
    .eq("session_id", sessionId)
    .order("created_at", { ascending: false });

  if (!isCreatorOrAdmin) {
    query = query.eq("user_id", auth.user.id);
  }

  const { data: attempts, error } = await query;

  if (error) {
    console.error("GET session attempts", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  type AttemptJoinRow = {
    id: string;
    user_id: string;
    case_id: string;
    session_id: string | null;
    completion_status: string | null;
    created_at: string;
    completed_at: string | null;
    time_spent_seconds: number | null;
    profiles?: { full_name?: string | null; email?: string | null } | null;
  };

  const ownedRows = (attempts ?? []) as unknown as AttemptJoinRow[];
  const byId = new Map<string, { row: AttemptJoinRow; isCollaborator: boolean }>();
  for (const a of ownedRows) {
    byId.set(a.id, { row: a, isCollaborator: false });
  }

  // Include group attempts the viewer checked into for this session.
  if (!isCreatorOrAdmin && auth.adminSupabase) {
    const sharedIds = (await listCollaboratedAttemptIds(auth.adminSupabase, auth.user.id)).filter(
      (id) => !byId.has(id),
    );
    if (sharedIds.length > 0) {
      const { data: sharedRows } = await auth.adminSupabase
        .from("attempts")
        .select("id, user_id, case_id, session_id, completion_status, created_at, completed_at, time_spent_seconds")
        .eq("session_id", sessionId)
        .in("id", sharedIds)
        .order("created_at", { ascending: false });
      for (const a of (sharedRows ?? []) as unknown as AttemptJoinRow[]) {
        if (!byId.has(a.id) && a.user_id !== auth.user.id) {
          byId.set(a.id, { row: a, isCollaborator: true });
        }
      }
    }
  }

  const allIds = [...byId.keys()];
  const collaboratorCounts = auth.adminSupabase
    ? await countCollaboratorsByAttempt(auth.adminSupabase, allIds)
    : new Map<string, number>();

  const mapped: SessionAttemptRow[] = [...byId.values()]
    .sort((a, b) => (Date.parse(b.row.created_at ?? "") || 0) - (Date.parse(a.row.created_at ?? "") || 0))
    .map(({ row: a, isCollaborator }) => {
      const prof = a.profiles;
      const cs = String(a.completion_status ?? "in_progress");
      const completionStatus = cs === "completed" ? ("completed" as const) : cs === "abandoned" ? ("abandoned" as const) : ("in_progress" as const);
      const isGroupAttempt = isCollaborator || (collaboratorCounts.get(a.id) ?? 0) > 0;
      return {
        id: a.id,
        userId: a.user_id,
        caseId: a.case_id,
        sessionId: a.session_id ?? null,
        completionStatus,
        createdAt: a.created_at,
        completedAt: a.completed_at ?? undefined,
        timeSpentSeconds: Number(a.time_spent_seconds ?? 0),
        studentName: prof?.full_name ?? undefined,
        studentEmail: prof?.email ?? undefined,
        isGroupAttempt,
        isCollaborator,
      };
    });

  return NextResponse.json({ attempts: mapped });
}
