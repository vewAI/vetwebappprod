// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { ResizableSidebar } from "@/features/chat/components/resizable-sidebar";
import {
  matchStructuredFindings,
  parseDiagnosticFindingsText,
  withStructuredFindings,
} from "@/features/cases/models/structuredFindings";
import { groupFindingsIntoPanels } from "@/features/live/utils/resultPanelGrouping";
import { TestResultsPanel, type RevealedFinding } from "@/features/live/components/test-results-panel";
import { parseRequestedKeys } from "@/features/chat/services/physFinder";
import {
  buildNurseFindingsToolDeclarations,
  formatFindingsToolResponseForNurse,
  PHYSICAL_PARAMETER_IDS,
  parseReleaseFindingsToolArgs,
} from "@/features/live/services/liveFindingsTool";
import { stripNegatedClauses } from "@/features/live/utils/nurseHandover";
import { wasTurnHandledByFindingsTool } from "@/features/live/utils/findingsLookupState";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

function makeMockDb(caseRow: Record<string, unknown>) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => (table === "cases" ? { data: caseRow, error: null } : { data: null, error: null }),
          eq: () => ({
            maybeSingle: async () =>
              table === "case_stages"
                ? {
                    data: {
                      settings: {
                        stage_type: "laboratory",
                        allow_physical_data: true,
                        allow_diagnostic_data: true,
                      },
                      stage_prompt: "",
                    },
                    error: null,
                  }
                : { data: null, error: null },
          }),
          limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    }),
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

const PEGGY_BLOCKS = [
  {
    id: "haematology",
    title: "Haematology",
    content: [
      "lymphocytes within the selected interval; monocytes just above it; eosinophils within range. sum of neutrophil, lymphocytes, monocytes and eosinophils should give WBC value",
      "Any other marker that is missing, make it up within normal limits as long as they add up",
    ].join("\n"),
  },
  {
    id: "biochemistry",
    title: "Biochemistry",
    content: [
      "| Test | Analyte | Value | Units | Reference Range | Note |",
      "| --- | --- | --- | --- | --- | --- |",
      "| Serum Biochemistry | Total Protein | 74 | g/L | 56 - 76 | Normal |",
      "| Serum Biochemistry | Albumin | 26 | g/L | 26 - 37 | Low-normal |",
      "| Serum Biochemistry | Globulin | 48 | g/L | 24 - 44 | Elevated |",
      "| Serum Biochemistry | Alkaline Phosphatase (ALP) | 2110 | U/L | 70 - 250 | High |",
    ].join("\n"),
  },
  {
    id: "thoracic_radiography",
    title: "Thoracic Radiography",
    content: "Deferred — not indicated at this stage unless airway cytology is inconclusive.",
  },
  {
    id: "broncho_alveolar_lavage_bal",
    title: "Broncho-Alveolar Lavage (BAL)",
    content: [
      "Mucus ++ 1 larva present in the BAL fluid",
      "Macrophages: 28%",
      "Neutrophils: 18%",
      "Lymphocytes: 12%",
      "Eosinophils: 40%",
      "Mast cells: 2%",
    ].join("\n"),
  },
];

