import { supabase } from "@/lib/supabase";
import { buildAuthHeaders, getAccessToken } from "@/lib/auth-headers";
import { Attempt, AttemptMessage, AttemptFeedback, AttemptSummary } from "../models/attempt";
import { transformAttempt, transformAttemptSummary, transformFeedback, transformMessage } from "../mappers/attempt-mappers";

import { ATTEMPT_SUMMARY_SELECT, ATTEMPT_SUMMARY_SELECT_FALLBACK } from "./attemptSummarySelect";

async function selectAttemptSummaries(userId: string, caseId?: string) {
  let query = supabase.from("attempts").select(ATTEMPT_SUMMARY_SELECT).eq("user_id", userId);
  if (caseId) query = query.eq("case_id", caseId);
  let { data, error } = await query.order("created_at", { ascending: false }).limit(200);
  if (error) {
    let fallback = supabase.from("attempts").select(ATTEMPT_SUMMARY_SELECT_FALLBACK).eq("user_id", userId);
    if (caseId) fallback = fallback.eq("case_id", caseId);
    const retry = await fallback.order("created_at", { ascending: false }).limit(200);
    data = retry.data as any;
    error = retry.error;
  }
  return { data, error };
}

/** Own attempts plus group attempts the user joined; null when the API is unavailable. */
async function fetchUserAttemptsFromApi(caseId?: string): Promise<AttemptSummary[] | null> {
  try {
    const token = await getAccessToken();
    if (!token) return null;
    const headers = await buildAuthHeaders({ Accept: "application/json" }, token);
    const query = caseId ? `?caseId=${encodeURIComponent(caseId)}` : "";
    const res = await fetch(`/api/attempts${query}`, { headers, cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { attempts?: AttemptSummary[] };
    return Array.isArray(json.attempts) ? json.attempts : null;
  } catch {
    return null;
  }
}

// Get all attempts for the current user, including group attempts they joined
export async function getUserAttempts(): Promise<AttemptSummary[]> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return [];

    const viaApi = await fetchUserAttemptsFromApi();
    if (viaApi) return viaApi;

    const { data, error } = await selectAttemptSummaries(user.id);

    if (error) {
      console.error("Error fetching attempts:", error);
      return [];
    }

    return (data ?? []).map(transformAttemptSummary);
  } catch (error) {
    console.error("Unexpected error fetching attempts:", error);
    return [];
  }
}

// Get attempts for a specific case, including group attempts the user joined
export async function getAttemptsByCase(caseId: string): Promise<AttemptSummary[]> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return [];

    const viaApi = await fetchUserAttemptsFromApi(caseId);
    if (viaApi) return viaApi;

    const { data, error } = await selectAttemptSummaries(user.id, caseId);

    if (error) {
      console.error("Error fetching attempts for case:", error);
      return [];
    }

    return (data ?? []).map(transformAttemptSummary);
  } catch (error) {
    console.error("Unexpected error fetching attempts for case:", error);
    return [];
  }
}

// Get a specific attempt with all messages and feedback
export async function getAttemptById(attemptId: string): Promise<{
  attempt: Attempt | null;
  messages: AttemptMessage[];
  feedback: AttemptFeedback[];
}> {
  // Get attempt
  const { data: attemptData, error: attemptError } = await supabase.from("attempts").select("*").eq("id", attemptId).single();

  if (attemptError || !attemptData) {
    console.error("Error fetching attempt:", attemptError);
    return { attempt: null, messages: [], feedback: [] };
  }

  // Get messages
  const { data: messagesData, error: messagesError } = await supabase
    .from("attempt_messages")
    .select("*")
    .eq("attempt_id", attemptId)
    .order("timestamp", { ascending: true })
    .limit(1000);

  if (messagesError) {
    console.error("Error fetching messages:", messagesError);
  }

  // Get feedback
  const { data: feedbackData, error: feedbackError } = await supabase
    .from("attempt_feedback")
    .select("*")
    .eq("attempt_id", attemptId)
    .order("stage_index", { ascending: true });

  if (feedbackError) {
    console.error("Error fetching feedback:", feedbackError);
  }

  return {
    attempt: transformAttempt(attemptData),
    messages: (messagesData || []).map(transformMessage),
    feedback: (feedbackData || []).map(transformFeedback),
  };
}

export async function getAttemptsByUserId(userId: string): Promise<Attempt[]> {
  const { data, error } = await supabase.from("attempts").select("*").eq("user_id", userId).order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching attempts:", error);
    return [];
  }

  return data.map(transformAttempt);
}

// Get followups for a given attempt
export async function getFollowupsForAttempt(attemptId: string): Promise<any[]> {
  try {
    const { data, error } = await supabase.from("followups").select("*").eq("attempt_id", attemptId).order("created_at", { ascending: true });

    if (error) {
      console.error("Error fetching followups:", error);
      return [];
    }
    return data || [];
  } catch (err) {
    console.error("Unexpected error fetching followups:", err);
    return [];
  }
}

/** Professor/admin: latest attempts on a case by anyone. */
export async function getCaseAttemptsForStaff(caseId: string): Promise<AttemptSummary[]> {
  const token = await getAccessToken();
  if (!token) return [];
  const headers = await buildAuthHeaders({ Accept: "application/json" }, token);
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}/attempts`, { headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || res.statusText);
  }
  const json = (await res.json()) as { attempts?: AttemptSummary[] };
  return json.attempts ?? [];
}
