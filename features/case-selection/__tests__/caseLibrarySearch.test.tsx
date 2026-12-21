// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Case } from "@/features/case-selection/models/case";

const mockCases: Case[] = [
  {
    id: "case-rhabdo",
    title: "Storm — Stiff Gait After Exercise",
    description: "Sport horse reluctant to move after galloping.",
    species: "Equine",
    condition: "Exertional rhabdomyolysis",
    category: "Equine",
    difficulty: "Hard",
    estimatedTime: 30,
    imageUrl: "",
    tags: ["muscle disease", "myopathy", "equine"],
    isPublished: true,
    isArchived: false,
    createdAt: "2026-10-15T09:00:00Z",
    updatedAt: "2026-12-18T11:30:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
    ownerBackground: "Owner noticed dark urine after fast work.",
  },
  {
    id: "case-peggy",
    title: "Peggy — Chronic Cough",
    description: "Yearling filly coughing at pasture.",
    species: "Equine",
    condition: "Dictyocaulus arnfieldi (Lungworm)",
    category: "Equine",
    difficulty: "Medium",
    estimatedTime: 25,
    imageUrl: "",
    tags: ["respiratory", "parasitology", "equine"],
    isPublished: true,
    isArchived: false,
    createdAt: "2026-11-20T10:00:00Z",
    updatedAt: "2026-12-10T10:00:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
    // Mentions rhabdomyolysis ONLY inside long body notes (differential list) — must NOT match default search!
    details: "Differential note: unlike rhabdomyolysis, this patient has normal muscle enzymes.",
  },
  {
    id: "case-milo",
    title: "Milo — Acute Vomiting",
    description: "Young Labrador with sudden vomiting.",
    species: "Canine",
    condition: "Foreign body obstruction",
    category: "Small Animal Surgery",
    difficulty: "Easy",
    estimatedTime: 20,
    imageUrl: "",
    tags: ["gastrointestinal", "surgery"],
    isPublished: false,
    isArchived: false,
    createdAt: "2026-12-05T14:00:00Z",
    updatedAt: undefined,
    authorName: "Ignacio",
    institutionName: "Royal Veterinary College",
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

vi.mock("@/features/case-selection/services/caseService", async () => {
  const actual = await vi.importActual<typeof import("@/features/case-selection/services/caseService")>(
    "@/features/case-selection/services/caseService",
  );
  return {
    ...actual,
    fetchCases: vi.fn(async () => mockCases),
    fetchDisciplines: vi.fn(async () => ["Equine", "Small Animal Surgery"]),
  };
});

import { CaseLibrary } from "@/features/case-selection/components/case-library";

async function flush() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function getRowTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("tbody tr a")).map((a) => a.textContent?.trim() ?? "");
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("CaseLibrary keyword search bar and collapsible Advanced panel", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

  it("searches curated metadata (diagnosis, tags, title, institution) without noisy full-text matches unless Full case text is enabled", async () => {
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

    const searchInput = container.querySelector(
      '[data-testid="case-keyword-search-input"]',
    ) as HTMLInputElement;
    const advancedBtn = container.querySelector(
      '[data-testid="case-search-advanced-toggle"]',
    ) as HTMLButtonElement;

    expect(searchInput).not.toBeNull();
    expect(advancedBtn.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[data-testid="case-search-advanced-panel"]')).toBeNull();

    // Searching "rhabdomyolysis" matches Storm (primary condition), NOT Peggy (only mentioned inside body details)
    await act(async () => {
      setInputValue(searchInput, "rhabdomyolysis");
      await flush();
    });
    expect(getRowTitles(container)).toEqual(["Storm — Stiff Gait After Exercise"]);

    // Searching "muscle disease" matches Storm via tags
    await act(async () => {
      setInputValue(searchInput, "muscle disease");
      await flush();
    });
    expect(getRowTitles(container)).toEqual(["Storm — Stiff Gait After Exercise"]);

    // Open Advanced panel and enable Full case text -> now "rhabdomyolysis" also finds Peggy
    await act(async () => {
      advancedBtn.click();
      await flush();
    });
    expect(advancedBtn.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-testid="case-search-advanced-panel"]')).not.toBeNull();

    const fullTextBox = container.querySelector('[data-testid="search-scope-fullText"]') as HTMLInputElement;
    expect(fullTextBox.checked).toBe(false);

    await act(async () => {
      setInputValue(searchInput, "rhabdomyolysis");
      fullTextBox.click();
      await flush();
    });
    expect(getRowTitles(container)).toEqual(["Peggy — Chronic Cough", "Storm — Stiff Gait After Exercise"]);
    expect(container.querySelector('[data-testid="case-search-advanced-count"]')?.textContent).toBe("1");

    // Clear all resets both query and advanced filters
    const clearAllBtn = container.querySelector('[data-testid="case-search-clear-all"]') as HTMLButtonElement;
    await act(async () => {
      clearAllBtn.click();
      await flush();
    });
    expect(searchInput.value).toBe("");
    expect(fullTextBox.checked).toBe(false);
    expect(getRowTitles(container)).toEqual([
      "Milo — Acute Vomiting",
      "Peggy — Chronic Cough",
      "Storm — Stiff Gait After Exercise",
    ]);
  });

  it("supports filtering by institution, author, difficulty, date range, and clickable tags inside Advanced", async () => {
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

    const advancedBtn = container.querySelector(
      '[data-testid="case-search-advanced-toggle"]',
    ) as HTMLButtonElement;
    await act(async () => {
      advancedBtn.click();
      await flush();
    });

    // Filter by Institution
    const instInput = container.querySelector('[data-testid="advanced-institution-input"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(instInput, "Royal Veterinary");
      await flush();
    });
    expect(getRowTitles(container)).toEqual(["Milo — Acute Vomiting"]);

    // Clear institution, filter by Date edited range (Storm edited 18 Dec, Peggy edited 10 Dec, Milo never edited)
    await act(async () => {
      setInputValue(instInput, "");
      const dateFieldSelect = container.querySelector(
        '[data-testid="advanced-date-field-select"]',
      ) as HTMLSelectElement;
      const dateFrom = container.querySelector('[data-testid="advanced-date-from-input"]') as HTMLInputElement;
      setSelectValue(dateFieldSelect, "edited");
      setInputValue(dateFrom, "2026-12-15");
      await flush();
    });
    expect(getRowTitles(container)).toEqual(["Storm — Stiff Gait After Exercise"]);

    // Reset and filter by clickable tag chip + difficulty
    const clearAllBtn = container.querySelector('[data-testid="case-search-clear-all"]') as HTMLButtonElement;
    await act(async () => {
      clearAllBtn.click();
      await flush();
    });

    const equineTag = container.querySelector('[data-testid="advanced-tag-equine"]') as HTMLButtonElement;
    const difficultySelect = container.querySelector(
      '[data-testid="advanced-difficulty-select"]',
    ) as HTMLSelectElement;
    await act(async () => {
      equineTag.click();
      setSelectValue(difficultySelect, "Medium");
      await flush();
    });
    expect(equineTag.getAttribute("aria-pressed")).toBe("true");
    expect(getRowTitles(container)).toEqual(["Peggy — Chronic Cough"]);
    expect(container.querySelector('[data-testid="case-search-advanced-count"]')?.textContent).toBe("2");
  });

  it("omits the admin keyword search bar on public /cases (when showAuthorship is false)", async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<CaseLibrary getCaseHref={(c) => `/cases/${c.id}`} />);
      await flush();
    });

    expect(container.querySelector('[data-testid="case-keyword-search-input"]')).toBeNull();
    expect(container.querySelector('[data-testid="case-search-advanced-toggle"]')).toBeNull();
  });
});
