// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { requireUserMock, routerPushMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  routerPushMock: vi.fn(),
}));

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: requireUserMock,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPushMock }),
}));

import { POST } from "@/app/api/live/session/route";
import {
  DEFAULT_STUDENT_MAX_ATTEMPTS_PER_CASE,
  computeAttemptLimitStatus,
  formatRemainingAttemptsBadge,
  getRestartConfirmationCopy,
  hasGeneratedAttemptFeedback,
  resolveEffectiveMaxAttempts,
} from "@/features/attempts/utils/attemptLimit";
import { ProgressSidebar } from "@/features/chat/components/progress-sidebar";
import { RestartCaseDialog } from "@/features/live/components/restart-case-dialog";
import { CompletionDialog } from "@/features/feedback/components/completion-dialog";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

function makeSessionRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/live/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeMockSupabase(
  initialAttempts: Array<Record<string, unknown>>,
  initialCollaborators: Array<{ attempt_id: string; user_id: string; joined_at?: string }> = [],
) {
  const attempts = [...initialAttempts];
  const collaborators = [...initialCollaborators];
  let insertCounter = attempts.length;
  const insertSpy = vi.fn();

  const from = vi.fn((table: string) => {
    const filters: Array<["eq" | "in", string, unknown]> = [];
    let isInsert = false;
    let insertRow: Record<string, unknown> | null = null;

    const matchRows = () => {
      const source =
        table === "attempts"
          ? attempts
          : table === "attempt_collaborators"
            ? collaborators
            : [];
      return source.filter((row) =>
        filters.every(([op, col, val]) =>
          op === "eq" ? row[col] === val : (val as unknown[]).includes(row[col]),
        ),
      );
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push(["eq", col, val]);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push(["in", col, vals]);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      insert: (row: Record<string, unknown>) => {
        isInsert = true;
        insertRow = { id: `attempt-${++insertCounter}`, ...row };
        insertSpy(insertRow);
        attempts.push(insertRow);
        return builder;
      },
      maybeSingle: async () => {
        const rows = matchRows();
        return { data: rows[0] ?? null, error: null };
      },
      single: async () => {
        if (isInsert && insertRow) {
          return { data: insertRow, error: null };
        }
        const rows = matchRows();
        return { data: rows[0] ?? null, error: null };
      },
      then: (
        resolve: (value: { data: unknown; error: null }) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => Promise.resolve({ data: matchRows(), error: null }).then(resolve, reject),
    };
    return builder;
  });

  return {
    client: { from },
    attempts,
    collaborators,
    insertSpy,
  };
}

const sampleCase: Case = {
  id: "case-peggy",
  title: "Peggy — Coughing Horse",
  description: "Equine cough case",
  species: "Equine",
  condition: "Respiratory",
  category: "Equine Medicine",
  difficulty: "Medium",
  estimatedTime: 25,
  imageUrl: "",
};

const sampleStages: Stage[] = [
  {
    id: "stage-1",
    title: "History Taking",
    description: "Collect history",
    completed: false,
    role: "Owner",
    roleInfoKey: "owner_background",
    feedbackPromptKey: "get_history_feedback_prompt",
    stagePrompt: "",
  },
];

describe("attempt limit rules & server enforcement", () => {
  beforeEach(() => {
    requireUserMock.mockReset();
    routerPushMock.mockReset();
  });

  it("caps students at 2 attempts by default and leaves professors/admins unlimited", () => {
    expect(DEFAULT_STUDENT_MAX_ATTEMPTS_PER_CASE).toBe(2);
    expect(resolveEffectiveMaxAttempts({ role: "student" })).toBe(2);
    expect(resolveEffectiveMaxAttempts({ role: "student", sessionAttemptLimit: 3 })).toBe(3);
    expect(resolveEffectiveMaxAttempts({ role: "professor" })).toBeNull();
    expect(resolveEffectiveMaxAttempts({ role: "admin" })).toBeNull();

    expect(computeAttemptLimitStatus({ attemptsUsed: 1, maxAttempts: 2 })).toMatchObject({
      attemptsRemaining: 1,
      canRestart: true,
      isFinalAttempt: false,
      isNextAttemptFinal: true,
    });
    expect(computeAttemptLimitStatus({ attemptsUsed: 2, maxAttempts: 2 })).toMatchObject({
      attemptsRemaining: 0,
      canRestart: false,
      isFinalAttempt: true,
      hasReachedLimit: true,
    });
    expect(formatRemainingAttemptsBadge(1)).toBe("1 attempt left");
    expect(formatRemainingAttemptsBadge(0)).toBe("0 attempts left");
    expect(formatRemainingAttemptsBadge(null)).toBeNull();

    const firstRestartCopy = getRestartConfirmationCopy({ attemptsUsed: 1, maxAttempts: 2 });
    expect(firstRestartCopy.canConfirm).toBe(true);
    expect(firstRestartCopy.message).toContain("Are you sure you want to restart the case?");
    expect(firstRestartCopy.message).toContain("current progress will be lost");
    expect(firstRestartCopy.warning).toContain("final attempt");
    expect(firstRestartCopy.warning).toContain("No more attempts are possible after this one");

    const finalAttemptCopy = getRestartConfirmationCopy({ attemptsUsed: 2, maxAttempts: 2 });
    expect(finalAttemptCopy.canConfirm).toBe(false);
    expect(finalAttemptCopy.confirmLabel).toBeNull();
    expect(finalAttemptCopy.message).toContain("final attempt (2 of 2)");
    expect(finalAttemptCopy.message).toContain("No more attempts are possible after this one");
  });

  it("returns attempt quota on student attempt 1, allows resuming attempt 2, and blocks attempt 3 with 403", async () => {
    // 1. First student attempt -> created with 1 remaining
    const db1 = makeMockSupabase([]);
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "stu-1" },
      supabase: db1.client,
    });
    const res1 = await POST(makeSessionRequest({ caseId: "case-peggy" }));
    expect(res1.status).toBe(200);
    expect(await res1.json()).toMatchObject({
      resumed: false,
      attemptsUsed: 1,
      maxAttempts: 2,
      attemptsRemaining: 1,
    });
    expect(db1.insertSpy).toHaveBeenCalledTimes(1);

    // 2. Student resuming in-progress 2nd attempt -> allowed (never locked out mid-attempt!)
    const db2 = makeMockSupabase([
      { id: "a1", user_id: "stu-1", case_id: "case-peggy", completion_status: "completed", last_stage_index: 3 },
      { id: "a2", user_id: "stu-1", case_id: "case-peggy", completion_status: "in_progress", last_stage_index: 1 },
    ]);
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "stu-1" },
      supabase: db2.client,
    });
    const res2 = await POST(makeSessionRequest({ caseId: "case-peggy" }));
    expect(res2.status).toBe(200);
    expect(await res2.json()).toMatchObject({
      attemptId: "a2",
      resumed: true,
      attemptsUsed: 2,
      maxAttempts: 2,
      attemptsRemaining: 0,
    });
    expect(db2.insertSpy).not.toHaveBeenCalled();

    // 3. Student with 2 completed attempts trying to start a 3rd -> rejected with 403 ATTEMPT_LIMIT_REACHED
    const db3 = makeMockSupabase([
      { id: "a1", user_id: "stu-1", case_id: "case-peggy", completion_status: "completed" },
      { id: "a2", user_id: "stu-1", case_id: "case-peggy", completion_status: "completed" },
    ]);
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "stu-1" },
      supabase: db3.client,
    });
    const res3 = await POST(makeSessionRequest({ caseId: "case-peggy" }));
    expect(res3.status).toBe(403);
    expect(await res3.json()).toMatchObject({
      code: "ATTEMPT_LIMIT_REACHED",
      attemptsUsed: 2,
      maxAttempts: 2,
      attemptsRemaining: 0,
    });
    expect(db3.insertSpy).not.toHaveBeenCalled();

    // 4. Professor/admin with 2 completed attempts -> still allowed unlimited testing
    const db4 = makeMockSupabase([
      { id: "a1", user_id: "prof-1", case_id: "case-peggy", completion_status: "completed" },
      { id: "a2", user_id: "prof-1", case_id: "case-peggy", completion_status: "completed" },
    ]);
    requireUserMock.mockResolvedValue({
      role: "professor",
      user: { id: "prof-1" },
      supabase: db4.client,
    });
    const res4 = await POST(makeSessionRequest({ caseId: "case-peggy" }));
    expect(res4.status).toBe(200);
    expect(await res4.json()).toMatchObject({
      attemptsUsed: 3,
      maxAttempts: null,
      attemptsRemaining: null,
    });
    expect(db4.insertSpy).toHaveBeenCalledTimes(1);
  });

  it("drops remaining attempts to 0 once feedback is generated (even on attempt 1) and counts checked-in group attempts for teammates", async () => {
    // Helper check: real HTML feedback counts; upstream-unavailable fallback does not
    expect(hasGeneratedAttemptFeedback({ overall_feedback: "<p>Strong clinical reasoning.</p>" })).toBe(true);
    expect(
      hasGeneratedAttemptFeedback({
        overall_feedback: "<p>Live session completed. Automated detailed feedback is currently unavailable due to an upstream error.</p>",
      }),
    ).toBe(false);
    expect(hasGeneratedAttemptFeedback({ overall_feedback: null })).toBe(false);

    // 1. Solo student completed Attempt 1 WITH feedback -> remaining immediately drops to 0 (blocked from Attempt 2)
    const dbSoloFeedback = makeMockSupabase([
      {
        id: "a1",
        user_id: "stu-1",
        case_id: "case-peggy",
        completion_status: "completed",
        overall_feedback: "<p>Thorough history and sound diagnostic plan.</p>",
      },
    ]);
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "stu-1" },
      supabase: dbSoloFeedback.client,
      adminSupabase: dbSoloFeedback.client,
    });
    const resSoloFeedback = await POST(makeSessionRequest({ caseId: "case-peggy" }));
    expect(resSoloFeedback.status).toBe(403);
    expect(await resSoloFeedback.json()).toMatchObject({
      code: "ATTEMPT_LIMIT_REACHED",
      reason: "feedback_generated",
      attemptsUsed: 1,
      maxAttempts: 2,
      attemptsRemaining: 0,
      hasCompletedWithFeedback: true,
    });
    expect(dbSoloFeedback.insertSpy).not.toHaveBeenCalled();

    // 2. Teammate checked into Host's group Attempt 1 (completed WITHOUT feedback, e.g. restarted)
    //    -> that group attempt counts as 1 of 2 for the teammate, so teammate's solo attempt is 2 of 2 (0 remaining)
    const dbGroupNoFeedback = makeMockSupabase(
      [
        {
          id: "group-a1",
          user_id: "host-1",
          case_id: "case-peggy",
          completion_status: "completed",
          overall_feedback: null,
        },
      ],
      [{ attempt_id: "group-a1", user_id: "teammate-1" }],
    );
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "teammate-1" },
      supabase: dbGroupNoFeedback.client,
      adminSupabase: dbGroupNoFeedback.client,
    });
    const resGroupNoFeedback = await POST(makeSessionRequest({ caseId: "case-peggy" }));
    expect(resGroupNoFeedback.status).toBe(200);
    expect(await resGroupNoFeedback.json()).toMatchObject({
      resumed: false,
      attemptsUsed: 2,
      maxAttempts: 2,
      attemptsRemaining: 0,
      hasCompletedWithFeedback: false,
    });
    expect(dbGroupNoFeedback.insertSpy).toHaveBeenCalledTimes(1);

    // 3. Teammate checked into Host's group Attempt 1 which completed WITH feedback
    //    -> teammate's remaining attempts drop to 0 and starting a new attempt is blocked (403)
    const dbGroupWithFeedback = makeMockSupabase(
      [
        {
          id: "group-a1",
          user_id: "host-1",
          case_id: "case-peggy",
          completion_status: "completed",
          overall_feedback: "<p>Well-structured group discussion.</p>",
        },
      ],
      [{ attempt_id: "group-a1", user_id: "teammate-1" }],
    );
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "teammate-1" },
      supabase: dbGroupWithFeedback.client,
      adminSupabase: dbGroupWithFeedback.client,
    });
    const resGroupWithFeedback = await POST(makeSessionRequest({ caseId: "case-peggy" }));
    expect(resGroupWithFeedback.status).toBe(403);
    expect(await resGroupWithFeedback.json()).toMatchObject({
      code: "ATTEMPT_LIMIT_REACHED",
      reason: "feedback_generated",
      attemptsUsed: 1,
      maxAttempts: 2,
      attemptsRemaining: 0,
      hasCompletedWithFeedback: true,
    });
    expect(dbGroupWithFeedback.insertSpy).not.toHaveBeenCalled();
  });
});

