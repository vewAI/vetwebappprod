import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Case } from "@/features/case-selection/models/case";

const mockCases: Case[] = [
  {
    id: "case-older",
    title: "Alpha Horse",
    description: "Older edit",
    species: "Equine",
    condition: "Cough",
    category: "Equine",
    difficulty: "Medium",
    estimatedTime: 25,
    imageUrl: "",
    isPublished: true,
    createdAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-12-01T12:00:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
  },
  {
    id: "case-newer",
    title: "Beta Horse",
    description: "Recent edit",
    species: "Equine",
    condition: "Strangles",
    category: "Equine",
    difficulty: "Hard",
    estimatedTime: 30,
    imageUrl: "",
    isPublished: false,
    createdAt: "2026-11-05T10:00:00Z",
    updatedAt: "2026-12-15T14:10:00Z",
    authorName: "Marco Duz",
    institutionName: "University of Nottingham",
  },
  {
    id: "case-unedited",
    title: "Gamma Dog",
    description: "Never edited",
    species: "Canine",
    condition: "Vomiting",
    category: "Small Animal Internal Medicine",
    difficulty: "Easy",
    estimatedTime: 20,
    imageUrl: "",
    isPublished: true,
    createdAt: "2026-11-10T10:00:00Z",
    updatedAt: undefined,
    authorName: "Ignacio",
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

vi.mock("@/features/case-selection/services/caseService", async () => {
  const actual = await vi.importActual<typeof import("@/features/case-selection/services/caseService")>(
    "@/features/case-selection/services/caseService",
  );
  return {
    ...actual,
    fetchCases: vi.fn(async () => mockCases),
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

describe("CaseLibrary Date edited column on Review and Edit Cases", () => {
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

  it("shows a sortable Date edited column in Review and Edit Cases (showAuthorship) and hides it on public /cases", async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <CaseLibrary
          title="Review and Edit Cases"
          showPublished
          showAuthorship
          includeUnpublished
          getCaseHref={(c) => `/case-viewer?id=${c.id}`}
        />,
      );
      await flush();
    });

    const headers = Array.from(container.querySelectorAll("th")).map((th) => th.textContent?.trim() ?? "");
    expect(headers).toContain("Date created");
    expect(headers).toContain("Date edited");
    expect(headers.indexOf("Date edited")).toBe(headers.indexOf("Date created") + 1);

    const text = container.textContent ?? "";
    expect(text).toContain("01 Dec 2026");
    expect(text).toContain("15 Dec 2026");
    expect(text).toContain("—");

    // Click "Date edited" header to sort ascending, then click again for descending (most recently edited first)
    const editedBtn = Array.from(container.querySelectorAll("th button")).find((b) =>
      b.textContent?.includes("Date edited"),
    ) as HTMLButtonElement | undefined;
    expect(editedBtn).toBeDefined();

    await act(async () => {
      editedBtn?.click();
      await flush();
    });
    const ascTitles = Array.from(container.querySelectorAll("tbody tr a")).map((a) => a.textContent?.trim());
    expect(ascTitles).toEqual(["Gamma Dog", "Alpha Horse", "Beta Horse"]);

    await act(async () => {
      editedBtn?.click();
      await flush();
    });
    const descTitles = Array.from(container.querySelectorAll("tbody tr a")).map((a) => a.textContent?.trim());
    expect(descTitles).toEqual(["Beta Horse", "Alpha Horse", "Gamma Dog"]);

    // Control: standard /cases list (without showAuthorship) omits Date edited
    await act(async () => {
      root?.render(<CaseLibrary getCaseHref={(c) => `/cases/${c.id}`} />);
      await flush();
    });
    const publicHeaders = Array.from(container.querySelectorAll("th")).map((th) => th.textContent?.trim() ?? "");
    expect(publicHeaders).not.toContain("Date edited");
  });

  it("maps updatedAt from settings.lastEditedAt and DB updated_at in mapDbCaseToCase", () => {
    const mapped = mapDbCaseToCase({
      id: "c1",
      title: "Peggy",
      created_at: "2026-11-01T10:00:00Z",
      updated_at: "2026-12-01T10:00:00Z",
      settings: { lastEditedAt: "2026-12-15T14:15:00Z" },
    });
    expect(mapped.createdAt).toBe("2026-11-01T10:00:00Z");
    expect(mapped.updatedAt).toBe("2026-12-15T14:15:00Z");
  });
});
