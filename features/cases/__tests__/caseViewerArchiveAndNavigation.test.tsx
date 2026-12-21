// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axios from "axios";
import CaseViewerClient from "@/app/case-viewer/CaseViewerClient";
import * as CaseViewerPageModule from "@/app/case-viewer/page";

let mockSearch = "id=peggy-case";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mockSearch),
}));
vi.mock("axios", () => ({ default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock("@/features/auth/services/authService", () => ({
  useAuth: () => ({
    isAdmin: true,
    loading: false,
    profileLoading: false,
    session: { access_token: "admin-token" },
  }),
}));
vi.mock("@/features/stages/services/stageService", () => ({ getActiveStagesForCase: async () => [] }));
vi.mock("@/features/case-selection/components/case-library", () => ({
  CaseLibrary: ({ title }: { title?: string }) => (
    <div data-testid="case-library-list">{title ?? "Cases"}</div>
  ),
}));
vi.mock("@/features/cases/components/CaseHeroImage", () => ({ CaseHeroImage: () => null }));
vi.mock("@/features/cases/components/avatar-selector", () => ({ AvatarSelector: () => null }));
vi.mock("@/features/cases/components/case-media-editor", () => ({ CaseMediaEditor: () => null }));
vi.mock("@/features/personas/components/CasePersonaSelector", () => ({
  CasePersonaSelector: () => null,
  BASE_CASE_PERSONA_ROLES: new Set(["owner", "veterinary-nurse", "veterinarian", "lab-technician"]),
  createDefaultCustomPersonaConfig: () => ({}),
  buildAdditionalPersonaRoleKey: () => "extra",
}));

const publishedCase = {
  id: "peggy-case",
  title: "Peggy Coughing Horse",
  species: "Equine",
  is_published: true,
  settings: {
    selected_persona_roles: ["owner", "veterinary-nurse"],
  },
};

describe("CaseViewerClient archive state & return-to-list navigation", () => {
  let container: HTMLElement;
  let root: Root;

  function findButton(label: string) {
    return Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
    );
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockSearch = "id=peggy-case";
    vi.mocked(axios.get).mockImplementation(async (url) => ({
      data:
        url === "/api/cases"
          ? [publishedCase]
          : url === "/api/personas/nurse"
            ? { nurse: { displayName: "Equine Nurse" } }
            : {},
    }));
    vi.mocked(axios.delete).mockResolvedValue({ data: { success: true, archived: true } });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<CaseViewerClient />);
      await Promise.resolve();
      await Promise.resolve();
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("forces dynamic rendering on /case-viewer page so static RSC payloads cannot poison the route cache", () => {
    expect(CaseViewerPageModule.dynamic).toBe("force-dynamic");
  });

  it("archiving immediately marks the case unpublished & archived, resets archive button state, and supports restore + re-archive", async () => {
    expect(findButton("Unpublish")).toBeTruthy();
    expect(findButton("Archive")).toBeTruthy();

    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    const submitSpy = vi.fn();
    form!.addEventListener("submit", submitSpy);

    // Open two-step archive confirmation
    await act(async () => {
      findButton("Archive")!.click();
    });
    const cancelBtn = findButton("Cancel")!;
    const proceedBtn = findButton("Proceed to Archive")!;
    expect(cancelBtn.type).toBe("button");
    expect(proceedBtn.type).toBe("button");
    expect(proceedBtn.closest("form")).toBeNull();

    await act(async () => {
      proceedBtn.click();
    });
    const backBtn = findButton("Back")!;
    const archiveCaseBtn = findButton("Archive Case")!;
    expect(backBtn.type).toBe("button");
    expect(archiveCaseBtn.type).toBe("button");
    expect(archiveCaseBtn.closest("form")).toBeNull();

    await act(async () => {
      archiveCaseBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Archiving MUST NEVER trigger a native HTML form submit (which aborts the DELETE request in real browsers)
    expect(submitSpy).not.toHaveBeenCalled();

    expect(axios.delete).toHaveBeenCalledWith(
      "/api/cases?id=peggy-case&mode=archive",
      expect.objectContaining({ headers: { Authorization: "Bearer admin-token" } }),
    );

    // Strictly single mutually-exclusive Archived status: only Archived badge, no Publish/Unpublish buttons, Restore replaces Archive
    const statusBadges = Array.from(container.querySelectorAll('[data-testid="case-status-badge"]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(statusBadges).toEqual(["Archived"]);
    expect(findButton("Unpublish")).toBeUndefined();
    expect(findButton("Publish")).toBeUndefined();
    expect(findButton("Archive")).toBeUndefined();
    expect(findButton("Restore")).toBeTruthy();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "This case is archived and hidden from Active Cases",
    );

    // Restore returns case cleanly to Draft with Publish + Archive available and isDeleting NOT stuck
    vi.mocked(axios.delete).mockResolvedValueOnce({ data: { success: true, restored: true } });
    await act(async () => {
      findButton("Restore")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      Array.from(container.querySelectorAll('[data-testid="case-status-badge"]')).map((el) => el.textContent?.trim()),
    ).toEqual(["Draft"]);
    expect(findButton("Publish")).toBeTruthy();
    expect(findButton("Archive")).toBeTruthy();
    await act(async () => {
      findButton("Archive")!.click();
    });
    await act(async () => {
      findButton("Proceed to Archive")!.click();
    });
    const confirmArchiveAgain = findButton("Archive Case");
    expect(confirmArchiveAgain).toBeTruthy();
    expect(confirmArchiveAgain!.disabled).toBe(false);
  });

  it("renders Back to cases & breadcrumb links to /case-viewer and immediately shows CaseLibrary when id param clears", async () => {
    const backLinks = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href="/case-viewer"]')).map(
      (a) => a.textContent?.trim(),
    );
    expect(backLinks.some((text) => text?.includes("Review and Edit Cases"))).toBe(true);
    expect(backLinks.some((text) => text?.includes("Back to cases"))).toBe(true);

    // Simulate archiving first, then navigating back to /case-viewer (empty query string)
    await act(async () => {
      findButton("Archive")!.click();
    });
    await act(async () => {
      findButton("Proceed to Archive")!.click();
    });
    await act(async () => {
      findButton("Archive Case")!.click();
      await Promise.resolve();
    });

    mockSearch = "";
    await act(async () => {
      root.render(<CaseViewerClient />);
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="case-library-list"]')?.textContent).toBe(
      "Review and Edit Cases",
    );
  });
});