describe("Restart case UI: sidebar badge, confirmation dialog, and completion dialog", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("shows remaining attempts on ProgressSidebar Restart case button and final-attempt caption on attempt 2 of 2", async () => {
    const onRestart = vi.fn();

    await act(async () => {
      root.render(
        <ProgressSidebar
          caseItem={sampleCase}
          stages={sampleStages}
          currentStageIndex={0}
          onStageSelect={vi.fn()}
          onRestartCase={onRestart}
          attemptsUsed={1}
          maxAttempts={2}
        />,
      );
    });
    expect(container.querySelector('[data-testid="sidebar-remaining-attempts"]')?.textContent).toBe(
      "1 attempt left",
    );
    expect(container.querySelector('[data-testid="sidebar-final-attempt-note"]')).toBeNull();

    await act(async () => {
      root.render(
        <ProgressSidebar
          caseItem={sampleCase}
          stages={sampleStages}
          currentStageIndex={0}
          onStageSelect={vi.fn()}
          onRestartCase={onRestart}
          attemptsUsed={2}
          maxAttempts={2}
        />,
      );
    });
    expect(container.querySelector('[data-testid="sidebar-remaining-attempts"]')?.textContent).toBe(
      "0 attempts left",
    );
    expect(container.querySelector('[data-testid="sidebar-final-attempt-note"]')?.textContent).toContain(
      "Final attempt (2 of 2) — no restarts left",
    );
  });

  it("shows confirmation + final-attempt warning on RestartCaseDialog for attempt 1 of 2 and blocks restart on attempt 2 of 2", async () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();

    // Attempt 1 of 2: confirms progress loss + warns next attempt is the last
    await act(async () => {
      root.render(
        <RestartCaseDialog
          open={true}
          onOpenChange={onOpenChange}
          attemptsUsed={1}
          maxAttempts={2}
          onConfirmRestart={onConfirm}
        />,
      );
    });

    const dialog = document.body.querySelector('[data-testid="restart-case-dialog"]');
    expect(dialog?.textContent).toContain("Are you sure you want to restart the case? The current progress will be lost.");
    expect(dialog?.textContent).toContain("final attempt (2 of 2)");
    expect(dialog?.textContent).toContain("No more attempts are possible after this one.");

    const confirmBtn = document.body.querySelector(
      '[data-testid="confirm-restart-case-btn"]',
    ) as HTMLButtonElement;
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      confirmBtn.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);

    // Attempt 2 of 2: warns no more attempts possible and omits the confirm restart button
    onConfirm.mockReset();
    await act(async () => {
      root.render(
        <RestartCaseDialog
          open={true}
          onOpenChange={onOpenChange}
          attemptsUsed={2}
          maxAttempts={2}
          onConfirmRestart={onConfirm}
        />,
      );
    });

    const finalDialog = document.body.querySelector('[data-testid="restart-case-dialog"]');
    expect(finalDialog?.textContent).toContain("No more attempts remaining");
    expect(finalDialog?.textContent).toContain("No more attempts are possible after this one.");
    expect(document.body.querySelector('[data-testid="confirm-restart-case-btn"]')).toBeNull();
  });

  it("offers Generate feedback first on RestartCaseDialog when conversation messages are saved", async () => {
    const onConfirm = vi.fn();
    const onGenerateFirst = vi.fn();

    await act(async () => {
      root.render(
        <RestartCaseDialog
          open={true}
          onOpenChange={vi.fn()}
          attemptsUsed={1}
          maxAttempts={2}
          hasRecordedMessages={true}
          onGenerateFeedbackFirst={onGenerateFirst}
          onConfirmRestart={onConfirm}
        />,
      );
    });

    const note = document.body.querySelector('[data-testid="restart-case-saved-feedback-note"]');
    expect(note?.textContent).toContain("saved in My Attempts");
    expect(note?.textContent).toContain("Do you want to generate feedback first?");

    const genBtn = document.body.querySelector(
      '[data-testid="restart-dialog-generate-feedback-btn"]',
    ) as HTMLButtonElement;
    expect(genBtn).toBeTruthy();
    await act(async () => {
      genBtn.click();
    });
    expect(onGenerateFirst).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows remaining attempts on CompletionDialog and disables Restart This Case once 2 of 2 are used or feedback is generated", async () => {
    // Attempt 1 without generated feedback yet: 1 attempt left
    await act(async () => {
      root.render(
        <CompletionDialog
          isOpen={true}
          onClose={vi.fn()}
          feedback=""
          isLoading={false}
          caseId="case-peggy"
          attemptsUsed={1}
          maxAttempts={2}
        />,
      );
    });
    const restartBtn1 = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Restart This Case"),
    ) as HTMLButtonElement;
    expect(restartBtn1.textContent).toContain("1 attempt left");
    expect(restartBtn1.disabled).toBe(false);

    await act(async () => {
      root.render(
        <CompletionDialog
          isOpen={true}
          onClose={vi.fn()}
          feedback=""
          isLoading={false}
          caseId="case-peggy"
          attemptsUsed={2}
          maxAttempts={2}
        />,
      );
    });
    const restartBtn2 = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("No attempts left"),
    ) as HTMLButtonElement;
    expect(restartBtn2).toBeTruthy();
    expect(restartBtn2.textContent).toContain("No attempts left (2/2)");
    expect(restartBtn2.disabled).toBe(true);

    // Completing Attempt 1 WITH feedback immediately drops remaining attempts to 0 on CompletionDialog
    await act(async () => {
      root.render(
        <CompletionDialog
          isOpen={true}
          onClose={vi.fn()}
          feedback="<p>Well done</p>"
          isLoading={false}
          caseId="case-peggy"
          attemptsUsed={1}
          maxAttempts={2}
          hasCompletedWithFeedback={true}
        />,
      );
    });
    const restartBtnFeedback = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("No attempts left (feedback generated)"),
    ) as HTMLButtonElement;
    expect(restartBtnFeedback).toBeTruthy();
    expect(restartBtnFeedback.disabled).toBe(true);
  });
});
