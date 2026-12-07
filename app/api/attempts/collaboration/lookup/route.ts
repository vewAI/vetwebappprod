import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import {
  completionStatusOf,
  findOpenAttemptByCode,
  isCollaborator,
} from "@/app/api/_lib/attemptCollaboration";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import type { AttemptCollaborationPreview } from "@/features/attempts/models/attempt";

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) return auth.error;

  const adminClient = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  const url = new URL(req.url);
  const code = url.searchParams.get("code") ?? "";

  try {
    const attempt = await findOpenAttemptByCode(adminClient, code);
    if (!attempt) {
      return NextResponse.json({ error: "Invalid or closed collaboration code" }, { status: 404 });
    }
    if (attempt.user_id === auth.user.id) {
      return NextResponse.json({ error: "You already own this attempt" }, { status: 400 });
    }

    const { data: caseRow } = await adminClient
      .from("cases")
      .select("title, image_url")
      .eq("id", attempt.case_id)
      .maybeSingle();

    const { data: hostProfile } = await adminClient
      .from("profiles")
      .select("full_name, email")
      .eq("user_id", attempt.user_id)
      .maybeSingle();

    const hostDisplayName =
      (typeof hostProfile?.full_name === "string" && hostProfile.full_name.trim()) ||
      (typeof hostProfile?.email === "string" && hostProfile.email.trim()) ||
      "Host";

    const alreadyCollaborator = await isCollaborator(adminClient, attempt.id, auth.user.id);

    const preview: AttemptCollaborationPreview = {
      attemptId: attempt.id,
      title: attempt.title,
      completionStatus: completionStatusOf(attempt.completion_status),
      createdAt: attempt.created_at,
      caseTitle: caseRow?.title ?? "Case",
      caseImageUrl: caseRow?.image_url ?? null,
      hostDisplayName,
      alreadyCollaborator,
    };

    return NextResponse.json({ preview });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
