// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseMarkdownPipeTableLines,
  structuredFindingEntries,
  withStructuredFindings,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";
import { parseAuthorLabDirectives } from "@/features/live/services/normalRangeSimulator";
import { DEFAULT_EQUINE_NURSE } from "@/features/personas/data/defaultNurseSpecializations";
import { TestResultsPanel, type RevealedFinding } from "@/features/live/components/test-results-panel";
import {
  buildClinicalNotesFilename,
  htmlToPlainTextNotes,
  Notepad,
  sanitizeClinicalNotesHtml,
} from "@/features/chat/components/notepad";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

const mountedCleanups: Array<() => void> = [];

function mountNode(element: React.ReactElement) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  const unmount = () => {
    act(() => {
      root.unmount();
    });
    container.remove();
  };
  mountedCleanups.push(unmount);
  return {
    container,
    getByTestId(id: string): HTMLElement {
      const el = container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (!el) throw new Error(`Missing [data-testid="${id}"]`);
      return el;
    },
    unmount,
  };
}

afterEach(() => {
  while (mountedCleanups.length > 0) {
    mountedCleanups.pop()?.();
  }
  if (typeof window.localStorage?.clear === "function") {
    window.localStorage.clear();
  }
  vi.restoreAllMocks();
});

const BIOCHEM_PIPE_TABLE = `| Test | Analyte | Value | Units | Reference Range | Note |
| --- | --- | --- | --- | --- | --- |
| Serum Biochemistry | Total Protein | 74 | g/L | 56 - 76 | Normal |
| Serum Biochemistry | Albumin | 26 | g/L | 26 - 37 | Low-normal; early/subclinical gastrointestinal loss |
| Serum Biochemistry | Globulin | 48 | g/L | 24 - 44 | Elevated; hyperglobulinaemia secondary to chronic antigenic/parasitic stimulation |
| Serum Biochemistry | Albumin:Globulin Ratio | 0.54 | | 0.6 - 1.2 | Low; decreased A:G ratio |
| Serum Biochemistry | Urea (BUN) | 5.4 | mmol/L | 3.6 - 8.9 | Normal |
| Serum Biochemistry | Creatinine | 110 | µmol/L | 70 - 150 | Normal |
| Serum Biochemistry | Alkaline Phosphatase (ALP) | 2110 | U/L | 70 - 250 | High (normally high for growing animal like yearling) |`;

