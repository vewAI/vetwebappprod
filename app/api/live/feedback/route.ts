import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess } from "@/app/api/_lib/authorization";
import { consumeRateLimit } from "@/app/api/_lib/rateLimit";
import {
  generateLiveFeedbackReport,
  MAX_TRANSCRIPT_ENTRIES,
  normalizeRevealedFindings,
  normalizeTranscriptEntry,
  type RawTranscriptEntry,
  type TranscriptEntry,
} from "@/features/live/services/liveFeedbackGenerator";

// Feedback/LLM calls can take >10s; raise the Vercel function limit.
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const auth = await requireUser(request);
    if ("error" in auth) {
      return auth.error;
    }
    if (!(await consumeRateLimit(`live-feedback:${auth.user.id}`, 3, 60_000))) {
      return NextResponse.json({ error: "Too many feedback requests" }, { status: 429 });
    }
    const { supabase } = auth;
    const body = (await request.json()) as {
      caseId?: unknown;
      attemptId?: unknown;
      messages?: unknown;
      transcript?: unknown;
      revealedFindings?: unknown;
    };
    const caseId = typeof body.caseId === "string" && body.caseId.length <= 200 ? body.caseId : "";
    const attemptId =
      typeof body.attemptId === "string" && body.attemptId.length > 0 && body.attemptId.length <= 200
        ? body.attemptId
        : null;

    const rawEntries: unknown[] = Array.isArray(body.transcript)
      ? body.transcript
      : Array.isArray(body.messages)
        ? body.messages
        : [];

    if (!caseId || !attemptId || rawEntries.length === 0 || rawEntries.length > MAX_TRANSCRIPT_ENTRIES) {
      return NextResponse.json(
        { error: "Invalid feedback request: caseId, attemptId and 1-400 transcript entries are required" },
        { status: 400 },
      );
    }

    const entries: TranscriptEntry[] = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const raw = rawEntries[i];
      if (!raw || typeof raw !== "object") continue;
      const normalized = normalizeTranscriptEntry(raw as RawTranscriptEntry, i);
      if (normalized) entries.push(normalized);
    }
    const revealedFindings = normalizeRevealedFindings(body.revealedFindings);

    if (entries.length === 0) {
      return NextResponse.json({
        feedback:
          "<p>Session ended with no recorded interaction. Feedback requires at least one exchange.</p>",
        feedbackGenerated: false,
      });
    }

    // Ownership: the attempt must belong to the caller (or be admin) and match
    // the case. This endpoint triggers a billable LLM call, so it must not
    // accept arbitrary case/transcript payloads.
    const access = await authorizeAttemptAccess(
      auth.adminSupabase ?? supabase,
      attemptId,
      auth.user.id,
      auth.role,
    );
    if (access.error) {
      return NextResponse.json({ error: "Failed to verify permissions" }, { status: 500 });
    }
    if (access.notFound) {
      return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
    }
    if (!access.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (access.attempt?.case_id && access.attempt.case_id !== caseId) {
      return NextResponse.json({ error: "Attempt does not belong to this case" }, { status: 403 });
    }

    let caseRow: Record<string, unknown> | null = null;
    try {
      const { data, error } = await supabase
        .from("cases")
        .select("*")
        .eq("id", caseId)
        .maybeSingle();
      if (!error && data) caseRow = data as Record<string, unknown>;
    } catch (e) {
      console.warn("Could not fetch case row for live feedback:", e);
    }

    const result = await generateLiveFeedbackReport({
      entries,
      caseRow,
      revealedFindings,
    });

    // Persist generated feedback server-side immediately so remaining attempts
    // drop to 0 for the host and all checked-in group members even if the tab closes.
    if (result.feedbackGenerated && attemptId) {
      try {
        const writeClient = auth.adminSupabase ?? supabase;
        await writeClient
          .from("attempts")
          .update({
            completed_at: new Date().toISOString(),
            completion_status: "completed",
            overall_feedback: result.feedback,
          })
          .eq("id", attemptId);
      } catch (persistErr) {
        console.warn("Could not persist generated feedback server-side:", persistErr);
      }
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Error generating live feedback:", error);
    return NextResponse.json(
      {
        feedback: "<p>Unable to generate feedback at this time. Please try again later.</p>",
        error: "Failed to generate feedback",
      },
      { status: 500 },
    );
  }
}
