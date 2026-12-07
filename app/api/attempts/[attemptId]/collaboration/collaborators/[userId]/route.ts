import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess, canMutateAttempt } from "@/app/api/_lib/authorization";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ attemptId: string; userId: string }> },
) {
  const { attemptId, userId } = await context.params;
  const auth = await requireUser(request as Request);
  if ("error" in auth) return auth.error;

  const adminClient = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  const access = await authorizeAttemptAccess(adminClient, attemptId, auth.user.id, auth.role, {
    allowCollaboratorRead: false,
  });
  if (access.error) return NextResponse.json({ error: "Failed to verify permissions" }, { status: 500 });
  if (access.notFound) return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  if (!canMutateAttempt(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (!userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  try {
    const { error } = await adminClient
      .from("attempt_collaborators")
      .delete()
      .eq("attempt_id", attemptId)
      .eq("user_id", userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