describe("1. Biochemistry Markdown pipe-table parsing, partial profile auto-fill, and monocyte directives", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  it("parses multi-line and single-line flattened 6-col Markdown pipe tables cleanly without colon splits or Note spoilers", () => {
    const blocks: StructuredFindingBlock[] = [
      { id: "biochemistry", title: "Biochemistry", content: BIOCHEM_PIPE_TABLE },
    ];
    const entries = structuredFindingEntries(blocks);

    expect(entries.length).toBe(7);
    const ag = entries.find((e) => e.label === "Albumin:Globulin Ratio");
    expect(ag).toBeDefined();
    expect(ag?.value).toBe("0.54");
    expect(ag?.referenceRange).toBe("0.6 - 1.2");

    const alb = entries.find((e) => e.label === "Albumin");
    expect(alb?.value).toBe("26 g/L");
    expect(alb?.referenceRange).toBe("26 - 37");

    // Never leaks educator Note commentary or raw pipe characters
    const combined = entries.map((e) => `${e.label} ${e.value} ${e.referenceRange ?? ""}`).join("\n");
    expect(combined).not.toContain("|");
    expect(combined).not.toMatch(/gastrointestinal loss|antigenic\/parasitic|yearling/i);

    // Flattened single-line pipe table (joined with `| |`) also parses cleanly
    const flattened = BIOCHEM_PIPE_TABLE.replace(/\n/g, " ");
    const flatParsed = parseMarkdownPipeTableLines(flattened, "Biochemistry");
    expect(flatParsed.entries.length).toBe(7);
    expect(flatParsed.entries.find((e) => e.label === "Albumin:Globulin Ratio")?.value).toBe("0.54");
    expect(flatParsed.entries.find((e) => e.label === "Alkaline Phosphatase (ALP)")?.value).toBe("2110 U/L");
  });

  it("auto-completes missing Equine Biochemistry parameters from the 203 species ranges and keeps authored pipe-table rows clean", async () => {
    const blocks: StructuredFindingBlock[] = [
      { id: "biochemistry", title: "Biochemistry", content: BIOCHEM_PIPE_TABLE },
      { id: "fwec", title: "FWEC", content: "0 epg" },
    ];
    const caseRow = {
      id: "case-peggy-biochem",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        blocks,
      ),
    };
    const db = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => (table === "cases" ? { data: caseRow, error: null } : { data: null, error: null }),
            eq: () => ({
              maybeSingle: async () =>
                table === "case_stages"
                  ? { data: { settings: { stage_type: "laboratory", allow_physical_data: true, allow_diagnostic_data: true }, stage_prompt: "" }, error: null }
                  : { data: null, error: null },
            }),
            limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
        }),
      }),
    };
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-biochem",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: ["biochemistry"],
          userText: "Biochemistry",
          latestUserText: "Biochemistry",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    const items = data.items as Array<{
      label: string;
      value: string;
      referenceRange?: string;
      abnormalFlag?: string;
      panelId?: string;
    }>;

    // No raw pipe-table blobs and no educator Note spoilers
    for (const it of items) {
      expect(it.label).not.toContain("|");
      expect(it.value).not.toContain("|");
      expect(it.value).not.toMatch(/gastrointestinal loss|hyperglobulinaemia|decreased A:G/i);
    }

    // Authored abnormal biochemistry analytes preserved and flagged properly
    const ag = items.find((i) => /albumin:globulin/i.test(i.label));
    expect(ag?.value).toBe("0.54");
    expect(ag?.referenceRange).toBe("0.6 - 1.2");
    expect(ag?.abnormalFlag).toBe("low");

    const alp = items.find((i) => /alkaline phosphatase|\balp\b/i.test(i.label));
    expect(alp?.value).toBe("2110 U/L");
    expect(alp?.abnormalFlag).toBe("high");

    // Missing standard Equine Biochemistry parameters auto-filled within species reference ranges
    expect(items.some((i) => /\bglucose\b/i.test(i.label))).toBe(true);
    expect(items.some((i) => /\bsodium\b/i.test(i.label))).toBe(true);
    expect(items.some((i) => /\bpotassium\b/i.test(i.label))).toBe(true);
    expect(items.some((i) => /\bchloride\b/i.test(i.label))).toBe(true);
    expect(items.some((i) => /\bast\b/i.test(i.label))).toBe(true);
    expect(items.some((i) => /\bggt\b/i.test(i.label))).toBe(true);
    // Unrequested FWEC card never leaks in
    expect(items.some((i) => /fwec|epg/i.test(`${i.label} ${i.value}`))).toBe(false);
  });

  it("parses conversational relative directives ('monocytes should be slightly above the reference range') and flags them high in Haematology", async () => {
    const parsed = parseAuthorLabDirectives({
      text: "Make sure monocytes are slightly above the reference range, and keep neutrophils 9.63 × 10⁹/L.",
      caseId: "case-peggy-mono",
      labReferenceRanges: DEFAULT_EQUINE_NURSE.lab_reference_ranges,
    });
    const mono = parsed.find((p) => p.aliasKey === "monocytes");
    expect(mono).toBeDefined();
    expect(mono?.isNormalDirective).toBe(false);
    const monoNum = Number(mono?.value.match(/\d+(?:\.\d+)?/)?.[0] ?? "0");
    // Equine Monocytes upper limit is 0.60 × 10⁹/L
    expect(monoNum).toBeGreaterThan(0.6);

    const blocks: StructuredFindingBlock[] = [
      {
        id: "haematology",
        title: "Haematology",
        content: "Neutrophils: 9.63 × 10⁹/L\nMonocytes: slightly above the reference range",
      },
      { id: "fwec", title: "FWEC", content: "0 epg" },
    ];
    const caseRow = {
      id: "case-peggy-mono",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Cough",
      settings: withStructuredFindings(
        {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
          persona_instructions: {
            "veterinary-nurse": "Monocytes should be slightly above the reference range.",
          },
        },
        blocks,
      ),
    };
    const db = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => (table === "cases" ? { data: caseRow, error: null } : { data: null, error: null }),
            eq: () => ({
              maybeSingle: async () =>
                table === "case_stages"
                  ? { data: { settings: { stage_type: "laboratory", allow_physical_data: true, allow_diagnostic_data: true }, stage_prompt: "" }, error: null }
                  : { data: null, error: null },
            }),
            limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
        }),
      }),
    };
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-mono",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: ["haematology"],
          userText: "Haematology",
          latestUserText: "Haematology",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    const items = data.items as Array<{
      label: string;
      value: string;
      referenceRange?: string;
      abnormalFlag?: string;
    }>;

    const monoItem = items.find((i) => /^monocytes$/i.test(i.label));
    expect(monoItem).toBeDefined();
    const returnedMonoNum = Number(monoItem?.value.match(/\d+(?:\.\d+)?/)?.[0] ?? "0");
    expect(returnedMonoNum).toBeGreaterThan(0.6);
    expect(monoItem?.abnormalFlag).toBe("high");

    // Missing CBC analytes auto-filled within normal range
    expect(items.some((i) => /^lymphocytes$/i.test(i.label))).toBe(true);
    expect(items.some((i) => /^eosinophils$/i.test(i.label))).toBe(true);
    expect(items.some((i) => /^platelets$/i.test(i.label))).toBe(true);
  });
});

