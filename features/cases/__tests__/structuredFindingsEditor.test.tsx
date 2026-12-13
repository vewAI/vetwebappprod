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

function clickByText(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === text,
  );
  expect(button).not.toBeUndefined();
  act(() => button?.click());
}

function clickRemoveRow(rowNumber: number, testTitle = "CBC") {
  const button = container.querySelector<HTMLButtonElement>(
    `button[aria-label="Remove row ${rowNumber} from ${testTitle}"]`,
  );
  expect(button).not.toBeNull();
  act(() => button?.click());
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

  it("adds a row and clears the block status until the new row has a range", () => {
    let received: StructuredFindingBlock[] = [];
    renderEditor((next) => {
      received = next;
    });

    clickByText("+ Add row");

    const block = received[0];
    expect(block.rows).toHaveLength(2);
    expect(block.rows?.[1]).toMatchObject({ label: "New value", value: "" });
    // The new row has no range, so the block cannot claim to be normal.
    expect(block.status).toBeUndefined();
    expect(block.content).toContain("New value");
  });

  it("removes the added row, restores the count and the block status", () => {
    let received: StructuredFindingBlock[] = [];
    renderEditor((next) => {
      received = next;
    });
    clickByText("+ Add row");
    expect(received[0].rows).toHaveLength(2);

    renderEditor((next) => {
      received = next;
    }, [received[0]]);
    clickRemoveRow(2);

    const block = received[0];
    expect(block.rows).toHaveLength(1);
    expect(block.rows?.[0]).toMatchObject({ label: "WBC", status: "normal" });
    expect(block.status).toBe("normal");
    expect(block.content).not.toContain("New value");
  });

  it("recalculates the block status when the abnormal row is removed", () => {
    const blocks = parseDiagnosticFindingsText(
      [
        "CBC",
        "Parameter\tResult\tReference range",
        "WBC\t13.3 × 10⁹/L\t5.5–12.5 × 10⁹/L",
        "PCV\t38%\t32–52%",
      ].join("\n"),
    );
    expect(blocks[0].status).toBe("abnormal");

    let received: StructuredFindingBlock[] = [];
    renderEditor((next) => {
      received = next;
    }, blocks);
    clickRemoveRow(1);

    const block = received[0];
    expect(block.rows).toHaveLength(1);
    expect(block.rows?.[0]).toMatchObject({ label: "PCV", status: "normal" });
    expect(block.status).toBe("normal");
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
