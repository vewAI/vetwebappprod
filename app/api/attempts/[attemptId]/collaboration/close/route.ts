import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess, canMutateAttempt } from "@/app/api/_lib/authorization";
import { countCollaborators } from "@/app/api/_lib/attemptCollaboration";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ attemptId: string }> },
) {
  const { attemptId } = await context.params;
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

  try {
    const { error: updateError } = await adminClient
      .from("attempts")
      .update({ collaboration_open: false })
      .eq("id", attemptId);
    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    // Count is only used to decide whether to prompt "remove all collaborators?".
    // Never fail the close after the update already succeeded.
    let collaboratorCount = 0;
    try {
      collaboratorCount = await countCollaborators(adminClient, attemptId);
    } catch (countErr) {
      console.error("close collaboration: count failed after successful close", countErr);
      const { data: fallback } = await adminClient
        .from("attempt_collaborators")
        .select("user_id")
        .eq("attempt_id", attemptId);
      collaboratorCount = fallback?.length ?? 0;
    }

    return NextResponse.json({ collaborationOpen: false, collaboratorCount });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