describe("Live UI controls, deferred radiography isolation, Haematology directives, and BAL grouping", () => {
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
    Object.defineProperty(window, "localStorage", {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
  });

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("1. ResizableSidebar supports drag left/right, keyboard resize, double-click reset, and persistence", () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const mount = () =>
      act(() => {
        root.render(
          React.createElement(
            ResizableSidebar,
            null,
            React.createElement("div", null, "Progress Sidebar Content"),
          ),
        );
      });
    mount();
    cleanups.push(() => {
      act(() => root.unmount());
      container.remove();
    });

    const shell = container.querySelector('[data-testid="progress-sidebar-shell"]') as HTMLElement;
    const handle = container.querySelector('[data-testid="progress-sidebar-resize-handle"]') as HTMLElement;
    expect(shell.style.width).toBe("320px");
    expect(handle.getAttribute("role")).toBe("separator");
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");

    shell.getBoundingClientRect = () =>
      ({
        width: 320,
        height: 800,
        top: 0,
        left: 0,
        right: 320,
        bottom: 800,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;

    const PE = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
    act(() => {
      handle.dispatchEvent(new PE("pointerdown", { bubbles: true, button: 0, clientX: 320, clientY: 200 }));
    });
    act(() => {
      handle.dispatchEvent(new PE("pointermove", { bubbles: true, button: 0, clientX: 410, clientY: 200 }));
    });
    expect(shell.style.width).toBe("410px");
    act(() => {
      handle.dispatchEvent(new PE("pointerup", { bubbles: true, button: 0, clientX: 410, clientY: 200 }));
    });
    expect(window.localStorage.getItem("vewai:progress-sidebar-width")).toBe("410");

    // Keyboard ArrowLeft narrows by 24px
    act(() => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(shell.style.width).toBe("386px");

    // Double-click resets back to default 320px
    act(() => {
      handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(shell.style.width).toBe("320px");
  });

  it("2. Requesting chemistry / biochemistry NEVER leaks unrequested deferred Thoracic Radiography", async () => {
    // Unit check: stray generic/anatomical words ("thoracic", "deferred", "import") must not match Radiography
    expect(
      matchStructuredFindings(PEGGY_BLOCKS, "thoracic auscultation done, now can I import chemistry?").map(
        (b) => b.id,
      ),
    ).toEqual(["biochemistry"]);
    expect(
      matchStructuredFindings(PEGGY_BLOCKS, "Can I see biochemistry and haematology?").map((b) => b.id),
    ).toEqual(["haematology", "biochemistry"]);
    expect(
      matchStructuredFindings(PEGGY_BLOCKS, "hello, deferred tests for later please").map((b) => b.id),
    ).toEqual([]);

    const caseRow = {
      id: "case-peggy-biochem-rad",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        PEGGY_BLOCKS,
      ),
    };
    const db = makeMockDb(caseRow);
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-biochem-rad",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText:
            "Can we check thoracic auscultation, we will defer radiography for now, please show chemistry",
          latestUserText: "Please show biochemistry",
          assistantText: "I have added biochemistry to the panel. Thoracic radiography has been deferred.",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    const items = data.items as Array<{ label: string; panelId?: string; value: string }>;

    expect(items.some((i) => i.panelId === "biochemistry")).toBe(true);
    expect(items.some((i) => i.panelId === "radiography" || /radiograph|deferred/i.test(`${i.label} ${i.value}`))).toBe(
      false,
    );
  });

  it("3. Haematology obeys 'monocytes just above it' (red High), sums WBC, and NEVER renders instruction prose as a row", async () => {
    const caseRow = {
      id: "case-peggy-haem-prose",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        PEGGY_BLOCKS,
      ),
    };
    const db = makeMockDb(caseRow);
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-haem-prose",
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
      panelId?: string;
    }>;

    // Monocytes MUST be strictly above 0.60 × 10⁹/L and flagged high (red)
    const mono = items.find((i) => /^monocytes$/i.test(i.label));
    expect(mono).toBeDefined();
    const monoNum = Number(mono?.value.match(/\d+(?:\.\d+)?/)?.[0] ?? "0");
    expect(monoNum).toBeGreaterThan(0.6);
    expect(mono?.abnormalFlag).toBe("high");

    // WBC must equal Neutrophils + Lymphocytes + Monocytes + Eosinophils
    const numOf = (lbl: RegExp) =>
      Number(items.find((i) => lbl.test(i.label))?.value.match(/\d+(?:\.\d+)?/)?.[0] ?? "0");
    const expectedWbc = numOf(/^neutrophils$/i) + numOf(/^lymphocytes$/i) + monoNum + numOf(/^eosinophils$/i);
    expect(numOf(/^wbc$/i)).toBeCloseTo(expectedWbc, 1);

    // ZERO instruction prose rows leaked into the Result Panel
    expect(
      items.some((i) =>
        /selected interval|just above it|make it up|as long as they add up|should give wbc/i.test(
          `${i.label} ${i.value}`,
        ),
      ),
    ).toBe(false);
    expect(items.some((i) => /^haematology$/i.test(i.label))).toBe(false);
  });

  it("4. Single-line 'neutrophils 9.63; lymphocytes within...; monocytes just above it' yields crisp Neutrophils & Monocytes with zero prose rows", async () => {
    const singleLineBlock = {
      id: "haematology",
      title: "Haematology",
      content:
        "neutrophils 9.63 × 10⁹/L; lymphocytes within the selected interval; monocytes just above it; eosinophils within range. sum of neutrophil, lymphocytes, monocytes and eosinophils should give WBC value",
    };
    const db = makeMockDb({
      id: "case-peggy-haem-oneline",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        [singleLineBlock],
      ),
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-haem-oneline",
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
    const items = data.items as Array<{ label: string; value: string; abnormalFlag?: string }>;

    const neut = items.find((i) => /^neutrophils$/i.test(i.label));
    expect(neut?.value).toBe("9.63 × 10⁹/L");
    expect(neut?.abnormalFlag).toBe("high");

    const mono = items.find((i) => /^monocytes$/i.test(i.label));
    expect(Number(mono?.value.match(/\d+(?:\.\d+)?/)?.[0] ?? "0")).toBeGreaterThan(0.6);
    expect(mono?.abnormalFlag).toBe("high");

    expect(
      items.some((i) => /selected interval|just above it|should give wbc/i.test(`${i.label} ${i.value}`)),
    ).toBe(false);
  });

  it("5. Hyphenated 'Broncho-Alveolar Lavage (BAL)' keeps ALL differentials in the BAL tab with BALF ranges (no Macrophages tab, no Haematology collision)", async () => {
    // Also verify splitter keeps multi-word analyte lines inside the BAL card
    const parsedBlocks = parseDiagnosticFindingsText(
      [
        "Broncho-Alveolar Lavage (BAL)",
        "Mucus ++ 1 larva present in the BAL fluid",
        "Total nucleated cell count: 0.6 × 10⁹/L",
        "Macrophages: 28%",
        "Neutrophils: 18%",
        "Lymphocytes: 12%",
        "Eosinophils: 40%",
        "Mast cells: 2%",
      ].join("\n"),
    );
    expect(parsedBlocks).toHaveLength(1);
    expect(parsedBlocks[0].title).toBe("Broncho-Alveolar Lavage (BAL)");
    expect(parsedBlocks[0].content).toContain("Mast cells: 2%");
    expect(parsedBlocks[0].content).toContain("Total nucleated cell count: 0.6");

    const caseRow = {
      id: "case-peggy-bal",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        PEGGY_BLOCKS,
      ),
    };
    const db = makeMockDb(caseRow);
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const balRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-bal",
          stageId: "st-3",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can I have the bronchoalveolar lavage results please?",
          latestUserText: "Can I have the bronchoalveolar lavage results please?",
        }),
      }),
    );
    expect(balRes.status).toBe(200);
    const balData = await balRes.json();
    const balItems = balData.items as RevealedFinding[];

    // Every single BAL row belongs to panelId "bal" — ZERO separate "Macrophages" tab, ZERO Haematology leak
    expect(balItems.length).toBe(6);
    expect(balItems.every((i) => i.panelId === "bal")).toBe(true);
    expect(balItems.every((i) => i.key.startsWith("diag:balf:"))).toBe(true);

    const macro = balItems.find((i) => /^macrophages$/i.test(i.label));
    expect(macro?.value).toBe("28%");
    expect(macro?.referenceRange).toBe("30–60%");
    expect(macro?.abnormalFlag).toBe("low");

    const eos = balItems.find((i) => /^eosinophils$/i.test(i.label));
    expect(eos?.value).toBe("40%");
    expect(eos?.referenceRange).toBe("0–2%");
    expect(eos?.abnormalFlag).toBe("high");

    const neut = balItems.find((i) => /^neutrophils$/i.test(i.label));
    expect(neut?.value).toBe("18%");
    expect(neut?.referenceRange).toBe("0–10%");
    expect(neut?.abnormalFlag).toBe("high");

    // Grouping BAL alongside Haematology produces ONLY Haematology + BAL tabs (never a Macrophages tab)
    const haemRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-bal",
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
    const haemData = await haemRes.json();
    const combined: RevealedFinding[] = [
      ...(haemData.items as RevealedFinding[]).map((f, idx) => ({ ...f, revealedAt: idx + 1 })),
      ...balItems.map((f, idx) => ({ ...f, revealedAt: 100 + idx })),
    ];
    const panels = groupFindingsIntoPanels(combined);
    expect(panels.map((p) => p.id)).toEqual(["haematology", "bal"]);
    expect(panels.find((p) => p.id === "bal")?.items).toHaveLength(6);

    // Mount TestResultsPanel and confirm UI tabs show All, Haematology, BAL (no Macrophages tab)
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(React.createElement(TestResultsPanel, { findings: combined, defaultOpen: true }));
    });
    cleanups.push(() => {
      act(() => root.unmount());
      container.remove();
    });

    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(tabs).toEqual(["All", "Haematology", "BAL"]);
  });

  it("6. Asking for respiratory auscultation NEVER leaks Cardiac auscultation or deferred Thoracic Radiography", async () => {
    // Generic bare "auscultation" is excluded from the closed tool enum; "respiratory auscultation" maps to thoracic_auscultation
    expect(PHYSICAL_PARAMETER_IDS).not.toContain("auscultation");
    expect(
      parseReleaseFindingsToolArgs({ physical_parameters: ["respiratory auscultation"] })
        .physicalParameters,
    ).toEqual(["thoracic_auscultation"]);
    expect(parseRequestedKeys("respiratory auscultation").canonical).toEqual([
      "thoracic_auscultation",
    ]);

    // Prose words ("auscultation", "crackles", "airway", "cough") in a deferred Radiography card must NEVER match
    const blocksWithProseRad = [
      ...PEGGY_BLOCKS.filter((b) => b.id !== "thoracic_radiography"),
      {
        id: "thoracic_radiography",
        title: "Thoracic Radiography",
        content:
          "Deferred unless airway cytology is inconclusive or crackles persist on auscultation and cough worsens.",
      },
    ];
    expect(
      matchStructuredFindings(blocksWithProseRad, "Can I have respiratory auscultation?"),
    ).toEqual([]);
    expect(matchStructuredFindings(blocksWithProseRad, "Any crackles or cough?")).toEqual([]);
    expect(matchStructuredFindings(blocksWithProseRad, "Let us check the airway")).toEqual([]);
    // Genuine analyte label lookup still works
    expect(
      matchStructuredFindings(blocksWithProseRad, "What was the albumin?").map((b) => b.id),
    ).toEqual(["biochemistry"]);

    // End-to-end /api/live/findings check: asking for respiratory auscultation returns ONLY respiratory auscultation
    const caseRow = {
      id: "case-peggy-resp-ausc",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: [
        "Respiratory auscultation (at rest): Normal bronchovesicular lung sounds bilaterally; no crackles or wheezes",
        "Tracheal auscultation: Clear airflow over the trachea; negative cough reflex",
        "Rebreathing examination: Crackles audible with the rebreathing bag",
        "Cardiac auscultation: Regular rhythm, clear S1/S2 heart sounds bilaterally; no murmurs",
        "Respiratory rate: 16 breaths/min",
      ].join("\n"),
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        blocksWithProseRad,
      ),
    };
    const db = makeMockDb(caseRow);
    mockRequireUser.mockResolvedValue({
      user: { id: "u-1" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });

    const { POST } = await import("@/app/api/live/findings/route");

    // 6a) Transcript path ("Can I have respiratory auscultation?")
    const resTranscript = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-resp-ausc",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can I have respiratory auscultation?",
          latestUserText: "Can I have respiratory auscultation?",
        }),
      }),
    );
    expect(resTranscript.status).toBe(200);
    const dataTranscript = await resTranscript.json();
    const itemsTranscript = dataTranscript.items as Array<{
      label: string;
      panelId?: string;
      value: string;
    }>;
    expect(itemsTranscript.some((i) => /respiratory auscultation/i.test(i.label))).toBe(true);
    expect(itemsTranscript.some((i) => /cardiac|heart|murmur/i.test(`${i.label} ${i.value}`))).toBe(
      false,
    );
    expect(itemsTranscript.some((i) => /trachea/i.test(`${i.label} ${i.value}`))).toBe(false);
    expect(itemsTranscript.some((i) => /rebreath/i.test(`${i.label} ${i.value}`))).toBe(false);
    expect(itemsTranscript.some((i) => /respiratory rate/i.test(i.label))).toBe(false);
    expect(
      itemsTranscript.some((i) => i.panelId === "radiography" || /radiograph|deferred/i.test(`${i.label} ${i.value}`)),
    ).toBe(false);

    // 6a-ii) Asking specifically for tracheal auscultation releases ONLY tracheal auscultation
    const resTrach = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-resp-ausc",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can I have tracheal auscultation?",
          latestUserText: "Can I have tracheal auscultation?",
        }),
      }),
    );
    expect(resTrach.status).toBe(200);
    const itemsTrach = ((await resTrach.json()).items ?? []) as Array<{ label: string; value: string }>;
    expect(itemsTrach.some((i) => /tracheal auscultation/i.test(i.label))).toBe(true);
    expect(itemsTrach.some((i) => /respiratory auscultation|cardiac/i.test(i.label))).toBe(false);

    // 6b) Tool-call path (physical_parameters: ["thoracic_auscultation"])
    const resTool = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-resp-ausc",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: [],
          userText: "thoracic auscultation",
          latestUserText: "thoracic auscultation",
        }),
      }),
    );
    expect(resTool.status).toBe(200);
    const dataTool = await resTool.json();
    const itemsTool = dataTool.items as Array<{ label: string; panelId?: string; value: string }>;
    expect(itemsTool.some((i) => /respiratory auscultation/i.test(i.label))).toBe(true);
    expect(itemsTool.some((i) => /cardiac|heart|murmur/i.test(`${i.label} ${i.value}`))).toBe(false);
    expect(
      itemsTool.some((i) => i.panelId === "radiography" || /radiograph|deferred/i.test(`${i.label} ${i.value}`)),
    ).toBe(false);

    // 6c) Voice-transcript timing race grace window in wasTurnHandledByFindingsTool
    expect(
      wasTurnHandledByFindingsTool({
        lastClinicalMsgId: "msg-late-transcript",
        toolHandledMsgId: "msg-prev",
        toolHandledAtMs: 10_000,
        nowMs: 10_600,
        toolHandledStageIndex: 1,
        currentStageIndex: 1,
      }),
    ).toBe(true);
    expect(
      wasTurnHandledByFindingsTool({
        lastClinicalMsgId: "msg-later-turn",
        toolHandledMsgId: "msg-prev",
        toolHandledAtMs: 10_000,
        nowMs: 15_000,
        toolHandledStageIndex: 1,
        currentStageIndex: 1,
      }),
    ).toBe(false);
    expect(
      wasTurnHandledByFindingsTool({
        lastClinicalMsgId: "msg-late-transcript",
        toolHandledMsgId: "msg-prev",
        toolHandledAtMs: 10_000,
        nowMs: 10_600,
        toolHandledStageIndex: 1,
        currentStageIndex: 1,
        isRetryOrPanelFollowUp: true,
      }),
    ).toBe(false);
  });

  it("7. Blocks a stray Radiography row hidden inside a Biochemistry master table, strips exploratory radiography questions, and tags deferred blocks in the tool schema", async () => {
    const biochemWithStrayRad = [
      {
        id: "biochemistry",
        title: "Biochemistry",
        content: [
          "| Test | Analyte | Value | Units | Reference Range | Note |",
          "| --- | --- | --- | --- | --- | --- |",
          "| Serum Biochemistry | Total Protein | 74 | g/L | 56 - 76 | Normal |",
          "| Serum Biochemistry | Albumin | 26 | g/L | 26 - 37 | Low-normal |",
          "| Serum Biochemistry | Alkaline Phosphatase (ALP) | 2110 | U/L | 70 - 250 | High |",
          "| Thoracic Radiography | Thoracic radiographs | Deferred | | | Not indicated yet |",
        ].join("\n"),
      },
      {
        id: "thoracic_radiography",
        title: "Thoracic Radiography",
        content: "Deferred — not indicated yet.",
      },
    ];

    const db = makeMockDb({
      id: "case-peggy-stray-rad-row",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        biochemWithStrayRad,
      ),
    });
    mockRequireUser.mockResolvedValue({
      user: { id: "u-1" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-stray-rad-row",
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
    const items = ((await res.json()).items ?? []) as Array<{
      label: string;
      panelId?: string;
      value: string;
    }>;
    expect(items.some((i) => i.panelId === "biochemistry")).toBe(true);
    expect(
      items.some((i) => i.panelId === "radiography" || /radiograph|deferred/i.test(`${i.label} ${i.value}`)),
    ).toBe(false);

    // Exploratory Tutor questions & exclusions about radiography are stripped before handover
    expect(
      stripNegatedClauses("What about radiography? Should we do x-rays? Let's run biochemistry."),
    ).toBe("Let's run biochemistry");
    expect(
      stripNegatedClauses("Haematology, biochemistry, no radiography. Would thoracic radiography be useful?"),
    ).toBe("Haematology, biochemistry");

    // Automatic Tutor->Nurse handover NEVER auto-releases a deferred Radiography card
    // (even when saved in v2 JSON rows format with a "Stage 2" digit)
    const v2DeferredBlocks = [
      biochemWithStrayRad[0],
      {
        id: "thoracic_radiography",
        title: "Thoracic Radiography",
        content: "Deferred — not indicated in Stage 2 unless airway workup is inconclusive.",
        rows: [
          {
            label: "Thoracic Radiography",
            value: "Deferred — not indicated in Stage 2 unless airway workup is inconclusive.",
          },
        ],
      },
    ];
    const dbV2 = makeMockDb({
      id: "case-peggy-v2-deferred-rad",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings:
        "Respiratory auscultation (at rest): Normal bronchovesicular lung sounds bilaterally",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        v2DeferredBlocks,
      ),
    });
    mockRequireUser.mockResolvedValue({
      user: { id: "u-1" },
      role: "student",
      supabase: dbV2,
      adminSupabase: dbV2,
    });

    const resHandover = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-v2-deferred-rad",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isTutorHandover: true,
          userText: "biochemistry, thoracic radiography",
          latestUserText: "biochemistry, thoracic radiography",
        }),
      }),
    );
    expect(resHandover.status).toBe(200);
    const itemsHandover = ((await resHandover.json()).items ?? []) as Array<{
      label: string;
      panelId?: string;
      value: string;
    }>;
    expect(itemsHandover.some((i) => i.panelId === "biochemistry")).toBe(true);
    expect(
      itemsHandover.some((i) => i.panelId === "radiography" || /radiograph|deferred/i.test(`${i.label} ${i.value}`)),
    ).toBe(false);

    // Physical-only latest turn never pulls back a diagnostic block from earlier stage history
    const resPhysAfterRad = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-v2-deferred-rad",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can I have thoracic radiography?, Can I have respiratory auscultation?",
          latestUserText: "Can I have respiratory auscultation?",
        }),
      }),
    );
    expect(resPhysAfterRad.status).toBe(200);
    const itemsPhysAfterRad = ((await resPhysAfterRad.json()).items ?? []) as Array<{
      label: string;
      panelId?: string;
      value: string;
    }>;
    expect(itemsPhysAfterRad.some((i) => /respiratory auscultation/i.test(i.label))).toBe(true);
    expect(itemsPhysAfterRad.some((i) => i.panelId === "radiography")).toBe(false);

    // Nurse tool catalog explicitly flags BOTH legacy and v2 single-row deferred blocks
    const bundle = buildNurseFindingsToolDeclarations({
      personaRoleKey: "veterinary-nurse",
      structuredFindings: v2DeferredBlocks,
      stagePermissions: { allowPhysical: true, allowDiagnostics: true },
    });
    const desc = bundle?.[0]?.functionDeclarations?.[0]?.description ?? "";
    expect(desc).toMatch(/thoracic_radiography.*DEFERRED/i);
    expect(desc).toMatch(/tracheal_auscultation/i);
  });

  it("8. Simulates Fibrinogen & SAA into 'Additional' (with empty notRecorded) and simulates Peritoneal tap from Equine Nurse reference ranges", async () => {
    const db = makeMockDb({
      id: "case-peggy-saa-fib-peritoneal",
      title: "Peggy",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "Heart rate: 36 bpm",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Chronic cough",
      settings: withStructuredFindings(
        { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
        [
          {
            id: "biochemistry",
            title: "Biochemistry",
            content: "Total Protein: 74 g/L (56-76 g/L)\nAlbumin: 26 g/L (26-37 g/L)",
          },
          {
            id: "bacterial_culture_and_sensitivity",
            title: "Bacterial Culture and Sensitivity",
            content: "Bacterial Culture and Sensitivity: No significant growth",
          },
        ],
      ),
    });
    mockRequireUser.mockResolvedValue({
      user: { id: "u-1" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });

    const { POST } = await import("@/app/api/live/findings/route");

    // 8a) Fibrinogen + SAA simulated cleanly into "Additional" with ZERO "not available" notices
    const resSaaFib = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-saa-fib-peritoneal",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: [],
          userText: "fibrinogen, SAA",
          latestUserText: "fibrinogen, SAA",
        }),
      }),
    );
    expect(resSaaFib.status).toBe(200);
    const dataSaaFib = await resSaaFib.json();
    const itemsSaaFib = (dataSaaFib.items ?? []) as Array<{
      key: string;
      label: string;
      value: string;
      source: "physical" | "diagnostic";
      panelId?: string;
      panelTitle?: string;
      referenceRange?: string;
    }>;
    expect(dataSaaFib.notRecorded).toEqual([]);
    expect(itemsSaaFib.map((i) => i.label).sort()).toEqual(["Fibrinogen", "Serum Amyloid A"]);
    expect(itemsSaaFib.every((i) => i.panelId === "additional" && i.panelTitle === "Additional")).toBe(true);
    expect(itemsSaaFib.every((i) => Boolean(i.referenceRange))).toBe(true);

    // Nurse tool response confirms Fibrinogen & Serum Amyloid A were added (never saying "not_recorded")
    const toolResp = formatFindingsToolResponseForNurse({
      items: itemsSaaFib,
      previousKeys: new Set(),
      notRecorded: dataSaaFib.notRecorded,
    });
    expect(toolResp.status).toBe("added");
    expect(toolResp.newly_added_to_panel).toEqual(["Fibrinogen", "Serum Amyloid A"]);
    expect(toolResp.not_recorded).toEqual([]);

    // 8b) Peritoneal tap generates a complete normal Peritoneal Fluid profile from Equine Nurse ref ranges
    const resPeritoneal = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-saa-fib-peritoneal",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: [],
          userText: "peritoneal tap",
          latestUserText: "peritoneal tap",
          enforceWorkupOrder: true,
          revealedFindings: [
            { key: "phys:hr", label: "Heart rate", source: "physical" },
            { key: "diag:albumin", label: "Albumin", source: "diagnostic" },
          ],
        }),
      }),
    );
    expect(resPeritoneal.status).toBe(200);
    const dataPeritoneal = await resPeritoneal.json();
    const itemsPeritoneal = (dataPeritoneal.items ?? []) as Array<{
      label: string;
      panelId?: string;
      panelTitle?: string;
      referenceRange?: string;
    }>;
    expect(dataPeritoneal.notRecorded).toEqual([]);
    expect(itemsPeritoneal.length).toBeGreaterThanOrEqual(7);
    expect(itemsPeritoneal.every((i) => i.panelId === "peritoneal_fluid")).toBe(true);
    expect(itemsPeritoneal.some((i) => /^protein$/i.test(i.label) && i.referenceRange === "0–25 g/L")).toBe(true);
    expect(itemsPeritoneal.some((i) => /tncc|nucleated/i.test(i.label))).toBe(true);
    // Clean row labels without redundant "Peritoneal Fluid - " prefix
    expect(itemsPeritoneal.some((i) => /^peritoneal fluid\s*-/i.test(i.label))).toBe(false);

    // 8c) Bacterial Culture and Sensitivity displays under Bacteriology
    const resBact = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-saa-fib-peritoneal",
          stageId: "st-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: ["bacterial_culture_and_sensitivity"],
          userText: "Bacterial Culture and Sensitivity",
          latestUserText: "Bacterial Culture and Sensitivity",
        }),
      }),
    );
    expect(resBact.status).toBe(200);
    const itemsBact = ((await resBact.json()).items ?? []) as Array<{
      panelId?: string;
      panelTitle?: string;
    }>;
    expect(itemsBact.length).toBeGreaterThan(0);
    expect(itemsBact[0].panelId).toBe("microbiology");
    expect(itemsBact[0].panelTitle).toBe("Bacteriology");
  });
});
