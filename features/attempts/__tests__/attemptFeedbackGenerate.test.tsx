import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./helpers/fakeSupabase";

const { requireUserMock, generateLiveFeedbackReportMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  generateLiveFeedbackReportMock: vi.fn(),
}));

vi.mock("@/app/api/_lib/auth", () => ({ requireUser: requireUserMock }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => null }));
vi.mock("@/app/api/_lib/rateLimit", () => ({ consumeRateLimit: async () => true }));
vi.mock("@/features/live/services/liveFeedbackGenerator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/live/services/liveFeedbackGenerator")>();
  return {
    ...actual,
    generateLiveFeedbackReport: generateLiveFeedbackReportMock,
  };
});

import { POST as generateAttemptFeedback } from "@/app/api/attempts/[attemptId]/feedback/generate/route";
import { AttemptFeedbackTab } from "@/features/attempts/components/attempt-feedback-tab";
import type { Attempt } from "@/features/attempts/models/attempt";

const HOST = "host-user";
const TEAMMATE = "teammate-user";
const STRANGER = "stranger-user";
const PROFESSOR = "prof-user";

function seedDb() {
  return fakeSupabase({
    attempts: [
      {
        id: "att-1",
        user_id: HOST,
        case_id: "case-1",
        session_id: null,
        completion_status: "completed",
        completed_at: null,
        overall_feedback: null,
      },
      {
        id: "att-empty",
        user_id: HOST,
        case_id: "case-1",
        session_id: null,
        completion_status: "completed",
        completed_at: null,
        overall_feedback: null,
      },
    ],
    attempt_messages: [
      {
        id: "m1",
        attempt_id: "att-1",
        role: "user",
        content: "Can we check her temperature and heart rate?",
        timestamp: "2026-12-30T10:01:00Z",
        stage_index: 0,
        display_role: "Student",
      },
      {
        id: "m2",
        attempt_id: "att-1",
        role: "assistant",
        content: "Temperature is 38.2 C and heart rate is 40 bpm.",
        timestamp: "2026-12-30T10:01:15Z",
        stage_index: 0,
        display_role: "Nurse",
      },
    ],
    attempt_collaborators: [
      { attempt_id: "att-1", user_id: TEAMMATE, joined_at: "2026-12-30T10:00:30Z" },
    ],
    cases: [
      { id: "case-1", title: "Peggy", species: "Equine" },
    ],
  });
}

function signIn(userId: string, db: ReturnType<typeof fakeSupabase>, role = "student") {
  requireUserMock.mockResolvedValue({
    user: { id: userId },
    role,
    supabase: db.client,
    adminSupabase: db.client,
  });
}

const postReq = (attemptId: string) =>
  new NextRequest(`http://localhost/api/attempts/${attemptId}/feedback/generate`, {
    method: "POST",
    headers: { Authorization: "Bearer token" },
  });
const params = (attemptId: string) => ({ params: Promise.resolve({ attemptId }) });

