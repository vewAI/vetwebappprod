// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AutoFillSuggestionsPanel,
  resolveAutoFillFieldLabel,
} from "@/features/case-intake/components/AutoFillSuggestionsPanel";

describe("AutoFillSuggestionsPanel", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("preserves scroll position, DOM node identity, checkboxes, and expanded state across parent re-renders", async () => {
    const onApply = vi.fn();
    const onCancel = vi.fn();
    const stableSuggestions: Record<string, string | null> = {
      details: "Line 1\n".repeat(40),
      veterinarian_instructions: "Guide the learner through differentials for coughing horses.",
      nurse_instructions: null,
      tags: "   ",
    };

    function ParentHarness() {
      const [lastAutoSaveTick, setLastAutoSaveTick] = useState(0);
      return (
        <div>
          <button
            type="button"
            data-testid="simulate-autosave"
            onClick={() => setLastAutoSaveTick((n) => n + 1)}
          >
            Auto-save tick {lastAutoSaveTick}
          </button>
          <AutoFillSuggestionsPanel
            suggestions={stableSuggestions}
            isLoading={false}
            onApply={onApply}
            onCancel={onCancel}
          />
        </div>
      );
    }

    await act(async () => {
      root.render(<ParentHarness />);
    });

    const listEl = container.querySelector('[data-testid="autofill-suggestions-list"]') as HTMLDivElement;
    const detailsPreviewEl = container.querySelector('[data-testid="autofill-preview-details"]') as HTMLDivElement;
    expect(listEl).toBeTruthy();
    expect(detailsPreviewEl).toBeTruthy();

    // Null and whitespace-only suggestions are excluded from rendered rows and selection count
    expect(container.querySelector("#select-nurse_instructions")).toBeNull();
    expect(container.querySelector("#select-tags")).toBeNull();
    expect(container.textContent).toContain("2 of 2 fields selected");

    // Simulate user scrolling inside the modal list and inside a specific suggestion box
    listEl.scrollTop = 180;
    detailsPreviewEl.scrollTop = 145;

    // Uncheck "details" and expand "veterinarian_instructions"
    const detailsCheckbox = container.querySelector("#select-details") as HTMLInputElement;
    expect(detailsCheckbox.checked).toBe(true);
    await act(async () => {
      detailsCheckbox.click();
    });
    expect(detailsCheckbox.checked).toBe(false);

    const expandButtons = Array.from(container.querySelectorAll("button")).filter(
      (btn) => btn.textContent?.trim() === "Expand",
    );
    expect(expandButtons).toHaveLength(2);
    await act(async () => {
      expandButtons[1].click();
    });

    const vetPreviewEl = container.querySelector(
      '[data-testid="autofill-preview-veterinarian_instructions"]',
    ) as HTMLDivElement;
    expect(vetPreviewEl.className).not.toContain("max-h-60");

    // Trigger 3 parent re-renders (simulating repeated 5-second auto-save setLastAutoSave ticks)
    const tickButton = container.querySelector('[data-testid="simulate-autosave"]') as HTMLButtonElement;
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        tickButton.click();
      });
    }

    // Same DOM nodes stayed mounted; scroll positions were NOT reset to 0
    expect(container.querySelector('[data-testid="autofill-suggestions-list"]')).toBe(listEl);
    expect(container.querySelector('[data-testid="autofill-preview-details"]')).toBe(detailsPreviewEl);
    expect(listEl.scrollTop).toBe(180);
    expect(detailsPreviewEl.scrollTop).toBe(145);

    // Checkbox and expansion states survived the re-renders
    expect((container.querySelector("#select-details") as HTMLInputElement).checked).toBe(false);
    expect(
      (container.querySelector("#select-veterinarian_instructions") as HTMLInputElement).checked,
    ).toBe(true);
    expect(vetPreviewEl.className).not.toContain("max-h-60");

    // Applying sends exact populated field selections only
    const applyButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Apply Selected (1)"),
    ) as HTMLButtonElement;
    expect(applyButton).toBeTruthy();
    await act(async () => {
      applyButton.click();
    });
    expect(onApply).toHaveBeenCalledWith({
      details: false,
      veterinarian_instructions: true,
    });
  });

  it("supports readable field labels, expand/collapse all, select/deselect all, explicit button types, and resets on fresh suggestions", async () => {
    expect(resolveAutoFillFieldLabel("details")).toBe("Full Clinical History");
    expect(resolveAutoFillFieldLabel("veterinarian_instructions")).toBe("Veterinary Tutor Instructions");
    expect(resolveAutoFillFieldLabel("learning_objectives")).toBe("Learning Objectives (one per line)");
    expect(resolveAutoFillFieldLabel("unknown_custom_field")).toBe("unknown_custom_field");

    const firstSuggestions = {
      details: "History text",
      learning_objectives: "Objective 1\nObjective 2",
    };
    const secondSuggestions = {
      owner_background: "Concerned pony club parent",
    };

    const onApply = vi.fn();
    const onCancel = vi.fn();

    await act(async () => {
      root.render(
        <AutoFillSuggestionsPanel
          suggestions={firstSuggestions}
          isLoading={false}
          onApply={onApply}
          onCancel={onCancel}
        />,
      );
    });

    expect(container.textContent).toContain("Full Clinical History");
    expect(container.textContent).toContain("Learning Objectives (one per line)");

    // Every button inside the panel must have type="button"
    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const btn of buttons) {
      expect(btn.getAttribute("type")).toBe("button");
    }

    // Expand all removes max-h-60 from every preview
    const expandAllBtn = buttons.find((b) => b.textContent?.trim() === "Expand all") as HTMLButtonElement;
    await act(async () => {
      expandAllBtn.click();
    });
    expect(
      container.querySelector('[data-testid="autofill-preview-details"]')?.className,
    ).not.toContain("max-h-60");
    expect(
      container.querySelector('[data-testid="autofill-preview-learning_objectives"]')?.className,
    ).not.toContain("max-h-60");

    // Deselect all disables Apply Selected
    const deselectAllBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Deselect all",
    ) as HTMLButtonElement;
    await act(async () => {
      deselectAllBtn.click();
    });
    const applyBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Apply Selected (0)"),
    ) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    // Passing a brand-new suggestions object resets selection to all populated fields checked
    await act(async () => {
      root.render(
        <AutoFillSuggestionsPanel
          suggestions={secondSuggestions}
          isLoading={false}
          onApply={onApply}
          onCancel={onCancel}
        />,
      );
    });
    expect(container.textContent).toContain("1 of 1 fields selected");
    expect((container.querySelector("#select-owner_background") as HTMLInputElement).checked).toBe(true);
  });

  it("keeps AutoFillSuggestionsPanel extracted out of CaseEntryPage render body", () => {
    const pageSource = fs.readFileSync(path.join(process.cwd(), "app/case-entry/page.tsx"), "utf8");
    expect(pageSource).toContain(
      'import { AutoFillSuggestionsPanel } from "@/features/case-intake/components/AutoFillSuggestionsPanel"',
    );
    expect(pageSource).not.toMatch(/const\s+AutoFillSuggestionsPanel\s*=/);
  });
});
