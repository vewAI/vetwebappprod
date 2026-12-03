import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "@/features/attempts/__tests__/helpers/fakeSupabase";

const { requireUserMock } = vi.hoisted(() => ({ requireUserMock: vi.fn() }));
vi.mock("@/app/api/_lib/auth", () => ({ requireUser: requireUserMock }));

import { POST } from "@/app/api/live/session/route";

function request(body: Record<string, unknown>) {
  return new Request("http://localhost/api/live/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function seed() {
  return fakeSupabase({
    attempts: [
      { id: "attempt-1", user_id: "host", case_id: "case-1", completion_status: "in_progress", last_stage_index: 2 },
    ],
    attempt_collaborators: [{ attempt_id: "attempt-1", user_id: "teammate" }],
  });
}

describe("live session for group attempt teammates", () => {
  beforeEach(() => requireUserMock.mockReset());

  it("opens the host's attempt read-only for a collaborator", async () => {
    const db = seed();
    // The user-scoped client only finds the caller's own attempts.
    const userDb = fakeSupabase({ attempts: [] });
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "teammate" },
      supabase: userDb.client,
      adminSupabase: db.client,
    });

    const response = await POST(request({ caseId: "case-1", attemptId: "attempt-1" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      attemptId: "attempt-1",
      follow: true,
      currentStageIndex: 2,
      status: "in_progress",
    });
    // Following never creates or claims an attempt.
    expect(db.tables.attempts).toHaveLength(1);
    expect(userDb.calls.every((call) => call.op === "select")).toBe(true);
  });

  it("keeps stale links for non-members as a 404", async () => {
    const db = seed();
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "stranger" },
      supabase: fakeSupabase({ attempts: [] }).client,
      adminSupabase: db.client,
    });

    const response = await POST(request({ caseId: "case-1", attemptId: "attempt-1" }));
    expect(response.status).toBe(404);
  });

  it("does not follow an attempt through a different case link", async () => {
    const db = seed();
    requireUserMock.mockResolvedValue({
      role: "student",
      user: { id: "teammate" },
      supabase: fakeSupabase({ attempts: [] }).client,
      adminSupabase: db.client,
    });

    const response = await POST(request({ caseId: "case-2", attemptId: "attempt-1" }));
    expect(response.status).toBe(404);
  });
});