describe("POST /api/attempts/[attemptId]/feedback/generate", () => {
  beforeEach(() => {
    requireUserMock.mockReset();
    generateLiveFeedbackReportMock.mockReset();
    generateLiveFeedbackReportMock.mockResolvedValue({
      feedback: "<h3>Clinical Feedback</h3><p>Strong history taking.</p>",
      feedbackGenerated: true,
    });
  });

  it("generates and persists feedback from saved attempt_messages for the owner", async () => {
    const db = seedDb();
    signIn(HOST, db, "student");

    const res = await generateAttemptFeedback(postReq("att-1"), params("att-1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      feedback: "<h3>Clinical Feedback</h3><p>Strong history taking.</p>",
      feedbackGenerated: true,
      alreadyGenerated: false,
      completionStatus: "completed",
    });
    expect(generateLiveFeedbackReportMock).toHaveBeenCalledTimes(1);
    expect(db.tables.attempts[0].overall_feedback).toBe("<h3>Clinical Feedback</h3><p>Strong history taking.</p>");
    expect(db.tables.attempts[0].completion_status).toBe("completed");
    expect(typeof db.tables.attempts[0].completed_at).toBe("string");
  });

  it("lets a checked-in group collaborator generate missing feedback and returns cached feedback without re-calling Gemini", async () => {
    const db = seedDb();
    signIn(TEAMMATE, db, "student");

    const first = await generateAttemptFeedback(postReq("att-1"), params("att-1"));
    expect(first.status).toBe(200);
    expect(generateLiveFeedbackReportMock).toHaveBeenCalledTimes(1);

    // Second request by student returns existing feedback with zero extra LLM calls
    const second = await generateAttemptFeedback(postReq("att-1"), params("att-1"));
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.alreadyGenerated).toBe(true);
    expect(secondBody.feedbackGenerated).toBe(false);
    expect(secondBody.feedback).toBe("<h3>Clinical Feedback</h3><p>Strong history taking.</p>");
    expect(generateLiveFeedbackReportMock).toHaveBeenCalledTimes(1);
  });

  it("blocks a student from generating feedback on a second attempt if feedback already exists on another attempt for the same case", async () => {
    const db = seedDb();
    db.tables.attempts.push({
      id: "att-2",
      user_id: TEAMMATE,
      case_id: "case-1",
      session_id: null,
      completion_status: "completed",
      completed_at: "2026-12-30T10:30:00Z",
      overall_feedback: null,
    });
    db.tables.attempts[0].overall_feedback = "<h3>Existing Group Feedback</h3><p>Great work.</p>";
    db.tables.attempt_messages.push({
      id: "m3",
      attempt_id: "att-2",
      role: "user",
      content: "Second try question",
      timestamp: "2026-12-30T10:25:00Z",
      stage_index: 0,
    });
    signIn(TEAMMATE, db, "student");

    const res = await generateAttemptFeedback(postReq("att-2"), params("att-2"));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("FEEDBACK_ALREADY_GENERATED");
    expect(generateLiveFeedbackReportMock).not.toHaveBeenCalled();
  });

  it("allows staff (professor/admin) to regenerate feedback even when feedback already exists", async () => {
    const db = seedDb();
    db.tables.attempts[0].overall_feedback = "<p>Old feedback</p>";
    signIn(PROFESSOR, db, "professor");

    const res = await generateAttemptFeedback(postReq("att-1"), params("att-1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.feedbackGenerated).toBe(true);
    expect(generateLiveFeedbackReportMock).toHaveBeenCalledTimes(1);
  });

  it("returns 400 when an attempt has no saved conversation messages", async () => {
    const db = seedDb();
    signIn(HOST, db, "student");

    const res = await generateAttemptFeedback(postReq("att-empty"), params("att-empty"));
    expect(res.status).toBe(400);
    expect(generateLiveFeedbackReportMock).not.toHaveBeenCalled();
  });

  it("returns 403 for an unrelated student", async () => {
    const db = seedDb();
    signIn(STRANGER, db, "student");

    const res = await generateAttemptFeedback(postReq("att-1"), params("att-1"));
    expect(res.status).toBe(403);
    expect(generateLiveFeedbackReportMock).not.toHaveBeenCalled();
  });
});

describe("AttemptFeedbackTab UI", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  const baseAttempt: Attempt = {
    id: "att-1",
    userId: HOST,
    caseId: "case-1",
    title: "Live — Peggy",
    createdAt: "2026-12-30T10:00:00Z",
    completionStatus: "completed",
    lastStageIndex: 3,
    timeSpentSeconds: 180,
  };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
  });

  it("shows only Overall Assessment without the confusing empty Stage Feedback box on Live attempts", async () => {
    await act(async () => {
      root!.render(
        <AttemptFeedbackTab
          attempt={{ ...baseAttempt, overallFeedback: "<p>Great clinical reasoning.</p>" }}
          feedback={[]}
          stages={[]}
        />,
      );
    });

    expect(container.textContent).toContain("Overall Assessment");
    expect(container.textContent).toContain("Great clinical reasoning.");
    expect(container.textContent).not.toContain("No Stage Feedback Available");
    expect(container.textContent).not.toContain("Stage Feedback");
  });

  it("renders a Generate Feedback button when saved conversation has no overall feedback yet", async () => {
    const onGenerate = vi.fn();
    await act(async () => {
      root!.render(
        <AttemptFeedbackTab
          attempt={baseAttempt}
          feedback={[]}
          stages={[]}
          canGenerateFeedback={true}
          onGenerateFeedback={onGenerate}
        />,
      );
    });

    expect(container.textContent).not.toContain("No Stage Feedback Available");
    const btn = container.querySelector('[data-testid="attempt-generate-feedback-btn"]') as HTMLButtonElement | null;
    expect(btn?.textContent).toContain("Generate Feedback");

    await act(async () => {
      btn?.click();
    });
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it("still shows legacy Stage Feedback when per-stage rows are present", async () => {
    await act(async () => {
      root!.render(
        <AttemptFeedbackTab
          attempt={baseAttempt}
          feedback={[
            {
              id: "sf-1",
              attemptId: "att-1",
              stageIndex: 0,
              feedbackContent: "<p>Solid history stage</p>",
              createdAt: "2026-12-30T10:05:00Z",
            },
          ]}
          stages={[{ title: "History" } as never]}
        />,
      );
    });

    expect(container.textContent).toContain("Stage Feedback");
    expect(container.textContent).toContain("Solid history stage");
    expect(container.textContent).not.toContain("No Feedback Available");
  });
});