describe("2. Result Panel Reset Size button and clean tab labels without abnormal counts", () => {
  it("resets panel back to original size in one click and omits abnormal count numbers from bottom sheet tabs", () => {
    const findings: RevealedFinding[] = [
      {
        key: "diag:neut",
        label: "Neutrophils",
        value: "9.63 × 10⁹/L",
        referenceRange: "2.50–6.90 × 10⁹/L",
        source: "diagnostic",
        category: "Haematology",
        abnormalFlag: "high",
        revealedAt: 1,
      },
      {
        key: "diag:alp",
        label: "ALP",
        value: "2110 U/L",
        referenceRange: "10–326 IU/L",
        source: "diagnostic",
        category: "Biochemistry",
        abnormalFlag: "high",
        revealedAt: 2,
      },
    ];

    const panel = mountNode(<TestResultsPanel findings={findings} defaultOpen />);
    const popover = panel.getByTestId("result-panel-popover");

    // Bottom tabs have clean names only — NO abnormal count number badge
    expect(panel.getByTestId("result-panel-tab-all").textContent?.trim()).toBe("All");
    expect(panel.getByTestId("result-panel-tab-haematology").textContent?.trim()).toBe("Haematology");
    expect(panel.getByTestId("result-panel-tab-biochemistry").textContent?.trim()).toBe("Biochemistry");

    // Resize panel larger via handle, then click bottom-right circular-arrow Reset button -> restores default 576px width & auto height
    const handle = panel.getByTestId("result-panel-resize-handle");
    act(() => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(Number.parseInt(popover.style.width, 10)).toBeGreaterThan(576);

    act(() => {
      panel.getByTestId("result-panel-reset-size").click();
    });
    expect(popover.style.width).toBe("576px");
    expect(popover.style.height).toBe("");
  });
});

describe("3. Clinical Notes (Notepad): resize, text size, formatting toolbar, sanitizer, and .txt download", () => {
  it("formats downloadable filename as vewai.animalname.animallastname.date.time.txt", () => {
    const fixedDate = new Date(2026, 11, 11, 17, 5); // 2026-12-11 17:05
    expect(
      buildClinicalNotesFilename({
        patientName: "Peggy Sue",
        now: fixedDate,
      }),
    ).toBe("vewai.peggy.sue.2026-12-11.17-05.txt");

    expect(
      buildClinicalNotesFilename({
        patientName: "Peggy",
        ownerName: "Amanda Burns",
        now: fixedDate,
      }),
    ).toBe("vewai.peggy.burns.2026-12-11.17-05.txt");

    expect(
      buildClinicalNotesFilename({
        patientName: "Peggy",
        now: fixedDate,
      }),
    ).toBe("vewai.peggy.2026-12-11.17-05.txt");
  });

  it("sanitizes rich formatting safely and converts HTML notes cleanly to plain text", () => {
    const clean = sanitizeClinicalNotesHtml(
      '<b>Problem list</b><ul><li><span style="color:#dc2626">High ALP</span></li></ul><script>alert(1)</script>',
    );
    expect(clean).toContain("<b>Problem list</b>");
    expect(clean).toContain('style="color:#dc2626"');
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("alert(1)");

    const plain = htmlToPlainTextNotes(clean);
    expect(plain).toContain("Problem list");
    expect(plain).toContain("- High ALP");
  });

  it("supports resizing, reset size, text size scaling, toolbar arrow navigation, and .txt download", () => {
    const createUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:vewai-notes");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clickedDownloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedDownloads.push(this.download);
    });

    const view = mountNode(
      <Notepad
        isOpen
        onClose={() => {}}
        caseId="case-peggy"
        attemptId="att-1"
        patientName="Peggy"
        ownerName="Amanda Burns"
      />,
    );

    const panel = view.getByTestId("notepad-panel");
    expect(panel.style.width).toBe("448px");
    expect(panel.style.height).toBe("360px");

    // Keyboard resize wider/taller, then Reset size button restores defaults
    const handle = view.getByTestId("notepad-resize-handle");
    act(() => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(panel.style.width).toBe("480px");
    expect(panel.style.height).toBe("392px");

    act(() => {
      view.getByTestId("notepad-reset-size").click();
    });
    expect(panel.style.width).toBe("448px");
    expect(panel.style.height).toBe("360px");

    // Text size scaling A+ / reset
    expect(panel.getAttribute("data-text-scale")).toBe("sm");
    act(() => {
      view.getByTestId("notepad-text-increase").click();
    });
    expect(panel.getAttribute("data-text-scale")).toBe("md");
    act(() => {
      view.getByTestId("notepad-text-reset").click();
    });
    expect(panel.getAttribute("data-text-scale")).toBe("sm");

    // Formatting toolbar semantics & keyboard navigation
    const toolbar = view.getByTestId("notepad-formatting-toolbar");
    expect(toolbar.getAttribute("role")).toBe("toolbar");
    const buttons = Array.from(toolbar.querySelectorAll<HTMLButtonElement>("button"));
    expect(buttons.length).toBeGreaterThanOrEqual(10);
    buttons[0].focus();
    act(() => {
      buttons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(document.activeElement).toBe(buttons[1]);

    // Download button triggers .txt download with vewai.<animal>.<last>.<date>.<time>.txt
    act(() => {
      view.getByTestId("notepad-download").click();
    });
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickedDownloads).toHaveLength(1);
    expect(clickedDownloads[0]).toMatch(/^vewai\.peggy\.burns\.\d{4}-\d{2}-\d{2}\.\d{2}-\d{2}\.txt$/);
  });
});
