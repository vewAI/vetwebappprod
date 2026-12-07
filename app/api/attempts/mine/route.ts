import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { transformAttemptSummary } from "@/features/attempts/mappers/attempt-mappers";
import type { AttemptSummary } from "@/features/attempts/models/attempt";

const ATTEMPT_SUMMARY_SELECT =
  "id, user_id, case_id, session_id, title, created_at, completed_at, completion_status, last_stage_index, time_spent_seconds, feedback_read_at, collaboration_open, cases (title, category, difficulty, image_url), case_sessions (id, friendly_name, year_group_id, year_groups(id, name))";
const ATTEMPT_SUMMARY_SELECT_FALLBACK =
  "id, user_id, case_id, session_id, title, created_at, completed_at, completion_status, last_stage_index, time_spent_seconds, feedback_read_at, collaboration_open, cases (title, category, difficulty, image_url), case_sessions (id, friendly_name, year_group_id)";

async function fetchSummaries(
  adminClient: NonNullable<ReturnType<typeof getSupabaseAdminClient>>,
  ids: string[],
) {
  if (ids.length === 0) return [] as any[];
  let { data, error } = await adminClient
    .from("attempts")
    .select(ATTEMPT_SUMMARY_SELECT)
    .in("id", ids)
    .order("created_at", { ascending: false });
  if (error) {
    const retry = await adminClient
      .from("attempts")
      .select(ATTEMPT_SUMMARY_SELECT_FALLBACK)
      .in("id", ids)
      .order("created_at", { ascending: false });
    data = retry.data as any;
    error = retry.error;
  }
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) return auth.error;

  const adminClient = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  try {
    const userId = auth.user.id;

    const { data: ownedRows, error: ownedError } = await adminClient
      .from("attempts")
      .select("id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (ownedError) {
      return NextResponse.json({ error: ownedError.message }, { status: 500 });
    }

    const { data: collabRows, error: collabError } = await adminClient
      .from("attempt_collaborators")
      .select("attempt_id")
      .eq("user_id", userId)
      .limit(200);
    if (collabError) {
      return NextResponse.json({ error: collabError.message }, { status: 500 });
    }

    const ownedIds = (ownedRows ?? []).map((r) => r.id as string);
    const collabIds = (collabRows ?? [])
      .map((r) => r.attempt_id as string)
      .filter((id) => !ownedIds.includes(id));

    const ownedSummaries = await fetchSummaries(adminClient, ownedIds);
    const collabSummaries = await fetchSummaries(adminClient, collabIds);

    const byId = new Map<string, AttemptSummary>();
    for (const row of ownedSummaries) {
      byId.set(row.id, transformAttemptSummary(row, { viewerRole: "owner" }));
    }
    for (const row of collabSummaries) {
      if (!byId.has(row.id)) {
        byId.set(row.id, transformAttemptSummary(row, { viewerRole: "collaborator" }));
      }
    }

    const attempts = [...byId.values()].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    return NextResponse.json({ attempts });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}
