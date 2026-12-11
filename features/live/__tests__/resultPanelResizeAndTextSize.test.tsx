// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  TestResultsPanel,
  type RevealedFinding,
} from "@/features/live/components/test-results-panel";

const SAMPLE_FINDINGS: RevealedFinding[] = [
  {
    key: "diag:neutrophils",
    label: "Neutrophils",
    value: "9.63 × 10⁹/L",
    referenceRange: "2.7–6.7 × 10⁹/L",
    source: "diagnostic",
    revealedAt: 1,
    abnormalFlag: "high",
  },
];

function mountPanel(findings: RevealedFinding[] = SAMPLE_FINDINGS) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(React.createElement(TestResultsPanel, { findings, defaultOpen: true }));
  });
  return {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("TestResultsPanel adjustable size and text-size controls", () => {
  beforeEach(() => {
    Object.defineProperty(window, "localStorage", {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("scales text size up/down via A+/A−, resets to 100%, and persists across remounts", () => {
    const first = mountPanel();
    const content = first.container.querySelector('[data-testid="result-panel-content"]') as HTMLElement;
    const dec = first.container.querySelector('[data-testid="result-panel-text-decrease"]') as HTMLButtonElement;
    const inc = first.container.querySelector('[data-testid="result-panel-text-increase"]') as HTMLButtonElement;
    const reset = first.container.querySelector('[data-testid="result-panel-text-reset"]') as HTMLButtonElement;

    expect(content.style.fontSize).toBe("0.75rem");
    expect(reset.textContent).toBe("100%");
    expect(dec.disabled).toBe(true);
    expect(inc.disabled).toBe(false);

    // Increase twice -> 135% (1rem)
    act(() => {
      inc.click();
    });
    act(() => {
      inc.click();
    });
    expect(content.style.fontSize).toBe("1rem");
    expect(reset.textContent).toBe("135%");
    expect(dec.disabled).toBe(false);

    // Increase once more -> max 150% (1.125rem)
    act(() => {
      inc.click();
    });
    expect(content.style.fontSize).toBe("1.125rem");
    expect(reset.textContent).toBe("150%");
    expect(inc.disabled).toBe(true);
    first.unmount();

    // Remount restores persisted 150% scale
    const second = mountPanel();
    const restoredContent = second.container.querySelector(
      '[data-testid="result-panel-content"]',
    ) as HTMLElement;
    const restoredReset = second.container.querySelector(
      '[data-testid="result-panel-text-reset"]',
    ) as HTMLButtonElement;
    expect(restoredContent.style.fontSize).toBe("1.125rem");
    expect(restoredReset.textContent).toBe("150%");

    // Clicking the percentage resets back to 100%
    act(() => {
      restoredReset.click();
    });
    expect(restoredContent.style.fontSize).toBe("0.75rem");
    expect(restoredReset.textContent).toBe("100%");
    second.unmount();
  });

  it("resizes via keyboard arrow keys on the corner handle, removes top-right expand toggle, and resets on remount", () => {
    const mounted = mountPanel();
    const popover = mounted.container.querySelector(
      '[data-testid="result-panel-popover"]',
    ) as HTMLElement;
    const expandBtn = mounted.container.querySelector(
      '[data-testid="result-panel-expand-toggle"]',
    );
    const handle = mounted.container.querySelector(
      '[data-testid="result-panel-resize-handle"]',
    ) as HTMLButtonElement;
    const footer = mounted.container.querySelector(
      '[data-testid="result-panel-footer"]',
    ) as HTMLElement;
    const resetBtn = footer.querySelector(
      '[data-testid="result-panel-reset-size"]',
    ) as HTMLButtonElement;

    expect(popover.style.width).toBe("576px");
    // Top-right expand toggle was intentionally removed
    expect(expandBtn).toBeNull();

    // Keyboard resize: ArrowLeft widens (+32px), ArrowUp increases height (+32px)
    act(() => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(popover.style.width).toBe("608px");

    const heightAfterLeft = parseInt(popover.style.height, 10);
    act(() => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(parseInt(popover.style.height, 10)).toBe(heightAfterLeft + 32);

    // Bottom-right circular-arrow reset button restores default width & auto height
    act(() => {
      resetBtn.click();
    });
    expect(popover.style.width).toBe("576px");
    expect(popover.style.height).toBe("");

    // Resize again, then remount -> starts cleanly at original smaller default size
    act(() => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(popover.style.width).toBe("608px");

    mounted.unmount();
    const remounted = mountPanel();
    const restoredPopover = remounted.container.querySelector(
      '[data-testid="result-panel-popover"]',
    ) as HTMLElement;
    expect(restoredPopover.style.width).toBe("576px");
    expect(restoredPopover.style.height).toBe("");
    remounted.unmount();
  });

  it("ignores and clears any legacy oversized localStorage size on case start and places text-size + icon-only reset in the bottom-right footer", () => {
    window.localStorage.setItem(
      "vewai:result-panel-size",
      JSON.stringify({ width: 1120, height: 820 }),
    );

    const emptyMounted = mountPanel([]);
    const emptyPopover = emptyMounted.container.querySelector(
      '[data-testid="result-panel-popover"]',
    ) as HTMLElement;
    const emptyFooter = emptyMounted.container.querySelector(
      '[data-testid="result-panel-footer"]',
    ) as HTMLElement;
    const emptyResetBtn = emptyFooter.querySelector(
      '[data-testid="result-panel-reset-size"]',
    ) as HTMLButtonElement;
    const footerTextInc = emptyFooter.querySelector(
      '[data-testid="result-panel-text-increase"]',
    ) as HTMLButtonElement;

    expect(emptyPopover.style.width).toBe("576px");
    expect(emptyPopover.style.height).toBe("");
    expect(window.localStorage.getItem("vewai:result-panel-size")).toBeNull();
    expect(emptyResetBtn).not.toBeNull();
    expect(emptyResetBtn.textContent?.trim()).toBe("");
    expect(emptyResetBtn.getAttribute("aria-label")).toMatch(/reset.*original size/i);
    expect(footerTextInc).not.toBeNull();
    emptyMounted.unmount();
  });

  it("allows enlarging freely on large screens and restores original size from the bottom-right button", () => {
    Object.defineProperty(window, "innerWidth", { value: 1800, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 1080, configurable: true });

    const mounted = mountPanel();
    const popover = mounted.container.querySelector(
      '[data-testid="result-panel-popover"]',
    ) as HTMLElement;
    const handle = mounted.container.querySelector(
      '[data-testid="result-panel-resize-handle"]',
    ) as HTMLButtonElement;
    const footer = mounted.container.querySelector(
      '[data-testid="result-panel-footer"]',
    ) as HTMLElement;
    const resetBtn = footer.querySelector(
      '[data-testid="result-panel-reset-size"]',
    ) as HTMLButtonElement;

    popover.getBoundingClientRect = () =>
      ({
        width: 576,
        height: 400,
        top: 500,
        left: 1100,
        right: 1676,
        bottom: 900,
        x: 1100,
        y: 500,
        toJSON: () => {},
      }) as DOMRect;

    const PE = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
    act(() => {
      handle.dispatchEvent(
        new PE("pointerdown", { bubbles: true, button: 0, clientX: 1100, clientY: 500 }),
      );
    });
    act(() => {
      handle.dispatchEvent(
        new PE("pointermove", { bubbles: true, button: 0, clientX: 100, clientY: 20 }),
      );
    });
    // Can grow well beyond the old 1120x820 caps on large screens
    expect(parseInt(popover.style.width, 10)).toBeGreaterThan(1400);
    expect(parseInt(popover.style.height, 10)).toBeGreaterThan(850);

    act(() => {
      handle.dispatchEvent(
        new PE("pointerup", { bubbles: true, button: 0, clientX: 100, clientY: 20 }),
      );
    });

    // Clicking the bottom-right Original size button immediately snaps back to 576px & auto height
    act(() => {
      resetBtn.click();
    });
    expect(popover.style.width).toBe("576px");
    expect(popover.style.height).toBe("");
    mounted.unmount();
  });

  it("supports pointer drag resizing without accidentally closing the panel", () => {
    const mounted = mountPanel();
    const popover = mounted.container.querySelector(
      '[data-testid="result-panel-popover"]',
    ) as HTMLElement;
    const handle = mounted.container.querySelector(
      '[data-testid="result-panel-resize-handle"]',
    ) as HTMLButtonElement;

    // Mock initial bounding box
    popover.getBoundingClientRect = () =>
      ({
        width: 576,
        height: 400,
        top: 200,
        left: 600,
        right: 1176,
        bottom: 600,
        x: 600,
        y: 200,
        toJSON: () => {},
      }) as DOMRect;

    const PE = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
    act(() => {
      handle.dispatchEvent(
        new PE("pointerdown", { bubbles: true, button: 0, clientX: 600, clientY: 200 }),
      );
    });
    act(() => {
      handle.dispatchEvent(
        new PE("pointermove", { bubbles: true, button: 0, clientX: 480, clientY: 110 }),
      );
    });
    // Dragging left by 120px and up by 90px increases width & height cleanly
    expect(popover.style.width).toBe("696px");
    expect(popover.style.height).toBe("490px");

    act(() => {
      handle.dispatchEvent(
        new PE("pointerup", { bubbles: true, button: 0, clientX: 480, clientY: 110 }),
      );
    });
    // Panel stays open after drag release
    expect(
      mounted.container.querySelector('[data-testid="result-panel-popover"]'),
    ).not.toBeNull();
    mounted.unmount();
  });
});
