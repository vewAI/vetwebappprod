import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { vi } from "vitest";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
  }),
}));

import { CompletionDialog } from "../completion-dialog";

describe("CompletionDialog", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    pushMock.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
  });

  it("requires confirmation before routing to the case instructions page when restarting", () => {
    act(() => {
      root = createRoot(container);
      root.render(
        <CompletionDialog
          isOpen={true}
          onClose={() => {}}
          feedback="<p>done</p>"
          isLoading={false}
          caseId="case-5"
          messages={[]}
        />
      );
    });

    const restartButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      (btn.textContent || "").includes("Restart This Case")
    );

    expect(restartButton).toBeTruthy();

    act(() => {
      restartButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Must not navigate immediately on accidental click
    expect(pushMock).not.toHaveBeenCalled();
    const confirmDialog = container.querySelector('[data-testid="completion-restart-confirm"]');
    expect(confirmDialog?.textContent).toContain("Are you sure you want to restart the case?");

    const confirmRestartBtn = container.querySelector(
      '[data-testid="confirm-completion-restart-btn"]'
    ) as HTMLButtonElement | null;
    expect(confirmRestartBtn).toBeTruthy();

    act(() => {
      confirmRestartBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(pushMock).toHaveBeenCalledWith("/start/case/case-5");
  });

  it("asks whether to generate feedback first when restarting with saved messages and no feedback yet", () => {
    const onGenerateFeedback = vi.fn();
    act(() => {
      root = createRoot(container);
      root.render(
        <CompletionDialog
          isOpen={true}
          onClose={() => {}}
          feedback="<p>Unable to generate feedback at this time. Your session has been recorded.</p>"
          isLoading={false}
          caseId="case-5"
          messages={[{ id: "m1", role: "user", content: "Hello", timestamp: "2026-12-30T10:00:00Z" }]}
          onGenerateFeedback={onGenerateFeedback}
        />
      );
    });

    const restartButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      (btn.textContent || "").includes("Restart This Case")
    );
    act(() => {
      restartButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const confirmDialog = container.querySelector('[data-testid="completion-restart-confirm"]');
    expect(confirmDialog?.textContent).toContain("Your conversation is saved in My Attempts");
    expect(confirmDialog?.textContent).toContain("Do you want to generate the feedback first?");

    const generateFirstBtn = container.querySelector(
      '[data-testid="confirm-generate-feedback-first-btn"]'
    ) as HTMLButtonElement | null;
    expect(generateFirstBtn?.textContent).toContain("Yes, generate feedback first");

    act(() => {
      generateFirstBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onGenerateFeedback).toHaveBeenCalledTimes(1);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("offers to wait for feedback when Restart This Case is clicked while feedback is still generating", () => {
    act(() => {
      root = createRoot(container);
      root.render(
        <CompletionDialog
          isOpen={true}
          onClose={() => {}}
          feedback=""
          isLoading={true}
          caseId="case-5"
          messages={[{ id: "m1", role: "user", content: "Hello", timestamp: "2026-12-30T10:00:00Z" }]}
        />
      );
    });

    const restartButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      (btn.textContent || "").includes("Restart This Case")
    );
    act(() => {
      restartButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const confirmDialog = container.querySelector('[data-testid="completion-restart-confirm"]');
    expect(confirmDialog?.textContent).toContain("feedback is still being generated");
    expect(confirmDialog?.textContent).toContain("Yes, wait for feedback");

    const waitBtn = Array.from(confirmDialog?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.includes("Yes, wait for feedback")
    );
    act(() => {
      waitBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(pushMock).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="completion-restart-confirm"]')).toBeNull();
  });
});
