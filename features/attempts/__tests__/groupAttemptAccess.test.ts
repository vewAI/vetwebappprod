import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeSupabase } from "./helpers/fakeSupabase";
import type { AttemptGroupInfo, AttemptSummary } from "../models/attempt";
import { isValidJoinCode } from "../utils/joinCode";

const { requireUserMock } = vi.hoisted(() => ({ requireUserMock: vi.fn() }));
vi.mock("@/app/api/_lib/auth", () => ({ requireUser: requireUserMock }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => null }));

import { GET as listAttempts } from "@/app/api/attempts/route";
import { GET as viewAttempt } from "@/app/api/attempts/[attemptId]/view/route";
import { GET as attemptGroup } from "@/app/api/attempts/[attemptId]/group/route";

const HOST = "host-user";
const TEAMMATE = "teammate-user";
const STRANGER = "stranger-user";

const caseJoin = { title: "Cerveso", category: "Equine", difficulty: "Medium", image_url: null };

function seed() {
  return fakeSupabase({
    attempts: [
      {
        id: "shared-attempt",
        user_id: HOST,
        case_id: "case-1",
        title: "Live — group",
        created_at: "2026-12-02T10:00:00.000Z",
        completion_status: "completed",
        last_stage_index: 3,
        time_spent_seconds: 900,
        join_code: null,
        cases: caseJoin,
        case_sessions: null,
        attempt_messages: [
          { id: "m1", attempt_id: "shared-attempt", role: "user", content: "History please", timestamp: "2026-12-02T10:01:00Z", stage_index: 0 },
        ],
        attempt_feedback: [
          { id: "f1", attempt_id: "shared-attempt", stage_index: 0, feedback_content: "Good history", created_at: "2026-12-02T10:20:00Z" },
        ],
      },
      {
        id: "teammate-own",
        user_id: TEAMMATE,
        case_id: "case-2",
        title: "Live — solo",
        created_at: "2026-12-01T09:00:00.000Z",
        completion_status: "in_progress",
        cases: { ...caseJoin, title: "Molly" },
        case_sessions: null,
      },
    ],
    attempt_collaborators: [{ attempt_id: "shared-attempt", user_id: TEAMMATE, joined_at: "2026-12-02T10:02:00Z" }],
    profiles: [
      { id: "p-host", user_id: HOST, email: "host@uni.ac.uk", full_name: "Hana Host", role: "student" },
      { id: "p-team", user_id: TEAMMATE, email: "tomas.team@uni.ac.uk", full_name: null, role: "student" },
    ],
  });
}

function signIn(userId: string, db: ReturnType<typeof fakeSupabase>, role = "student") {
  requireUserMock.mockResolvedValue({ user: { id: userId }, role, adminSupabase: db.client });
}

const authed = (url: string) => new NextRequest(url, { headers: { Authorization: "Bearer token" } });
const params = (attemptId: string) => ({ params: Promise.resolve({ attemptId }) });

describe("group attempts in history (GET /api/attempts)", () => {
  beforeEach(() => requireUserMock.mockReset());

  it("includes attempts the user joined, flagged as group attempts", async () => {
    const db = seed();
    signIn(TEAMMATE, db);

    const response = await listAttempts(authed("http://localhost/api/attempts"));
    expect(response.status).toBe(200);
    const { attempts } = (await response.json()) as { attempts: AttemptSummary[] };
    expect(attempts.map((a) => a.id)).toEqual(["shared-attempt", "teammate-own"]);
    expect(attempts[0]).toMatchObject({ caseTitle: "Cerveso", isGroupAttempt: true, isCollaborator: true });
    expect(attempts[1]).toMatchObject({ isGroupAttempt: false, isCollaborator: false, collaboratorCount: 0 });
  });

  it("marks the host's own attempt as a group attempt with its teammate count", async () => {
    const db = seed();
    signIn(HOST, db);

    const { attempts } = (await (await listAttempts(authed("http://localhost/api/attempts"))).json()) as {
      attempts: AttemptSummary[];
    };
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ id: "shared-attempt", isGroupAttempt: true, isCollaborator: false, collaboratorCount: 1 });
  });

  it("does not show other people's attempts to someone who never joined", async () => {
    const db = seed();
    signIn(STRANGER, db);

    const { attempts } = (await (await listAttempts(authed("http://localhost/api/attempts"))).json()) as {
      attempts: AttemptSummary[];
    };
    expect(attempts).toEqual([]);
  });

  it("filters both owned and joined group attempts by ?caseId= for the case page", async () => {
    const db = seed();
    signIn(TEAMMATE, db);

    const response = await listAttempts(authed("http://localhost/api/attempts?caseId=case-1"));
    expect(response.status).toBe(200);
    const { attempts } = (await response.json()) as { attempts: AttemptSummary[] };
    expect(attempts.map((a) => a.id)).toEqual(["shared-attempt"]);
    expect(attempts[0]).toMatchObject({ caseId: "case-1", isGroupAttempt: true, isCollaborator: true });
  });

  it("still lists own attempts before the sharing migration is applied", async () => {
    const db = fakeSupabase(seed().tables, { failTables: ["attempt_collaborators"] });
    signIn(TEAMMATE, db);

    const { attempts } = (await (await listAttempts(authed("http://localhost/api/attempts"))).json()) as {
      attempts: AttemptSummary[];
    };
    expect(attempts.map((a) => a.id)).toEqual(["teammate-own"]);
  });
});

