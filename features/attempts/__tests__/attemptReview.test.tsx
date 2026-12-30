import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import ViewAttemptPage from "@/app/attempts/[id]/page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "trial" }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({}),
}));
vi.mock("@/features/auth/services/authService", () => ({
  useAuth: () => ({ user: { id: "viewer" }, role: "student", loading: false }),
}));
vi.mock("@/lib/auth-headers", () => ({ getAccessToken: async () => "mock", buildAuthHeaders: () => ({}) }));
vi.mock("@/features/attempts/services/attemptService", () => ({ deleteAttempt: vi.fn() }));
vi.mock("@/features/attempts/services/attemptGroupService", () => ({
  getAttemptGroup: async () => ({ joinCode: "K7P2QX", collaboratorCount: 0, collaborators: [] }),
}));
vi.mock("@/features/case-selection/services/caseService", () => ({ mapDbCaseToCase: vi.fn() }));
vi.mock("@/features/case-selection/components/case-card", () => ({ CaseCard: () => null }));
vi.mock("@/features/case-sessions/services/caseSessionService", () => ({ getSession: vi.fn() }));
vi.mock("@/features/stages/services/stageService", () => ({
  getActiveStagesForCase: async () => ["History", "Examination", "Parasite testing"].map(title => ({ title })),
}));

let root: Root;
const line = (stageIndex: number, role = "user", content = "Hello") => ({
  id: `${stageIndex}-${role}`, role, content, timestamp: "2026-01-01T10:00:00Z", stageIndex,
});

async function render(messages: ReturnType<typeof line>[], overrides = {}, feedback: object[] = []) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const attempt = { id: "trial", caseId: "case", userId: "viewer", title: "Training",
    createdAt: "2026-01-01T10:00:00Z", completionStatus: "in_progress", lastStageIndex: 1, ...overrides };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ attempt, messages, feedback })));
  const element = document.createElement("div");
  root = createRoot(element);
  await act(async () => root.render(<ViewAttemptPage />));
  return element;
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("Student attempt review", () => {
  it.each([false, true])("shows sharing before the first exchange, collaborator=%s", async isCollaborator => {
    const page = await render([line(0, "system", "Setup"), line(0, "assistant", " ")], {
      userId: isCollaborator ? "host" : "viewer", isCollaborator, lastStageIndex: 0,
    });
    expect(page.textContent).toContain("Share code & QR");
    expect(page.textContent).toContain(isCollaborator ? "Follow live session" : "Continue Attempt");
    expect(page.textContent).not.toContain(isCollaborator ? "Continue Attempt" : "Follow live session");
    expect(page.querySelector('[role="tablist"]')).toBeNull();
    expect(page.textContent).not.toMatch(/History|Examination|Parasite testing|Setup/);
  });

  it("shows past titles and the current number only, including when filtering the transcript", async () => {
    const page = await render([line(0, "user", "Prior question"), line(1, "assistant", "Current answer")],
      { userId: "host", isCollaborator: true });
    expect(page.textContent).toContain("Transcript");
    expect(page.textContent).toContain("History");
    expect(page.textContent).toContain("Stage 2");
    expect(page.textContent).not.toMatch(/Examination|Parasite testing/);
    const history = Array.from(page.querySelectorAll("button")).find(b => b.textContent === "History");
    expect(history).toBeDefined();
    await act(async () => history!.click());
    expect(page.textContent).toContain("Prior question");
    expect(page.textContent).not.toContain("Current answer");
  });

  it("shows progress even before the first reply in the new stage", async () => {
    const page = await render([line(0)]);
    expect(page.textContent).toContain("Stage 2");
    expect(page.textContent).not.toMatch(/Examination|Parasite testing/);
  });

  it("reveals the final reached stage on completion, without unused stages", async () => {
    const page = await render([line(0), line(1)], { completionStatus: "completed" });
    expect(page.textContent).toContain("Examination");
    expect(page.textContent).not.toContain("Parasite testing");
  });

  it.each([false, true])("only marks visible feedback read for the owner, collaborator=%s", async isCollaborator => {
    const page = await render([], { userId: isCollaborator ? "host" : "viewer", isCollaborator },
      [{ id: "fb", stageIndex: 0, feedbackContent: "Good questions", createdAt: "2026-01-01T11:00:00Z" }]);
    expect(page.textContent).toContain("Good questions");
    expect(fetch).toHaveBeenCalledTimes(isCollaborator ? 1 : 2);
  });

  it("preserves feedback even with no recorded dialogue", async () => {
    const page = await render([], { overallFeedback: "Review supplied", completionStatus: "completed" });
    expect(page.textContent).toContain("Review supplied");
    expect(page.textContent).not.toContain("Transcript");
  });
});
