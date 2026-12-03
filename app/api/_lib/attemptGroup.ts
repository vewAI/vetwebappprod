import type { SupabaseClient } from "@supabase/supabase-js";
import { generateJoinCode, isValidJoinCode } from "@/features/attempts/utils/joinCode";

/**
 * Server-side helpers for group attempts. Call them with the service-role
 * client only after the route has authenticated the user. Every helper
 * degrades to "no group" (empty list / false / null) when the
 * db/add_group_attempt_sharing.sql migration has not been applied yet.
 */

export type AttemptCollaborator = {
  userId: string;
  name: string;
  joinedAt: string;
};

const UNIQUE_VIOLATION = "23505";
const MAX_SHARED_ATTEMPTS = 200;

export async function isAttemptCollaborator(
  admin: SupabaseClient,
  attemptId: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("attempt_collaborators")
    .select("attempt_id")
    .eq("attempt_id", attemptId)
    .eq("user_id", userId)
    .maybeSingle();
  return !error && Boolean(data);
}

/** Attempts the user joined as a collaborator, most recently joined first. */
export async function listCollaboratedAttemptIds(admin: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await admin
    .from("attempt_collaborators")
    .select("attempt_id")
    .eq("user_id", userId)
    .order("joined_at", { ascending: false })
    .limit(MAX_SHARED_ATTEMPTS);
  if (error || !Array.isArray(data)) return [];
  return data
    .map((row: { attempt_id?: unknown }) => row.attempt_id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

export async function countCollaboratorsByAttempt(
  admin: SupabaseClient,
  attemptIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (attemptIds.length === 0) return counts;
  const { data, error } = await admin
    .from("attempt_collaborators")
    .select("attempt_id")
    .in("attempt_id", attemptIds);
  if (error || !Array.isArray(data)) return counts;
  for (const row of data as Array<{ attempt_id?: unknown }>) {
    if (typeof row.attempt_id !== "string") continue;
    counts.set(row.attempt_id, (counts.get(row.attempt_id) ?? 0) + 1);
  }
  return counts;
}

function displayName(profile: { full_name?: unknown; email?: unknown } | undefined): string {
  const fullName = typeof profile?.full_name === "string" ? profile.full_name.trim() : "";
  if (fullName) return fullName;
  // Teammates see each other's name, not a full email address.
  const email = typeof profile?.email === "string" ? profile.email.trim() : "";
  const localPart = email.split("@")[0];
  return localPart || "Teammate";
}

export async function listAttemptCollaborators(
  admin: SupabaseClient,
  attemptId: string,
): Promise<AttemptCollaborator[]> {
  const { data, error } = await admin
    .from("attempt_collaborators")
    .select("user_id, joined_at")
    .eq("attempt_id", attemptId)
    .order("joined_at", { ascending: true });
  if (error || !Array.isArray(data) || data.length === 0) return [];

  const rows = data as Array<{ user_id: string; joined_at: string }>;
  const names = await loadDisplayNames(admin, rows.map((row) => row.user_id));
  return rows.map((row) => ({
    userId: row.user_id,
    name: names.get(row.user_id) ?? "Teammate",
    joinedAt: row.joined_at,
  }));
}

export async function loadDisplayNames(admin: SupabaseClient, userIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;
  const { data } = await admin.from("profiles").select("user_id, full_name, email").in("user_id", userIds);
  for (const profile of (data ?? []) as Array<{ user_id?: string; full_name?: unknown; email?: unknown }>) {
    if (profile.user_id) names.set(profile.user_id, displayName(profile));
  }
  return names;
}

/**
 * Return the attempt's join code, assigning one to attempts created before
 * the migration (the insert trigger covers new attempts). Returns null when
 * the column does not exist yet.
 */
export async function ensureAttemptJoinCode(
  admin: SupabaseClient,
  attemptId: string,
  currentCode?: string | null,
): Promise<string | null> {
  if (currentCode && isValidJoinCode(currentCode)) return currentCode;

  for (let i = 0; i < 5; i++) {
    const { data, error } = await admin
      .from("attempts")
      .update({ join_code: generateJoinCode() })
      .eq("id", attemptId)
      .is("join_code", null)
      .select("join_code")
      .maybeSingle();

    if (error) {
      if (error.code === UNIQUE_VIOLATION) continue;
      return null;
    }
    if (data?.join_code) return data.join_code as string;

    // Nothing updated: another request assigned a code first.
    const { data: row } = await admin.from("attempts").select("join_code").eq("id", attemptId).maybeSingle();
    return typeof row?.join_code === "string" ? row.join_code : null;
  }
  return null;
}
