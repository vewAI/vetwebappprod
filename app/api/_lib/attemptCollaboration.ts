import type { SupabaseClient } from "@supabase/supabase-js";
import {
  generateCollaborationCode,
  normalizeCollaborationCode,
} from "@/features/attempts/utils/collaborationCode";

export async function allocateUniqueCollaborationCode(
  supabase: SupabaseClient,
  maxAttempts = 12,
): Promise<string> {
  for (let i = 0; i < maxAttempts; i += 1) {
    const code = generateCollaborationCode();
    const { data, error } = await supabase
      .from("attempts")
      .select("id")
      .eq("collaboration_code", code)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return code;
  }
  throw new Error("Failed to allocate a unique collaboration code");
}

export async function findOpenAttemptByCode(
  supabase: SupabaseClient,
  rawCode: string,
): Promise<{
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  completion_status: string;
  case_id: string;
} | null> {
  const code = normalizeCollaborationCode(rawCode);
  if (!code) return null;

  const { data, error } = await supabase
    .from("attempts")
    .select("id, user_id, title, created_at, completion_status, case_id, collaboration_open, collaboration_code")
    .eq("collaboration_code", code)
    .eq("collaboration_open", true)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    id: data.id,
    user_id: data.user_id,
    title: data.title ?? "",
    created_at: data.created_at,
    completion_status: data.completion_status ?? "in_progress",
    case_id: data.case_id,
  };
}

export function completionStatusOf(
  value: string | null | undefined,
): "in_progress" | "completed" | "abandoned" {
  if (value === "completed") return "completed";
  if (value === "abandoned") return "abandoned";
  return "in_progress";
}

export async function countCollaborators(
  supabase: SupabaseClient,
  attemptId: string,
): Promise<number> {
  // Prefer a plain select — head/count-only requests can fail with empty messages
  // on some PostgREST setups and incorrectly fail the close response.
  const { data, error } = await supabase
    .from("attempt_collaborators")
    .select("user_id")
    .eq("attempt_id", attemptId);
  if (error) {
    console.error("countCollaborators failed", error);
    throw new Error(error.message || "Failed to count collaborators");
  }
  return data?.length ?? 0;
}

export async function isCollaborator(
  supabase: SupabaseClient,
  attemptId: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("attempt_collaborators")
    .select("user_id")
    .eq("attempt_id", attemptId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}
