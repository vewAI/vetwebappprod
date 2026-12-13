// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StructuredFindingsEditor } from "@/features/cases/components/structured-findings-editor";
import {
  parseDiagnosticFindingsText,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const BLOCKS = parseDiagnosticFindingsText(
  ["CBC", "Parameter\tResult\tReference range", "WBC\t8.3 × 10⁹/L\t5.5–12.5 × 10⁹/L"].join("\n"),
);

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderEditor(onChange: (blocks: StructuredFindingBlock[]) => void, blocks = BLOCKS) {
  act(() => {
    root.render(<StructuredFindingsEditor blocks={blocks} onChange={onChange} />);
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("StructuredFindingsEditor rows", () => {
  it("shows the imported table as editable rows", () => {
    renderEditor(() => {});

    expect(container.textContent).toContain("Structured rows (1)");
    expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
    const value = container.querySelector<HTMLInputElement>('input[aria-label="Row 1 value in CBC"]');
    expect(value?.value).toBe("8.3 × 10⁹/L");
    expect(container.textContent).toContain("normal");
  });

  it("keeps content and status in step when the author corrects a value", () => {
    let received: StructuredFindingBlock[] = [];
    renderEditor((next) => {
      received = next;
    });

    const value = container.querySelector<HTMLInputElement>('input[aria-label="Row 1 value in CBC"]');
    expect(value).not.toBeNull();
    act(() => setInput(value as HTMLInputElement, "13.3 × 10⁹/L"));

    const block = received[0];
    expect(block.rows?.[0]).toMatchObject({ value: "13.3 × 10⁹/L", status: "abnormal" });
    expect(block.status).toBe("abnormal");
    // The readable text follows the rows, so legacy readers cannot show the old value.
    expect(block.content).toBe("WBC: 13.3 × 10⁹/L (5.5–12.5 × 10⁹/L)");
  });

  it("drops the status when the author clears the reference range", () => {
    let received: StructuredFindingBlock[] = [];
    renderEditor((next) => {
      received = next;
    });

    const range = container.querySelector<HTMLInputElement>(
      'input[aria-label="Row 1 reference range in CBC"]',
    );
    expect(range).not.toBeNull();
    act(() => setInput(range as HTMLInputElement, ""));

    const block = received[0];
    expect(block.rows?.[0].referenceRange).toBeUndefined();
    expect(block.rows?.[0].status).toBeUndefined();
    expect(block.status).toBeUndefined();
  });
});