describe("group attempts in the attempt view", () => {
  beforeEach(() => requireUserMock.mockReset());

  it("lets a collaborator read the transcript and feedback without the host's email", async () => {
    const db = seed();
    signIn(TEAMMATE, db);

    const response = await viewAttempt(authed("http://localhost/api/attempts/shared-attempt/view"), params("shared-attempt"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.attempt).toMatchObject({ id: "shared-attempt", isCollaborator: true, isGroupAttempt: true, collaboratorCount: 1 });
    expect(body.messages).toHaveLength(1);
    expect(body.feedback[0].feedbackContent).toBe("Good history");
    expect(body.studentProfile).toMatchObject({ fullName: "Hana Host", email: null });
  });

  it("keeps the owner's view unchanged apart from group flags", async () => {
    const db = seed();
    signIn(HOST, db);

    const body = await (await viewAttempt(authed("http://localhost/api/attempts/shared-attempt/view"), params("shared-attempt"))).json();
    expect(body.attempt).toMatchObject({ isCollaborator: false, isGroupAttempt: true });
    expect(body.studentProfile.email).toBe("host@uni.ac.uk");
  });

  it("forbids students who have not joined", async () => {
    const db = seed();
    signIn(STRANGER, db);

    const response = await viewAttempt(authed("http://localhost/api/attempts/shared-attempt/view"), params("shared-attempt"));
    expect(response.status).toBe(403);
  });
});

describe("GET /api/attempts/[attemptId]/group", () => {
  beforeEach(() => requireUserMock.mockReset());

  it("assigns a join code lazily to an older attempt and lists teammates", async () => {
    const db = seed();
    signIn(HOST, db);

    const response = await attemptGroup(authed("http://localhost/api/attempts/shared-attempt/group"), params("shared-attempt"));
    expect(response.status).toBe(200);
    const group = (await response.json()) as AttemptGroupInfo;
    expect(isValidJoinCode(group.joinCode ?? "")).toBe(true);
    expect(db.tables.attempts[0].join_code).toBe(group.joinCode);
    expect(group).toMatchObject({
      isOwner: true,
      isCollaborator: false,
      isGroupAttempt: true,
      collaboratorCount: 1,
      hostName: "Hana Host",
      collaborators: [{ userId: TEAMMATE, name: "tomas.team" }],
    });

    // Second read keeps the same code.
    const again = (await (await attemptGroup(authed("http://localhost/x"), params("shared-attempt"))).json()) as AttemptGroupInfo;
    expect(again.joinCode).toBe(group.joinCode);
  });

  it("shows the code to collaborators so they can bring in more teammates", async () => {
    const db = seed();
    db.tables.attempts[0].join_code = "K7P2QX";
    signIn(TEAMMATE, db);

    const group = (await (await attemptGroup(authed("http://localhost/x"), params("shared-attempt"))).json()) as AttemptGroupInfo;
    expect(group).toMatchObject({ joinCode: "K7P2QX", isOwner: false, isCollaborator: true });
  });

  it("forbids students who have not joined", async () => {
    const db = seed();
    signIn(STRANGER, db);

    const response = await attemptGroup(authed("http://localhost/x"), params("shared-attempt"));
    expect(response.status).toBe(403);
    expect(db.tables.attempts[0].join_code).toBeNull();
  });
});
