import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Case } from "@/features/case-selection/models/case";

const mockCases: Case[] = [
  {
    id: "pub-1",
    title: "Peggy Published",
    description: "Active published equine case",
    species: "Equine",
    condition: "Cough",
    category: "Equine",
    difficulty: "Medium",
    estimatedTime: 25,
    imageUrl: "",
    isPublished: true,
    isArchived: false,
    createdAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-12-10T10:00:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
  },
  {
    id: "pub-2",
    title: "Milo Published",
    description: "Active published canine case",
    species: "Canine",
    condition: "Vomiting",
    category: "Small Animal Internal Medicine",
    difficulty: "Easy",
    estimatedTime: 20,
    imageUrl: "",
    isPublished: true,
    isArchived: false,
    createdAt: "2026-11-05T10:00:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
  },
  {
    id: "draft-1",
    title: "Catalina Draft",
    description: "Unpublished work in progress",
    species: "Equine",
    condition: "Strangles",
    category: "Equine",
    difficulty: "Hard",
    estimatedTime: 30,
    imageUrl: "",
    isPublished: false,
    isArchived: false,
    createdAt: "2026-12-01T10:00:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
  },
  {
    id: "arch-1",
    title: "Retired Old Case",
    description: "Archived legacy case",
    species: "Equine",
    condition: "Colic",
    category: "Equine",
    difficulty: "Medium",
    estimatedTime: 25,
    imageUrl: "",
    isPublished: false,
    isArchived: true,
    createdAt: "2026-09-01T10:00:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
  },
];

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => React.createElement("img", props),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));

const mockAuth = { user: { id: "admin-1" }, role: "admin" as const };
vi.mock("@/features/auth/services/authService", () => ({
  useAuth: () => mockAuth,
}));

const fetchCasesMock = vi.fn(async () => mockCases);

vi.mock("@/features/case-selection/services/caseService", async () => {
  const actual = await vi.importActual<typeof import("@/features/case-selection/services/caseService")>(
    "@/features/case-selection/services/caseService",
  );
  return {
    ...actual,
    fetchCases: (...args: Parameters<typeof actual.fetchCases>) =>
      (fetchCasesMock as unknown as typeof actual.fetchCases)(...args),
    fetchDisciplines: vi.fn(async () => ["Equine", "Small Animal Internal Medicine"]),
  };
});

import { CaseLibrary } from "@/features/case-selection/components/case-library";
import { mapDbCaseToCase } from "@/features/case-selection/services/caseService";

async function flush() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function getRowTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("tbody tr a")).map((a) => a.textContent?.trim() ?? "");
}

