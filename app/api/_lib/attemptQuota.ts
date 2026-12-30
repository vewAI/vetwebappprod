import type { SupabaseClient } from "@supabase/supabase-js";
import { listCollaboratedAttemptIds } from "./attemptGroup";
import {
  computeAttemptLimitStatus,
  hasGeneratedAttemptFeedback,
  resolveEffectiveMaxAttempts,
  type AttemptLimitStatus,
} from "@/features/attempts/utils/attemptLimit";

type AttemptQuotaRow = {
  id: string;
  case_id?: string | null;
  completion_status?: string | null;
  overall_feedback?: string | null;
  session_id?: string | null;
};

export type StudentCaseQuotaResult = {
  maxAttempts: number | null;
  scopeBySession: boolean;
  attemptsUsed: number;
  hasOwnedInProgress: boolean;
  hasCompletedWithFeedback: boolean;
  status: AttemptLimitStatus;
  error: string | null;
};

export async function resolveSessionMaxAttempts(params: {
  supabase?: SupabaseClient;
  adminSupabase?: SupabaseClient;
  role?: string | null;
  sessionId?: string | null;
}): Promise<{ maxAttempts: number | null; scopeBySession: boolean }> {
  let sessionAttemptLimit: number | null = null;
  if (params.sessionId) {
    try {
      const client = params.adminSupabase ?? params.supabase;
      if (client) {
        const { data: sessionRow } = await client
          .from("case_sessions")
          .select("attempt_limit_per_student")
          .eq("id", params.sessionId)
          .maybeSingle();
        const rawLimit = (sessionRow as { attempt_limit_per_student?: number | null } | null)
          ?.attempt_limit_per_student;
        if (typeof rawLimit === "number" && Number.isInteger(rawLimit) && rawLimit > 0) {
          sessionAttemptLimit = rawLimit;
        }
      }
    } catch {
      // Fallback cleanly to default student cap when session lookup is unavailable.
    }
  }
  return {
    maxAttempts: resolveEffectiveMaxAttempts({
      role: params.role,
      sessionAttemptLimit,
    }),
    scopeBySession: Boolean(params.sessionId && sessionAttemptLimit !== null),
  };
}

/**
 * Counts a user's attempts for a case across BOTH attempts they own AND group
 * attempts they checked into via QR / join code (`attempt_collaborators`).
 * Also detects whether any of those attempts already generated feedback, which
 * immediately drops remaining attempts for students to 0.
 */
export async function loadStudentCaseAttemptQuota(params: {
  supabase?: SupabaseClient;
  adminSupabase?: SupabaseClient;
  userId: string;
  role?: string | null;
  caseId: string;
  sessionId?: string | null;
  /** Optional attempt ID to exclude (e.g. an attempt currently being joined). */
  excludeAttemptId?: string | null;
}): Promise<StudentCaseQuotaResult> {
  const { maxAttempts, scopeBySession } = await resolveSessionMaxAttempts({
    supabase: params.supabase,
    adminSupabase: params.adminSupabase,
    role: params.role,
    sessionId: params.sessionId,
  });

  const ownedClient = params.supabase ?? params.adminSupabase;
  if (!ownedClient) {
    const status = computeAttemptLimitStatus({
      attemptsUsed: 0,
      maxAttempts,
      hasCompletedWithFeedback: false,
    });
    return {
      maxAttempts,
      scopeBySession,
      attemptsUsed: 0,
      hasOwnedInProgress: false,
      hasCompletedWithFeedback: false,
      status,
      error: null,
    };
  }

  try {
    let ownedQuery = ownedClient
      .from("attempts")
      .select("id, completion_status, overall_feedback, session_id")
      .eq("case_id", params.caseId)
      .eq("user_id", params.userId);
    if (scopeBySession && params.sessionId) {
      ownedQuery = ownedQuery.eq("session_id", params.sessionId);
    }

    const { data: ownedData, error: ownedError } = await ownedQuery;
    if (ownedError) {
      const status = computeAttemptLimitStatus({
        attemptsUsed: 0,
        maxAttempts,
        hasCompletedWithFeedback: false,
      });
      return {
        maxAttempts,
        scopeBySession,
        attemptsUsed: 0,
        hasOwnedInProgress: false,
        hasCompletedWithFeedback: false,
        status,
        error: ownedError.message,
      };
    }

    const ownedRows = (Array.isArray(ownedData) ? ownedData : []) as AttemptQuotaRow[];
    const byId = new Map<string, AttemptQuotaRow>();
    let hasOwnedInProgress = false;

    for (const row of ownedRows) {
      if (!row?.id || row.id === params.excludeAttemptId) continue;
      byId.set(row.id, row);
      if (row.completion_status === "in_progress") {
        hasOwnedInProgress = true;
      }
    }

    // Include group attempts where the student checked in via QR code or join code.
    // Degrades gracefully when adminSupabase or the attempt_collaborators table is unavailable.
    if (params.adminSupabase) {
      try {
        const collaboratedIds = (await listCollaboratedAttemptIds(params.adminSupabase, params.userId)).filter(
          (id) => id !== params.excludeAttemptId && !byId.has(id),
        );
        if (collaboratedIds.length > 0) {
          let sharedQuery = params.adminSupabase
            .from("attempts")
            .select("id, case_id, completion_status, overall_feedback, session_id")
            .in("id", collaboratedIds)
            .eq("case_id", params.caseId);
          if (scopeBySession && params.sessionId) {
            sharedQuery = sharedQuery.eq("session_id", params.sessionId);
          }
          const { data: sharedData, error: sharedError } = await sharedQuery;
          if (!sharedError && Array.isArray(sharedData)) {
            for (const row of sharedData as AttemptQuotaRow[]) {
              if (!row?.id || row.id === params.excludeAttemptId) continue;
              if (row.case_id && row.case_id !== params.caseId) continue;
              byId.set(row.id, row);
            }
          }
        }
      } catch {
        // Ignore group lookup failures when the group migration isn't present.
      }
    }

    const allRows = [...byId.values()];
    const attemptsUsed = allRows.length;
    const hasCompletedWithFeedback = allRows.some((row) => hasGeneratedAttemptFeedback(row));
    const status = computeAttemptLimitStatus({
      attemptsUsed,
      maxAttempts,
      hasCompletedWithFeedback,
    });

    return {
      maxAttempts,
      scopeBySession,
      attemptsUsed,
      hasOwnedInProgress,
      hasCompletedWithFeedback,
      status,
      error: null,
    };
  } catch (err: unknown) {
    const status = computeAttemptLimitStatus({
      attemptsUsed: 0,
      maxAttempts,
      hasCompletedWithFeedback: false,
    });
    return {
      maxAttempts,
      scopeBySession,
      attemptsUsed: 0,
      hasOwnedInProgress: false,
      hasCompletedWithFeedback: false,
      status,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
