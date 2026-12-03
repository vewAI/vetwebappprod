import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { GroupAttemptPanel } from "../components/group-attempt";
import type { AttemptGroupInfo } from "../models/attempt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const group: AttemptGroupInfo = {
  attemptId: "attempt-1",
  caseId: "case-1",
  status: "in_progress",
  joinCode: "K7P2QX",
  isOwner: true,
  isCollaborator: false,
  isGroupAttempt: true,
  hostName: "Hana Host",
  collaboratorCount: 2,
  collaborators: [
    { userId: "u1", name: "Tomas", joinedAt: "2026-12-02T10:02:00Z" },
    { userId: "u2", name: "Ines", joinedAt: "2026-12-02T10:03:00Z" },
  ],
};

let container: HTMLDivElement | null = null;

async function render(ui: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(ui));
  return { container, root };
}

async function waitFor(check: () => boolean, timeoutMs = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  }
}

afterEach(() => {
  container?.remove();
  container = null;
});

describe("GroupAttemptPanel", () => {
  it("shows the code, a QR for the join link and the teammates who joined", async () => {
    const { container: el, root } = await render(<GroupAttemptPanel group={group} error={null} />);

    expect(el.textContent).toContain("K7P2QX");
    expect(el.textContent).toContain(`${window.location.origin}/join-attempt?code=K7P2QX`);
    expect(el.textContent).toContain("Teammates joined (2)");
    expect(el.textContent).toContain("Tomas");
    expect(el.textContent).toContain("Ines");

    await waitFor(() => Boolean(el.querySelector("img")));
    const img = el.querySelector("img")!;
    expect(img.getAttribute("alt")).toContain("K7P2QX");
    expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);

    await act(async () => root.unmount());
  });

  it("explains when no code is available yet", async () => {
    const { container: el, root } = await render(
      <GroupAttemptPanel group={{ ...group, joinCode: null }} error={null} />,
    );
    expect(el.textContent).toContain("not available");
    expect(el.querySelector("img")).toBeNull();
    await act(async () => root.unmount());
  });
});
