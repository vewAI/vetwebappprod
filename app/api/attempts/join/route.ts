import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { consumeRateLimit } from "@/app/api/_lib/rateLimit";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { isValidJoinCode, normalizeJoinCode } from "@/features/attempts/utils/joinCode";

const UNIQUE_VIOLATION = "23505";

type JoinResponse = {
  attemptId: string;
  caseId: string;
  status: string;
  alreadyJoined: boolean;
  isOwner: boolean;
};

/**
 * Join a teammate's attempt with its 6-character group code. Idempotent:
 * owners and existing collaborators get `alreadyJoined: true`. The insert
 * uses the service-role client because collaborators have no INSERT policy.
 */
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  const userId = auth.user.id;

  // Codes are short: throttle guessing per account.
  if (!(await consumeRateLimit(`attempt-join:${userId}`, 20, 10 * 60 * 1000))) {
    return NextResponse.json(
      { error: "Too many join attempts. Wait a few minutes and try again." },
      { status: 429 },
    );
  }

  const body = (await req.json().catch(() => null)) as { code?: unknown } | null;
  const code = normalizeJoinCode(body?.code);
  if (!isValidJoinCode(code)) {
    return NextResponse.json(
      { error: "Enter the 6-character group code shown on your host's screen." },
      { status: 400 },
    );
  }

  const admin = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  try {
    const { data: attempt, error: lookupError } = await admin
      .from("attempts")
      .select("id, user_id, case_id, completion_status")
      .eq("join_code", code)
      .maybeSingle();

    if (lookupError) {
      return NextResponse.json({ error: "Could not check that code. Try again." }, { status: 500 });
    }
    if (!attempt) {
      return NextResponse.json(
        { error: `No group attempt uses the code ${code}. Check it with your host and try again.` },
        { status: 404 },
      );
    }

    const result: JoinResponse = {
      attemptId: attempt.id,
      caseId: attempt.case_id,
      status: attempt.completion_status ?? "in_progress",
      alreadyJoined: true,
      isOwner: attempt.user_id === userId,
    };
    if (result.isOwner) {
      return NextResponse.json(result);
    }

    const { data: existing, error: memberError } = await admin
      .from("attempt_collaborators")
      .select("attempt_id")
      .eq("attempt_id", attempt.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (memberError) {
      return NextResponse.json({ error: "Could not join this attempt. Try again." }, { status: 500 });
    }
    if (existing) {
      return NextResponse.json(result);
    }

    const { error: insertError } = await admin
      .from("attempt_collaborators")
      .insert({ attempt_id: attempt.id, user_id: userId });
    if (insertError && insertError.code !== UNIQUE_VIOLATION) {
      return NextResponse.json({ error: "Could not join this attempt. Try again." }, { status: 500 });
    }

    // A unique violation means a parallel request (double tap) joined first.
    return NextResponse.json({ ...result, alreadyJoined: Boolean(insertError) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