describe("CaseLibrary multi-select Status filter on Review and Edit Cases", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchCasesMock.mockClear();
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
  });

  it("defaults to Active cases (Published + Drafts), supports arbitrary checkbox combinations (e.g. Drafts & Archived), quick presets, and Escape/outside dismiss", async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <CaseLibrary
          title="Review and Edit Cases"
          showPublished
          showAuthorship
          showStatusFilter
          includeUnpublished
          getCaseHref={(c) => `/case-viewer?id=${c.id}`}
        />,
      );
      await flush();
    });

    expect(fetchCasesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        includeUnpublished: true,
        includeArchived: true,
      }),
    );

    // Default view: Active Cases (2 published + 1 draft = 3); archived case is hidden
    const trigger = container.querySelector('[data-testid="case-status-filter-trigger"]') as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain("Active Cases (3)");
    expect(getRowTitles(container)).toEqual(["Catalina Draft", "Milo Published", "Peggy Published"]);

    // Open checkbox dropdown
    await act(async () => {
      trigger?.click();
      await flush();
    });
    const panel = container.querySelector('[data-testid="case-status-filter-panel"]') as HTMLElement | null;
    expect(panel).not.toBeNull();
    expect(panel?.className).toContain("sm:min-w-[330px]");
    const quickRow = container.querySelector('[data-testid="status-quick-select-row"]') as HTMLElement | null;
    expect(quickRow?.className).toContain("flex-nowrap");
    expect(quickRow?.className).toContain("whitespace-nowrap");

    // Uncheck Published first -> ONLY Unpublished (Drafts) is checked.
    // Archived cases MUST NOT appear under Unpublished (Drafts) even though isPublished is false.
    const pubBox = container.querySelector('[data-testid="status-checkbox-published"]') as HTMLInputElement;
    const archBox = container.querySelector('[data-testid="status-checkbox-archived"]') as HTMLInputElement;
    expect(pubBox.checked).toBe(true);
    expect(archBox.checked).toBe(false);

    await act(async () => {
      pubBox.click();
      await flush();
    });
    expect(container.querySelector('[data-testid="case-status-filter-panel"]')).not.toBeNull();
    expect(trigger?.textContent).toContain("Unpublished / Drafts (1)");
    expect(getRowTitles(container)).toEqual(["Catalina Draft"]);

    // Now also check Archived -> Drafts & Archived (2)
    await act(async () => {
      archBox.click();
      await flush();
    });
    expect(container.querySelector('[data-testid="case-status-filter-panel"]')).not.toBeNull();
    expect(trigger?.textContent).toContain("Drafts & Archived (2)");
    expect(getRowTitles(container)).toEqual(["Catalina Draft", "Retired Old Case"]);
    // Archived row displays an explicit "Archived" badge in the Published column
    expect(container.querySelector('[aria-label="Archived"]')?.textContent).toBe("Archived");

    // Quick preset: Published only
    const pubPreset = container.querySelector('[data-testid="status-preset-published"]') as HTMLButtonElement;
    await act(async () => {
      pubPreset.click();
      await flush();
    });
    expect(trigger?.textContent).toContain("Published (2)");
    expect(getRowTitles(container)).toEqual(["Milo Published", "Peggy Published"]);

    // Quick preset: All Cases
    const allPreset = container.querySelector('[data-testid="status-preset-all"]') as HTMLButtonElement;
    await act(async () => {
      allPreset.click();
      await flush();
    });
    expect(trigger?.textContent).toContain("All Cases (4)");
    expect(getRowTitles(container)).toEqual([
      "Catalina Draft",
      "Milo Published",
      "Peggy Published",
      "Retired Old Case",
    ]);

    // Quick preset: back to Active
    const activePreset = container.querySelector('[data-testid="status-preset-active"]') as HTMLButtonElement;
    await act(async () => {
      activePreset.click();
      await flush();
    });
    expect(trigger?.textContent).toContain("Active Cases (3)");

    // Pressing Escape closes panel and restores focus to trigger
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await flush();
    });
    expect(container.querySelector('[data-testid="case-status-filter-panel"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("omits the Status filter on public /cases and keeps includeArchived false", async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<CaseLibrary getCaseHref={(c) => `/cases/${c.id}`} />);
      await flush();
    });

    expect(container.querySelector('[data-testid="case-status-filter-trigger"]')).toBeNull();
    expect(fetchCasesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        includeUnpublished: false,
        includeArchived: false,
      }),
    );
  });

  it("maps settings.archived (object or JSON string) onto Case.isArchived in mapDbCaseToCase", () => {
    expect(mapDbCaseToCase({ id: "a", title: "A", settings: { archived: true } }).isArchived).toBe(true);
    expect(mapDbCaseToCase({ id: "b", title: "B", settings: { archived: "true" } }).isArchived).toBe(true);
    expect(mapDbCaseToCase({ id: "b2", title: "B2", settings: JSON.stringify({ archived: true }) }).isArchived).toBe(true);
    expect(mapDbCaseToCase({ id: "c", title: "C", settings: { archived: false } }).isArchived).toBe(false);
    expect(mapDbCaseToCase({ id: "d", title: "D" }).isArchived).toBe(false);
  });
});
