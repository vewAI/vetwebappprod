import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { findOpenAttemptByCode, isCollaborator } from "@/app/api/_lib/attemptCollaboration";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) return auth.error;

  const adminClient = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { code?: string };
    const code = typeof body.code === "string" ? body.code : "";
    const attempt = await findOpenAttemptByCode(adminClient, code);
    if (!attempt) {
      return NextResponse.json({ error: "Invalid or closed collaboration code" }, { status: 404 });
    }
    if (attempt.user_id === auth.user.id) {
      return NextResponse.json({ error: "You already own this attempt" }, { status: 400 });
    }

    if (await isCollaborator(adminClient, attempt.id, auth.user.id)) {
      return NextResponse.json({ attemptId: attempt.id });
    }

    const { error } = await adminClient.from("attempt_collaborators").insert({
      attempt_id: attempt.id,
      user_id: auth.user.id,
    });
    if (error) {
      // Unique race: treat as success
      if (error.code === "23505") {
        return NextResponse.json({ attemptId: attempt.id });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ attemptId: attempt.id });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
