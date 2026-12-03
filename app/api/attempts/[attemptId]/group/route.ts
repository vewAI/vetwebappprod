import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess } from "@/app/api/_lib/authorization";
import { ensureAttemptJoinCode, listAttemptCollaborators, loadDisplayNames } from "@/app/api/_lib/attemptGroup";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import type { AttemptGroupInfo } from "@/features/attempts/models/attempt";

/** Join code and teammates for an attempt; assigns a code to older attempts. */
export async function GET(request: NextRequest, context: { params: Promise<{ attemptId: string }> }) {
  const { attemptId } = await context.params;

  const auth = await requireUser(request as Request);
  if ("error" in auth) return auth.error;
  const { user, role } = auth;

  if (!attemptId) return NextResponse.json({ error: "attemptId required" }, { status: 400 });

  const admin = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!admin) return NextResponse.json({ error: "Server configuration error" }, { status: 500 });

  try {
    const access = await authorizeAttemptAccess(admin, attemptId, user.id, role, {
      allowProfessorRead: true,
      allowCollaboratorRead: true,
    });
    if (access.error) {
      return NextResponse.json({ error: "Failed to verify permissions" }, { status: 500 });
    }
    if (access.notFound) {
      return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
    }
    if (!access.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: row, error } = await admin
      .from("attempts")
      .select("id, user_id, case_id, completion_status, join_code")
      .eq("id", attemptId)
      .maybeSingle();
    if (error || !row) {
      // Most likely the join_code column is missing (migration not applied).
      return NextResponse.json({ error: "Group attempts are not available yet." }, { status: 503 });
    }

    const [joinCode, collaborators, hostNames] = await Promise.all([
      ensureAttemptJoinCode(admin, attemptId, row.join_code),
      listAttemptCollaborators(admin, attemptId),
      loadDisplayNames(admin, [row.user_id]),
    ]);

    const status = row.completion_status === "completed" || row.completion_status === "abandoned"
      ? row.completion_status
      : "in_progress";
    const payload: AttemptGroupInfo = {
      attemptId: row.id,
      caseId: row.case_id,
      status,
      joinCode,
      isOwner: row.user_id === user.id,
      isCollaborator: collaborators.some((member) => member.userId === user.id),
      isGroupAttempt: collaborators.length > 0,
      hostName: hostNames.get(row.user_id) ?? null,
      collaboratorCount: collaborators.length,
      collaborators,
    };
    return NextResponse.json(payload);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
