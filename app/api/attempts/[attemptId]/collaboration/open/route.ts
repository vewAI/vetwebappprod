import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess, canMutateAttempt } from "@/app/api/_lib/authorization";
import { allocateUniqueCollaborationCode } from "@/app/api/_lib/attemptCollaboration";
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
    const { data: row, error: loadError } = await adminClient
      .from("attempts")
      .select("id, collaboration_code, collaboration_open")
      .eq("id", attemptId)
      .maybeSingle();
    if (loadError || !row) {
      return NextResponse.json({ error: loadError?.message || "Attempt not found" }, { status: 404 });
    }

    let code = typeof row.collaboration_code === "string" ? row.collaboration_code : null;
    if (!code) {
      code = await allocateUniqueCollaborationCode(adminClient);
    }

    const { error: updateError } = await adminClient
      .from("attempts")
      .update({ collaboration_open: true, collaboration_code: code })
      .eq("id", attemptId);
    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ collaborationOpen: true, collaborationCode: code });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
