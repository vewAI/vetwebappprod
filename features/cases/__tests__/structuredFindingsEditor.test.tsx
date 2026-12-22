// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeCaseMedia, type CaseMediaItem } from "@/features/cases/models/caseMedia";

vi.mock("@/features/cases/components/case-media-editor", () => ({
  uploadFile: vi.fn(async () => ({ url: "https://example.org/clip.mp4", path: "clip.mp4" })),
}));
import { StructuredFindingsEditor } from "@/features/cases/components/structured-findings-editor";
import { PhysicalExamPreview } from "@/features/cases/components/physical-exam-preview";
import { RepeatTestPreparation } from "@/features/cases/components/result-preparation";
import {
  matchStructuredFindings,
  readStructuredFindings,
  parseDiagnosticFindingsText,
  withStructuredFindings,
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

it("previews a bulk physical exam, warns by line and updates without submitting", () => {
  const text = "- Heart rate: 48 bpm\n- Rectal: 38.4 °C\n- Mucous membranes pink\n- Unlisted parameter: Sample";
  act(() => root.render(<PhysicalExamPreview text={text} />));
  expect(container.querySelector("table")).toBeNull();
  expect(container.querySelector("button")?.type).toBe("button");
  clickByText("Preview Results");
  expect(container.querySelector("tbody th")?.textContent).toBe("Heart rate");
  expect(container.querySelector("tbody td")?.textContent).toBe("48 bpm");
  expect(container.textContent).toContain("Line 2");
  expect(container.textContent).toContain("Line 3");
  expect(container.textContent).toContain("Line 4");
  act(() => root.render(<PhysicalExamPreview text="- Heart rate: 42 bpm" />));
  expect(container.querySelector("tbody td")?.textContent).toBe("42 bpm");
  expect(container.querySelector("li")).toBeNull();
  clickByText("Hide Preview");
  expect(container.querySelector("table")).toBeNull();
});

it("links a library image and uploads a video to separate repeats, then unlinks without deleting", async () => {
  let items: CaseMediaItem[] = [{ id: "img", type: "image", url: "https://example.org/scan.jpg", trigger: "auto" }];
  let blocks: StructuredFindingBlock[] = [
    { id: "scope", title: "Initial endoscopy", content: "" },
    { id: "scope2", title: "Endoscopy #2", content: "" },
  ];
  const setUploading = vi.fn();
  const render = () => act(() => {
    root.render(<StructuredFindingsEditor blocks={blocks} onChange={value => { blocks = value; }}
      library={{ caseId: "sample", items, onChange: value => { items = value; }, uploading: false, setUploading }} />);
  });
  render();
  const select = container.querySelector<HTMLSelectElement>('select[aria-label="Link media to Initial endoscopy"]')!;
  act(() => {
    select.value = "img";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  render();
  expect(items[0].trigger).toBe("result");
  expect(blocks[0].mediaIds).toEqual(["img"]);
  expect(blocks[1].mediaIds).toBeUndefined();
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Upload media for Endoscopy #2"]')!;
  Object.defineProperty(input, "files", { value: [new File(["test"], "clip.mp4", { type: "video/mp4" })] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.dynamicImportSettled();
  });
  expect(setUploading.mock.calls).toEqual([[true], [false]]);
  items = normalizeCaseMedia(JSON.parse(JSON.stringify(items)));
  blocks = readStructuredFindings(JSON.parse(JSON.stringify(withStructuredFindings({}, blocks))));
  expect(items[1]).toMatchObject({ type: "video", trigger: "result" });
  expect(blocks[1].mediaIds).toEqual([items[1].id]);
  render();
  expect(container.querySelector("video")?.getAttribute("src")).toBe(items[1].url);
  clickByText("Unlink");
  expect(blocks[0].mediaIds).toEqual([]);
  expect(blocks[1].mediaIds).toEqual([items[1].id]);
  expect(items).toHaveLength(2);
});

describe("StructuredFindingsEditor rows", () => {
  it("updates only the approved test in a recheck outcome", () => {
    const onApply = vi.fn();
    act(() => root.render(<RepeatTestPreparation onApply={onApply}
      nurse={{ labReferenceRanges: { WBC: "3–7 × 10⁹/L", AST: "10–20 IU/L" } }}
      text={"Haematology\nWBC: normal\nBiochemistry\nAST: normal"} />));
    clickByText("Generate and validate results");
    clickByText("Apply reviewed results");
    expect(onApply.mock.calls[0][0]).toMatch(/^Haematology\nWBC: \d.+\nBiochemistry\nAST: normal$/);
  });

  it("previews without mutating, then persists accepted values and specimen metadata", () => {
    const onChange = vi.fn();
    const block = { id: "cbc2", title: "Haematology (Day 2)", content: "Leukogram: lymphopenia", mediaIds: ["media2"], availableFromStage: 4 };
    act(() => root.render(<StructuredFindingsEditor blocks={[block]} onChange={onChange}
      nurse={{ speciesKey: "equine", labReferenceRanges: { Lymphocytes: "2.0–4.0 × 10⁹/L" } }} />));
    clickByText("Generate and validate results");
    expect(container.textContent).toContain("low");
    clickByText("Regenerate");
    clickByText("Cancel");
    expect(container.querySelector('input[aria-label="Proposed Lymphocytes"]')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    clickByText("Generate and validate results");
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Proposed Lymphocytes"]')!;
    act(() => setInput(input, "3.0 × 10⁹/L"));
    clickByText("Apply reviewed results");
    expect(onChange).not.toHaveBeenCalled();
    act(() => setInput(input, "1.1 × 10⁹/L"));
    clickByText("Apply reviewed results");
    const saved = readStructuredFindings(withStructuredFindings({}, onChange.mock.calls[0][0]));
    expect(saved[0]).toMatchObject({ id: "cbc2", reviewed: true, mediaIds: ["media2"], availableFromStage: 4,
      rows: [{ label: "Lymphocytes", value: "1.1 × 10⁹/L", status: "abnormal" }] });
  });

  it("removes the last measurement from the saved content and preserves narrative", () => {
    for (const note of ["", "Independent narrative"]) {
      const block = { ...BLOCKS[0], content: [BLOCKS[0].content, note].filter(Boolean).join("\n") };
      let next = [block];
      renderEditor((blocks) => { next = blocks; }, [block]);
      clickRemoveRow(1);
      expect(next[0].content).toBe(note);
      expect(JSON.stringify(withStructuredFindings({}, next))).not.toContain("8.3");
    }
  });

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

  it("adds a new test card via the bottom '+ Add another test' button, preserves empty draft + spaces while typing, syncs slug id, and matches Baermann ASR variants", () => {
    function StatefulHarness() {
      const [blocks, setBlocks] = React.useState<StructuredFindingBlock[]>(BLOCKS);
      return <StructuredFindingsEditor blocks={blocks} onChange={setBlocks} />;
    }

    act(() => {
      root.render(<StatefulHarness />);
    });

    // Bottom button exists right below the existing test cards
    clickByText("+ Add another test");

    const titleInputs = container.querySelectorAll<HTMLInputElement>('input[id^="finding-title-"]');
    expect(titleInputs).toHaveLength(2);
    const newTitleInput = titleInputs[1];
    expect(newTitleInput.value).toBe("");
    expect(document.activeElement).toBe(newTitleInput);

    // Trailing space while typing multi-word heading is preserved (not stripped by trim)
    act(() => setInput(newTitleInput, "Baermann "));
    expect(container.querySelector<HTMLInputElement>("#finding-title-1")?.value).toBe("Baermann ");

    act(() => setInput(container.querySelector<HTMLInputElement>("#finding-title-1")!, "Baermann Test"));
    expect(container.querySelector<HTMLInputElement>("#finding-title-1")?.value).toBe("Baermann Test");

    // Fill in results content
    const contentArea = container.querySelector<HTMLTextAreaElement>("#finding-content-1");
    expect(contentArea).not.toBeNull();
    const taSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      taSetter?.call(contentArea, "Dictyocaulus arnfieldi larvae: Positive — L1 larvae recovered");
      contentArea!.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Preview slug reflects the typed title ("baermann_test"), not a stale "test_2"
    expect(container.textContent).toContain("baermann_test");
    expect(container.textContent).not.toContain("test_2");

    // Saving filters any blank drafts while keeping the new Baermann Test card, and matches ASR spellings
    const saved = withStructuredFindings({}, [
      ...BLOCKS,
      { id: "baermann_test", title: "Baermann Test", content: "Dictyocaulus arnfieldi larvae: Positive" },
      { id: "", title: "", content: "" },
    ]);
    const savedBlocks = (saved.structured_findings ?? []) as StructuredFindingBlock[];
    expect(savedBlocks).toHaveLength(2);
    expect(savedBlocks[1].id).toBe("baermann_test");
    expect(matchStructuredFindings(savedBlocks, "Can I have the Bairman test?").map((b) => b.id)).toEqual([
      "baermann_test",
    ]);
    expect(matchStructuredFindings(savedBlocks, "Can we run a Bearman?").map((b) => b.id)).toEqual([
      "baermann_test",
    ]);
    expect(matchStructuredFindings(savedBlocks, "Can I have the lungworm test?").map((b) => b.id)).toEqual([
      "baermann_test",
    ]);
  });

  it("shows '+ Add another test' in read-only mode when onRequestEdit is provided and unlocks editing in one click", () => {
    // Pure read-only without onRequestEdit keeps add buttons hidden
    act(() => {
      root.render(<StructuredFindingsEditor blocks={BLOCKS} onChange={() => {}} readOnly />);
    });
    expect(container.textContent).not.toContain("+ Add another test");

    // Read-only with onRequestEdit (default /case-viewer state after opening/refreshing) shows the button
    // and unlocks edit mode + adds and focuses the new blank test card in a single click
    function CaseViewerLikeHarness() {
      const [editable, setEditable] = React.useState(false);
      const [blocks, setBlocks] = React.useState<StructuredFindingBlock[]>(BLOCKS);
      return (
        <StructuredFindingsEditor
          blocks={blocks}
          onChange={setBlocks}
          readOnly={!editable}
          onRequestEdit={() => setEditable(true)}
        />
      );
    }

    act(() => {
      root.render(<CaseViewerLikeHarness />);
    });
    expect(container.textContent).toContain("+ Add another test");

    clickByText("+ Add another test");

    const titleInputs = container.querySelectorAll<HTMLInputElement>('input[id^="finding-title-"]');
    expect(titleInputs).toHaveLength(2);
    expect(titleInputs[1].readOnly).toBe(false);
    expect(document.activeElement).toBe(titleInputs[1]);
  });

  it("shows a Remove button on each test card even in read-only mode when onRequestEdit is provided, unlocks editing and removes the specific card, and isolates SAA, Fibrinogen, and multiple PCR cards", () => {
    const initial: StructuredFindingBlock[] = [
      { id: "haematology", title: "Haematology", content: "WBC: 18.2 x 10^9/L" },
      { id: "reproduction", title: "Reproduction", content: "Progesterone: 0-1 ng/mL" },
      { id: "strangles_pcr", title: "Strangles PCR", content: "Streptococcus equi PCR: Positive" },
    ];

    function RemoveHarness() {
      const [editable, setEditable] = React.useState(false);
      const [blocks, setBlocks] = React.useState<StructuredFindingBlock[]>(initial);
      return (
        <StructuredFindingsEditor
          blocks={blocks}
          onChange={setBlocks}
          readOnly={!editable}
          onRequestEdit={() => setEditable(true)}
        />
      );
    }

    act(() => {
      root.render(<RemoveHarness />);
    });

    const removeReproBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove test Reproduction"]',
    );
    expect(removeReproBtn).not.toBeNull();
    act(() => removeReproBtn?.click());

    const remainingTitles = [...container.querySelectorAll<HTMLInputElement>('input[id^="finding-title-"]')].map(
      (inp) => inp.value,
    );
    expect(remainingTitles).toEqual(["Haematology", "Strangles PCR"]);
    // Clicking Remove also unlocked edit mode
    expect(container.querySelector<HTMLInputElement>("#finding-title-0")?.readOnly).toBe(false);

    // Individual SAA, Fibrinogen, and multiple PCR cards release strictly 1-by-1 without cross-leaking
    const catalinaBlocks: StructuredFindingBlock[] = [
      { id: "haematology", title: "Haematology", content: "WBC: 18.2 x 10^9/L" },
      { id: "biochemistry", title: "Biochemistry", content: "Albumin: 29 g/L" },
      { id: "serum_amyloid_a_saa", title: "Serum Amyloid A (SAA)", content: "SAA: 420 mg/L" },
      { id: "fibrinogen", title: "Fibrinogen", content: "Fibrinogen: 7.2 g/L" },
      { id: "strangles_pcr", title: "Strangles PCR", content: "Streptococcus equi PCR: Positive" },
      { id: "ehv_1_4_pcr", title: "EHV-1/4 PCR", content: "EHV-1 and EHV-4 PCR: Negative" },
      { id: "equine_influenza_pcr", title: "Equine Influenza PCR", content: "Influenza PCR: Negative" },
    ];

    expect(matchStructuredFindings(catalinaBlocks, "Can I check SAA?").map((b) => b.id)).toEqual([
      "serum_amyloid_a_saa",
    ]);
    expect(matchStructuredFindings(catalinaBlocks, "Can I check fibrinogen?").map((b) => b.id)).toEqual([
      "fibrinogen",
    ]);
    expect(matchStructuredFindings(catalinaBlocks, "Can I run a Strangles PCR?").map((b) => b.id)).toEqual([
      "strangles_pcr",
    ]);
    expect(
      matchStructuredFindings(catalinaBlocks, "Can I have bloodwork and Strangles PCR?").map((b) => b.id),
    ).toEqual(["haematology", "biochemistry", "strangles_pcr"]);
    expect(matchStructuredFindings(catalinaBlocks, "Can I run EHV and Influenza PCR?").map((b) => b.id)).toEqual([
      "ehv_1_4_pcr",
      "equine_influenza_pcr",
    ]);
  });
});
