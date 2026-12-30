import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess } from "@/app/api/_lib/authorization";
import { consumeRateLimit } from "@/app/api/_lib/rateLimit";
import { loadStudentCaseAttemptQuota } from "@/app/api/_lib/attemptQuota";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  hasGeneratedAttemptFeedback,
  isAttemptLimitExemptRole,
} from "@/features/attempts/utils/attemptLimit";
import {
  generateLiveFeedbackReport,
  MAX_TRANSCRIPT_ENTRIES,
  normalizeTranscriptEntry,
  type RawTranscriptEntry,
  type TranscriptEntry,
} from "@/features/live/services/liveFeedbackGenerator";

export const maxDuration = 60;

/**
 * Generates (or regenerates, for staff) overall AI feedback for a saved attempt
 * directly from its persisted `attempt_messages` transcript.
 *
 * Accessible to the attempt owner, checked-in group collaborators, professors,
 * and admins. For students, enforces the one-feedback-per-case rule (returns
 * existing feedback without spending extra tokens if already generated on this
 * attempt, and blocks generation if feedback was already generated on another
 * attempt for the same case).
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ attemptId: string }> },
) {
  const { attemptId } = await context.params;
  const auth = await requireUser(request as Request);
  if ("error" in auth) {
    return auth.error;
  }

  if (!attemptId) {
    return NextResponse.json({ error: "attemptId required" }, { status: 400 });
  }

  if (!(await consumeRateLimit(`attempt-feedback-generate:${auth.user.id}`, 3, 60_000))) {
    return NextResponse.json({ error: "Too many feedback requests. Please wait a minute and try again." }, { status: 429 });
  }

  const adminClient = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  try {
    const access = await authorizeAttemptAccess(adminClient, attemptId, auth.user.id, auth.role, {
      allowProfessorRead: true,
      allowCollaboratorRead: true,
    });
    if (access.error) {
      return NextResponse.json({ error: "Failed to verify permissions" }, { status: 500 });
    }
    if (access.notFound) {
      return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
    }
    if (!access.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: attemptRow, error: attemptError } = await adminClient
      .from("attempts")
      .select("id, user_id, case_id, session_id, completion_status, completed_at, overall_feedback")
      .eq("id", attemptId)
      .maybeSingle();

    if (attemptError || !attemptRow) {
      return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
    }

    const isStaff = isAttemptLimitExemptRole(auth.role);
    const alreadyHasFeedback = hasGeneratedAttemptFeedback(attemptRow);

    if (!isStaff && alreadyHasFeedback) {
      return NextResponse.json({
        feedback: String(attemptRow.overall_feedback ?? ""),
        feedbackGenerated: false,
        alreadyGenerated: true,
        completionStatus: attemptRow.completion_status ?? "completed",
        completedAt: attemptRow.completed_at ?? null,
      });
    }

    if (!isStaff) {
      const priorQuota = await loadStudentCaseAttemptQuota({
        supabase: adminClient,
        adminSupabase: adminClient,
        userId: auth.user.id,
        role: auth.role,
        caseId: attemptRow.case_id,
        sessionId: (attemptRow as { session_id?: string | null }).session_id ?? null,
        excludeAttemptId: attemptRow.id,
      });
      if (!priorQuota.error && priorQuota.hasCompletedWithFeedback) {
        return NextResponse.json(
          {
            error:
              "Feedback has already been generated on another attempt for this case. Each student can receive feedback once per case.",
            code: "FEEDBACK_ALREADY_GENERATED",
          },
          { status: 403 },
        );
      }
    }

    const { data: rawMessages, error: messagesError } = await adminClient
      .from("attempt_messages")
      .select("id, role, content, timestamp, stage_index, display_role, persona_role_key")
      .eq("attempt_id", attemptId)
      .order("timestamp", { ascending: true })
      .limit(MAX_TRANSCRIPT_ENTRIES);

    if (messagesError) {
      return NextResponse.json({ error: "Failed to load saved conversation." }, { status: 500 });
    }

    const entries: TranscriptEntry[] = [];
    const messageList = Array.isArray(rawMessages) ? rawMessages : [];
    for (let i = 0; i < messageList.length; i += 1) {
      const normalized = normalizeTranscriptEntry(messageList[i] as RawTranscriptEntry, i);
      if (normalized) entries.push(normalized);
    }

    if (entries.length === 0) {
      return NextResponse.json(
        {
          error:
            "No saved conversation messages were found for this attempt, so feedback cannot be generated.",
        },
        { status: 400 },
      );
    }

    let caseRow: Record<string, unknown> | null = null;
    try {
      const { data } = await adminClient
        .from("cases")
        .select("*")
        .eq("id", attemptRow.case_id)
        .maybeSingle();
      if (data) caseRow = data as Record<string, unknown>;
    } catch (caseErr) {
      console.warn("Could not fetch case row for attempt feedback generation:", caseErr);
    }

    const result = await generateLiveFeedbackReport({
      entries,
      caseRow,
    });

    if (!result.feedbackGenerated) {
      return NextResponse.json(
        {
          error: "Unable to generate feedback right now. Your conversation is still saved — please try again shortly.",
          feedback: result.feedback,
          feedbackGenerated: false,
        },
        { status: 503 },
      );
    }

    const completedAt =
      typeof attemptRow.completed_at === "string" && attemptRow.completed_at
        ? attemptRow.completed_at
        : new Date().toISOString();

    const { error: saveError } = await adminClient
      .from("attempts")
      .update({
        overall_feedback: result.feedback,
        completion_status: "completed",
        completed_at: completedAt,
      })
      .eq("id", attemptId);

    if (saveError) {
      return NextResponse.json(
        { error: "Feedback was generated but could not be saved. Please try again." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      feedback: result.feedback,
      feedbackGenerated: true,
      alreadyGenerated: false,
      completionStatus: "completed",
      completedAt,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Failed to generate feedback" }, { status: 500 });
  }
}
