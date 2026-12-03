import type { SupabaseClient } from "@supabase/supabase-js";

export const ATTEMPT_SUMMARY_SELECT =
  "id, user_id, case_id, session_id, title, created_at, completed_at, completion_status, last_stage_index, time_spent_seconds, cases (title, category, difficulty, image_url), case_sessions (id, friendly_name, year_group_id, year_groups(id, name))";
export const ATTEMPT_SUMMARY_SELECT_FALLBACK =
  "id, user_id, case_id, session_id, title, created_at, completed_at, completion_status, last_stage_index, time_spent_seconds, cases (title, category, difficulty, image_url), case_sessions (id, friendly_name, year_group_id)";

export type AttemptSummaryFilter = { userId?: string; attemptIds?: string[]; caseId?: string };

type SummaryRowsResult = { data: Record<string, unknown>[]; error: { message: string } | null };

/**
 * Attempt summary rows for the given filter, newest first. Works with the
 * browser client (RLS applies) or the service-role client (the caller must
 * pass a userId or attemptIds filter it has already authorised).
 */
export async function selectAttemptSummaryRows(
  client: SupabaseClient,
  filter: AttemptSummaryFilter,
  limit = 200,
): Promise<SummaryRowsResult> {
  const run = async (columns: string): Promise<SummaryRowsResult> => {
    let query = client.from("attempts").select(columns);
    if (filter.userId) query = query.eq("user_id", filter.userId);
    if (filter.attemptIds) query = query.in("id", filter.attemptIds);
    if (filter.caseId) query = query.eq("case_id", filter.caseId);
    const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
    return { data: (data ?? []) as unknown as Record<string, unknown>[], error };
  };

  const primary = await run(ATTEMPT_SUMMARY_SELECT);
  if (!primary.error) return primary;
  return run(ATTEMPT_SUMMARY_SELECT_FALLBACK);
}
