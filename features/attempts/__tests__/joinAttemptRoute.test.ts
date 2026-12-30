import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { fakeSupabase } from "./helpers/fakeSupabase";

const { requireUserMock, rateLimitMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  rateLimitMock: vi.fn(),
}));
vi.mock("@/app/api/_lib/auth", () => ({ requireUser: requireUserMock }));
vi.mock("@/app/api/_lib/rateLimit", () => ({ consumeRateLimit: rateLimitMock }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => null }));

import { POST } from "@/app/api/attempts/join/route";

const HOST = "host-user";
const TEAMMATE = "teammate-user";

function seed() {
  return fakeSupabase({
    attempts: [
      { id: "attempt-1", user_id: HOST, case_id: "case-1", completion_status: "in_progress", join_code: "K7P2QX" },
    ],
    attempt_collaborators: [],
  });
}

function join(code: unknown) {
  return POST(
    new Request("http://localhost/api/attempts/join", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token" },
      body: JSON.stringify({ code }),
    }),
  );
}

function signIn(userId: string, db: ReturnType<typeof fakeSupabase>) {
  requireUserMock.mockResolvedValue({ user: { id: userId }, role: "student", adminSupabase: db.client });
}

describe("POST /api/attempts/join", () => {
  beforeEach(() => {
    requireUserMock.mockReset();
    rateLimitMock.mockReset();
    rateLimitMock.mockResolvedValue(true);
  });

  it("joins a teammate with a valid code, normalising case and spaces", async () => {
    const db = seed();
    signIn(TEAMMATE, db);

    const response = await join("  k7p 2qx ");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      attemptId: "attempt-1",
      caseId: "case-1",
      status: "in_progress",
      alreadyJoined: false,
      isOwner: false,
    });
    expect(db.tables.attempt_collaborators).toEqual([
      expect.objectContaining({ attempt_id: "attempt-1", user_id: TEAMMATE }),
    ]);
  });

  it("returns 404 with a clear message for a code that does not exist", async () => {
    const db = seed();
    signIn(TEAMMATE, db);

    const response = await join("ZZZZZZ");
    expect(response.status).toBe(404);
    expect((await response.json()).error).toMatch(/No group attempt uses the code ZZZZZZ/);
    expect(db.tables.attempt_collaborators).toHaveLength(0);
  });

  it("rejects malformed codes before touching the database", async () => {
    const db = seed();
    signIn(TEAMMATE, db);

    for (const code of ["", "K7P2Q", "K7P2Q0", null]) {
      const response = await join(code);
      expect(response.status).toBe(400);
    }
    expect(db.calls).toHaveLength(0);
  });

  it("is idempotent when the teammate joins again", async () => {
    const db = seed();
    signIn(TEAMMATE, db);

    await join("K7P2QX");
    const again = await join("K7P2QX");
    expect(again.status).toBe(200);
    expect((await again.json()).alreadyJoined).toBe(true);
    expect(db.tables.attempt_collaborators).toHaveLength(1);
  });

  it("treats a concurrent duplicate insert as already joined", async () => {
    const db = seed();
    signIn(TEAMMATE, db);
    // Membership check misses the row, but the insert hits the primary key.
    const originalFrom = db.client.from.bind(db.client);
    let collaboratorLookups = 0;
    (db.client as unknown as { from: (table: string) => unknown }).from = (table: string) => {
      const builder = originalFrom(table) as unknown as { maybeSingle: () => Promise<unknown> };
      if (table === "attempt_collaborators" && collaboratorLookups++ === 0) {
        db.tables.attempt_collaborators.push({ attempt_id: "attempt-1", user_id: TEAMMATE });
        builder.maybeSingle = async () => ({ data: null, error: null });
      }
      return builder;
    };

    const response = await join("K7P2QX");
    expect(response.status).toBe(200);
    expect((await response.json()).alreadyJoined).toBe(true);
    expect(db.tables.attempt_collaborators).toHaveLength(1);
  });

  it("lets the owner use their own code without becoming a collaborator", async () => {
    const db = seed();
    signIn(HOST, db);

    const response = await join("K7P2QX");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ attemptId: "attempt-1", alreadyJoined: true, isOwner: true });
    expect(db.tables.attempt_collaborators).toHaveLength(0);
  });

  it("returns the attempt status so completed attempts open the review", async () => {
    const db = seed();
    db.tables.attempts[0].completion_status = "completed";
    signIn(TEAMMATE, db);

    expect((await (await join("K7P2QX")).json()).status).toBe("completed");
  });

  it("throttles repeated guesses", async () => {
    const db = seed();
    signIn(TEAMMATE, db);
    rateLimitMock.mockResolvedValue(false);

    const response = await join("K7P2QX");
    expect(response.status).toBe(429);
    expect(db.calls).toHaveLength(0);
  });

  it("requires authentication", async () => {
    requireUserMock.mockResolvedValue({ error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await join("K7P2QX")).status).toBe(401);
  });

  it("blocks joining a new group attempt once the student already received feedback or used 2 attempts for the case", async () => {
    const db = seed();
    db.tables.attempts.push({
      id: "prior-feedback-attempt",
      user_id: TEAMMATE,
      case_id: "case-1",
      completion_status: "completed",
      overall_feedback: "<p>Great clinical reasoning.</p>",
    });
    signIn(TEAMMATE, db);

    const blockedFeedback = await join("K7P2QX");
    expect(blockedFeedback.status).toBe(403);
    expect(await blockedFeedback.json()).toMatchObject({
      code: "ATTEMPT_LIMIT_REACHED",
      reason: "feedback_generated",
      attemptsRemaining: 0,
      hasCompletedWithFeedback: true,
    });
    expect(db.tables.attempt_collaborators).toHaveLength(0);

    // A student who already used 2 attempts (e.g. 1 solo + 1 prior group) without feedback cannot join a 3rd
    const dbMax = seed();
    dbMax.tables.attempts.push(
      { id: "solo-1", user_id: TEAMMATE, case_id: "case-1", completion_status: "completed", overall_feedback: null },
      { id: "group-1", user_id: "other-host", case_id: "case-1", completion_status: "completed", overall_feedback: null },
    );
    dbMax.tables.attempt_collaborators.push({ attempt_id: "group-1", user_id: TEAMMATE });
    signIn(TEAMMATE, dbMax);

    const blockedMax = await join("K7P2QX");
    expect(blockedMax.status).toBe(403);
    expect(await blockedMax.json()).toMatchObject({
      code: "ATTEMPT_LIMIT_REACHED",
      reason: "max_attempts_reached",
      attemptsUsed: 2,
      maxAttempts: 2,
      attemptsRemaining: 0,
    });
  });

  it("still allows re-joining an attempt the student is already checked into even after feedback is generated", async () => {
    const db = seed();
    db.tables.attempts[0].completion_status = "completed";
    db.tables.attempts[0].overall_feedback = "<p>Feedback complete.</p>";
    db.tables.attempt_collaborators.push({ attempt_id: "attempt-1", user_id: TEAMMATE });
    signIn(TEAMMATE, db);

    const res = await join("K7P2QX");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      attemptId: "attempt-1",
      alreadyJoined: true,
      status: "completed",
    });
  });
});
