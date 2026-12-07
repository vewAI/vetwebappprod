import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess, canMutateAttempt } from "@/app/api/_lib/authorization";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import type { AttemptCollaborator } from "@/features/attempts/models/attempt";

export async function GET(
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
    const { data, error } = await adminClient
      .from("attempt_collaborators")
      .select("user_id, joined_at")
      .eq("attempt_id", attemptId)
      .order("joined_at", { ascending: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const userIds = (data ?? []).map((r) => r.user_id as string);
    const profileByUser = new Map<string, { email: string | null; full_name: string | null }>();
    if (userIds.length > 0) {
      const { data: profiles } = await adminClient
        .from("profiles")
        .select("user_id, email, full_name")
        .in("user_id", userIds);
      for (const p of profiles ?? []) {
        profileByUser.set(p.user_id, {
          email: p.email ?? null,
          full_name: p.full_name ?? null,
        });
      }
    }

    const collaborators: AttemptCollaborator[] = (data ?? []).map((row) => {
      const profile = profileByUser.get(row.user_id as string);
      return {
        userId: row.user_id as string,
        email: profile?.email ?? null,
        fullName: profile?.full_name ?? null,
        joinedAt: row.joined_at as string,
      };
    });

    return NextResponse.json({ collaborators });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}

export async function DELETE(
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
    const { data, error } = await adminClient
      .from("attempt_collaborators")
      .delete()
      .eq("attempt_id", attemptId)
      .select("user_id");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, removed: data?.length ?? 0 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
