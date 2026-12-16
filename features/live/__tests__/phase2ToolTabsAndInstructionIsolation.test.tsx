// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { PersonaTabs } from "@/features/chat/components/PersonaTabs";
import { useAudioPlayer } from "../hooks/useAudioPlayer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_EQUINE_NURSE,
  isLegacyEquineSeedLabRanges,
} from "@/features/personas/data/defaultNurseSpecializations";
import { getNurseForSpecies } from "@/features/personas/services/nurseSpecializationService";
import {
  matchStructuredFindingsByIds,
  parseDiagnosticFindingsText,
  withStructuredFindings,
} from "@/features/cases/models/structuredFindings";
import {
  classifyFindingPanel,
  groupFindingsIntoPanels,
  isInstructionOrNarrativeProseChunk,
} from "@/features/live/utils/resultPanelGrouping";
import { TestResultsPanel, type RevealedFinding } from "@/features/live/components/test-results-panel";
import {
  buildFindingsQueryFromToolArgs,
  buildNurseFindingsToolDeclarations,
  formatFindingsToolResponseForNurse,
  getToolsSignature,
  parseReleaseFindingsToolArgs,
  RELEASE_FINDINGS_TOOL_NAME,
} from "@/features/live/services/liveFindingsTool";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { GeminiLiveService } from "@/features/live/services/geminiLiveService";
import type { LiveEvent } from "@/features/live/types";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

const mountedCleanups: Array<() => void> = [];

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

it("shows the tutor cue only on the available Nurse tab and clears it on selection", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  function Tabs() {
    const [active, select] = React.useState("veterinarian");
    return <PersonaTabs activePersona={active} onChange={select} cueNurse extendedTabs={[
      { key: "veterinarian", label: "Tutor" }, { key: "veterinary-nurse", label: "Nurse" },
    ]} />;
  }
  act(() => root.render(<Tabs />));
  const nurse = container.querySelector<HTMLButtonElement>('[data-testid="persona-veterinary-nurse"]')!;
  expect(nurse.querySelector('[role="status"]')?.textContent).toContain("collect results");
  expect(container.querySelectorAll("svg")).toHaveLength(1);
  act(() => nurse.click());
  expect(nurse.getAttribute("aria-selected")).toBe("true");
  expect(container.querySelector("svg")).toBeNull();
  act(() => root.unmount());
});

it("schedules adjacent 0.9x speech chunks without overlapping playback", () => {
  const start = vi.fn();
  const sources: Array<{ playbackRate: { value: number } }> = [];
  class TestContext {
    currentTime = 1;
    createAnalyser() { return { connect: vi.fn() }; }
    createBuffer(_channels: number, size: number, rate: number) {
      return { duration: size / rate, getChannelData: () => new Float32Array(size) };
    }
    createBufferSource() {
      const source = { playbackRate: { value: 1 }, connect: vi.fn(), start, stop: vi.fn(), disconnect: vi.fn() };
      sources.push(source);
      return source;
    }
    async close() {}
  }
  vi.stubGlobal("AudioContext", TestContext);
  const root = createRoot(document.createElement("div"));
  function Player() {
    const { enqueue } = useAudioPlayer();
    React.useEffect(() => {
      enqueue(new ArrayBuffer(4320)); // 90 ms of 24 kHz mono PCM16
      enqueue(new ArrayBuffer(4320));
    }, [enqueue]);
    return null;
  }
  try {
    act(() => root.render(<Player />));
    expect(sources.map(node => node.playbackRate.value)).toEqual([0.9, 0.9]);
    expect(start.mock.calls[1][0] - start.mock.calls[0][0]).toBeCloseTo(0.1, 6);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

function mountPanel(findings: RevealedFinding[]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(React.createElement(TestResultsPanel, { findings, defaultOpen: true }));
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
    rerender(nextFindings: RevealedFinding[]) {
      act(() => {
        root.render(React.createElement(TestResultsPanel, { findings: nextFindings, defaultOpen: true }));
      });
    },
    getByTestId(id: string): HTMLElement {
      const el = container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (!el) throw new Error(`Missing element [data-testid="${id}"]`);
      return el;
    },
    unmount,
  };
}

afterEach(() => {
  while (mountedCleanups.length > 0) {
    mountedCleanups.pop()?.();
  }
});

describe("1. Equine Nurse 203 lab reference ranges auto-upgrade everywhere", () => {
  it("non-destructively upgrades legacy 37-range Equine row in getNurseForSpecies while preserving custom behaviorPrompt and custom analytes", async () => {
    const legacy37: Record<string, string> = {
      PCV: "32–53%",
      WBC: "5.5–12.5 × 10⁹/L",
      Hemoglobin: "110–190 g/L",
      BUN: "3.6–8.9 mmol/L",
      "TP (peritoneal)": "< 25 g/L",
      "WBC (peritoneal)": "< 5.0 × 10⁹/L",
      "Custom Equine Marker": "0–10 U/L",
    };
    expect(isLegacyEquineSeedLabRanges(legacy37)).toBe(true);

    const updatedPayloads: Array<Record<string, unknown>> = [];
    const mockDb = {
      from: () => ({
        select: () => ({
          eq: () => ({
            limit: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "equine-row-1",
                  species_key: "equine",
                  display_name: "Sarah Mitchell",
                  behavior_prompt: "MARCO CUSTOM: Never ask questions or interpret results.",
                  skills: [],
                  lab_reference_ranges: legacy37,
                  vital_reference_ranges: DEFAULT_EQUINE_NURSE.vital_reference_ranges,
                },
                error: null,
              }),
            }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          updatedPayloads.push(payload);
          return { eq: async () => ({ error: null }) };
        },
      }),
    } as unknown as SupabaseClient;

    const nurse = await getNurseForSpecies(mockDb, "equine");
    expect(nurse).not.toBeNull();
    expect(nurse?.behaviorPrompt).toBe("MARCO CUSTOM: Never ask questions or interpret results.");
    const rangeKeys = Object.keys(nurse?.labReferenceRanges ?? {});
    expect(rangeKeys.length).toBeGreaterThanOrEqual(203);
    expect(nurse?.labReferenceRanges?.["Tracheal Wash - Neutrophil %"]).toBeTruthy();
    expect(nurse?.labReferenceRanges?.["BALF - Eosinophil %"]).toBeTruthy();
    expect(nurse?.labReferenceRanges?.["Custom Equine Marker"]).toBe("0–10 U/L");
    expect(updatedPayloads).toHaveLength(1);
    expect(Object.keys((updatedPayloads[0].lab_reference_ranges as Record<string, string>) ?? {}).length).toBeGreaterThanOrEqual(203);
  });
});

describe("2. Authoritative structured JSON findings & instruction-chunk blocking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  it("strips non-clinical references, guidance, and instruction directives during parseDiagnosticFindingsText", () => {
    const rawDoc = `
## Haematology
WBC: 12.1 × 10⁹/L (5.5–12.5)
Neutrophils: 9.63 × 10⁹/L (2.5–7.0)

## Faecal Worm Egg Count (FWEC)
Modified McMaster FWEC: 0 epg (no strongyle eggs seen)

## Nurse Instructions
Only release when the student asks directly. Do not ask interpretation questions or explain the result panel.

## References & Guidance
CANTER guidance on faecal egg counts: supports test interpretation, not a fabricated patient result.
https://moredun.org.uk/resources/fwec
`;
    const blocks = parseDiagnosticFindingsText(rawDoc);
    expect(blocks.map((b) => b.id)).toEqual(["haematology", "faecal_worm_egg_count_fwec"]);
    expect(blocks.some((b) => /instruction|reference|canter|moredun/i.test(`${b.title} ${b.content}`))).toBe(false);
  });

  it("rejects instruction/workflow prose while preserving real descriptive imaging findings", () => {
    expect(
      isInstructionOrNarrativeProseChunk(
        "Nurse instructions",
        "If the student asks for bloodwork, release haematology only when justified.",
      ),
    ).toBe(true);
    expect(
      isInstructionOrNarrativeProseChunk(
        "Workflow note",
        "Direct the student to click on next stage button after reviewing the result panel.",
      ),
    ).toBe(true);
    expect(
      isInstructionOrNarrativeProseChunk(
        "Abdominal ultrasound",
        "Moderate amount of free abdominal fluid; small intestinal wall mildly thickened.",
      ),
    ).toBe(false);
  });

  it("makes structured_findings authoritative in /api/live/findings: exact report_ids only, no details/stage_prompt/assistant-question leakage", async () => {
    const blocks = parseDiagnosticFindingsText(`
Haematology
WBC: 9.8 x10^9/L (5.5-12.5)
Neutrophils: 6.1 x10^9/L (2.5-7.0)

Faecal Worm Egg Count (FWEC)
FWEC: 0 epg (no strongyle eggs seen)

Tracheal Wash
Cytology: Marked eosinophilic inflammation (42% eosinophils)
`);
    const caseRow = {
      id: "case-peggy-structured",
      title: "Peggy Structured Case",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "Heart rate: 40 bpm",
      diagnostic_findings: "Legacy unsplit text with BAL: 50% mast cells",
      details: `
5 Diagnostics and results
5.1 Bronchoalveolar lavage (BAL): 65% neutrophils
5.2 Nurse Instructions: Do not release unless the student asks for it in Stage 2.
CANTER guidance on faecal egg counts: limitations for estimating worm burden, not a fabricated patient result.
`,
      description: "Coughing horse",
      condition: "Cough",
      settings: withStructuredFindings(
        {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
          persona_instructions: {
            "veterinary-nurse": "If the student asks for FWEC, only release FWEC. BAL: 88% macrophages.",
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
                  ? {
                      data: {
                        settings: {
                          stage_type: "laboratory",
                          allow_physical_data: true,
                          allow_diagnostic_data: true,
                        },
                        stage_prompt: "Stage 2 prompt: ask the student about BAL and tracheal wash. Baermann: 5 larvae/g.",
                      },
                      error: null,
                    }
                  : { data: null, error: null },
            }),
            limit: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      }),
    };
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");

    // (a) Tool call with exact report_ids: ["faecal_worm_egg_count_fwec"] releases ONLY FWEC
    const toolRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-structured",
          stageId: "stage-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: ["faecal_worm_egg_count_fwec"],
          userText: "Faecal Worm Egg Count (FWEC)",
          latestUserText: "Faecal Worm Egg Count (FWEC)",
          assistantText: "Would you also like tracheal wash or BAL?",
        }),
      }),
    );
    expect(toolRes.status).toBe(200);
    const toolData = await toolRes.json();
    const toolDump = (toolData.items as Array<{ label: string; value: string }>)
      .map((i) => `${i.label}: ${i.value}`)
      .join("\n");
    expect(toolDump).toMatch(/0 epg/i);
    expect(toolDump).not.toMatch(/WBC|Neutrophils|eosinophil|BAL|Baermann|CANTER|Do not release/i);

    // (b) Greeting + Nurse question mentioning tracheal wash & BAL releases NOTHING
    const greetRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-structured",
          stageId: "stage-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Hi Sarah, ready when you are.",
          latestUserText: "Hi Sarah, ready when you are.",
          assistantText: "Hello Doctor, would you like Haematology, Tracheal Wash, or BAL?",
        }),
      }),
    );
    const greetData = await greetRes.json();
    expect(greetData.items).toEqual([]);

    // (c) Unauthored thoracic_radiographs delivers the agreed WNL default without leaking details,
    //     while a genuinely unknown custom report_id reports notRecorded cleanly
    const radRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-structured",
          stageId: "stage-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: ["thoracic_radiographs"],
          userText: "",
          latestUserText: "",
        }),
      }),
    );
    const radData = await radRes.json();
    expect(radData.items).toHaveLength(1);
    expect(radData.items[0]).toMatchObject({
      label: "Radiography",
      value: "WNL / no abnormality present",
      panelId: "radiography",
      simulated: true,
    });
    expect(radData.notRecorded).toEqual([]);

    const missingRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-peggy-structured",
          stageId: "stage-2",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          isToolCall: true,
          requestedReportIds: ["nonexistent_custom_assay"],
          userText: "",
          latestUserText: "",
        }),
      }),
    );
    const missingData = await missingRes.json();
    expect(missingData.items).toEqual([]);
    expect(missingData.notRecorded).toContain("Nonexistent custom assay");
  });

  it("matches structured blocks strictly by id via matchStructuredFindingsByIds", () => {
    const blocks = parseDiagnosticFindingsText("Haematology\nWBC 9.8\n\nFWEC\n0 epg");
    expect(matchStructuredFindingsByIds(blocks, ["fwec"]).map((b) => b.id)).toEqual(["fwec"]);
    expect(matchStructuredFindingsByIds(blocks, ["unknown_id"])).toEqual([]);
  });
});

describe("3. Excel-style bottom tabs & multi-day / repeat test sheets in TestResultsPanel", () => {
  it("groups Day 1 / Day 2 and #1 / #2 serial tests into separate ordered sheet tabs", () => {
    expect(
      classifyFindingPanel({ label: "WBC", source: "diagnostic", category: "Haematology (Day 1)" }),
    ).toEqual({ id: "haematology::day_1", title: "Haematology (Day 1)", order: 1 });
    expect(
      classifyFindingPanel({ label: "WBC", source: "diagnostic", category: "Haematology (Day 2)" }),
    ).toEqual({ id: "haematology::day_2", title: "Haematology (Day 2)", order: 1 });
    expect(
      classifyFindingPanel({ label: "Strongyle eggs", source: "diagnostic", category: "FWEC #2" }),
    ).toEqual({ id: "fwec::n2", title: "Faecal Worm Egg Count (FWEC) #2", order: 6 });
    expect(
      classifyFindingPanel({ label: "WBC", source: "diagnostic", category: "Haematology Day 1 #1" }),
    ).toEqual({ id: "haematology::day_1_n1", title: "Haematology (Day 1 #1)", order: 1 });

    const panels = groupFindingsIntoPanels([
      { key: "d2", label: "WBC", value: "14.2 × 10⁹/L", source: "diagnostic", category: "Haematology (Day 2)", revealedAt: 2 },
      { key: "d1", label: "WBC", value: "9.8 × 10⁹/L", source: "diagnostic", category: "Haematology (Day 1)", revealedAt: 1 },
      { key: "f2", label: "FWEC", value: "0 epg", source: "diagnostic", category: "FWEC #2", revealedAt: 4 },
      { key: "f1", label: "FWEC", value: "450 epg", source: "diagnostic", category: "FWEC #1", revealedAt: 3 },
    ]);
    expect(panels.map((p) => p.tabLabel)).toEqual([
      "Haematology (Day 1)",
      "Haematology (Day 2)",
      "FWEC #1",
      "FWEC #2",
    ]);
  });

  it("renders wrapping bottom workbook tabs with keyboard navigation, auto-switch on new sheet, and beforematch sync", () => {
    const initialFindings: RevealedFinding[] = [
      { key: "phys:hr", label: "Heart rate", value: "42 bpm", source: "physical", revealedAt: 100 },
      { key: "diag:wbc", label: "WBC", value: "16.4 × 10⁹/L", referenceRange: "5.5–12.5 × 10⁹/L", source: "diagnostic", category: "Haematology", revealedAt: 200 },
    ];

    const panel = mountPanel(initialFindings);

    const tablist = panel.getByTestId("result-panel-tabs");
    expect(tablist.getAttribute("role")).toBe("tablist");
    expect(tablist.className).toContain("flex-wrap");

    const allTab = panel.getByTestId("result-panel-tab-all");
    const physTab = panel.getByTestId("result-panel-tab-physical");
    const haemTab = panel.getByTestId("result-panel-tab-haematology");

    // No aria-controls per WAI-ARIA / Modern Web Guidance
    expect(allTab.getAttribute("aria-controls")).toBeNull();
    expect(allTab.getAttribute("aria-selected")).toBe("true");

    // Keyboard ArrowRight moves selection and focus from All -> Physical Exam
    allTab.focus();
    act(() => {
      allTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(physTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(physTab);
    expect(panel.getByTestId("result-panel-box-physical").parentElement?.hasAttribute("hidden")).toBe(false);
    expect(panel.getByTestId("result-panel-box-haematology").parentElement?.hasAttribute("hidden")).toBe(true);

    // Keyboard End jumps to last tab (Haematology)
    act(() => {
      physTab.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(haemTab.getAttribute("aria-selected")).toBe("true");
    expect(panel.getByTestId("result-panel-box-haematology").parentElement?.hasAttribute("hidden")).toBe(false);
    expect(panel.getByTestId("result-panel-box-physical").parentElement?.hasAttribute("hidden")).toBe(true);

    // Browser Cmd+F `beforematch` on hidden Physical Exam tabpanel automatically activates Physical Exam tab
    const physTabpanel = panel.getByTestId("result-panel-box-physical").parentElement!;
    act(() => {
      physTabpanel.dispatchEvent(new Event("beforematch"));
    });
    expect(physTab.getAttribute("aria-selected")).toBe("true");

    // When a brand-new FWEC sheet arrives live, panel auto-switches to the newly arrived FWEC tab
    panel.rerender([
      ...initialFindings,
      { key: "diag:fwec", label: "FWEC", value: "0 epg", source: "diagnostic", category: "FWEC", revealedAt: 300 },
    ]);
    const fwecTab = panel.getByTestId("result-panel-tab-fwec");
    expect(fwecTab.getAttribute("aria-selected")).toBe("true");
    expect(panel.getByTestId("result-panel-box-fwec").parentElement?.hasAttribute("hidden")).toBe(false);
    expect(panel.getByTestId("result-panel-box-haematology").parentElement?.hasAttribute("hidden")).toBe(true);

    // Clicking "All" displays every sheet again
    act(() => {
      panel.getByTestId("result-panel-tab-all").click();
    });
    expect(panel.getByTestId("result-panel-box-fwec").parentElement?.hasAttribute("hidden")).toBe(false);
    expect(panel.getByTestId("result-panel-box-haematology").parentElement?.hasAttribute("hidden")).toBe(false);
  });
});

describe("4. Phase 2 Gemini Live tool-calling (`release_findings`)", () => {
  const sampleBlocks = parseDiagnosticFindingsText(`
Haematology (CBC)
WBC 9.8 x10^9/L (5.5-12.5)

Faecal Worm Egg Count
FWEC: 0 epg
`);

  it("attaches release_findings ONLY for Nurse/Lab Tech when stage unlocks data — never for Tutor or Owner", () => {
    const permsBoth = { allowPhysical: true, allowDiagnostics: true };
    const nurseTools = buildNurseFindingsToolDeclarations({
      personaRoleKey: "veterinary-nurse",
      structuredFindings: sampleBlocks,
      stagePermissions: permsBoth,
    });
    expect(nurseTools).toHaveLength(1);
    const decl = nurseTools![0].functionDeclarations[0];
    expect(decl.name).toBe(RELEASE_FINDINGS_TOOL_NAME);
    expect(decl.parameters.properties?.report_ids?.items?.enum).toEqual([
      "haematology_cbc",
      "faecal_worm_egg_count",
    ]);

    expect(
      buildNurseFindingsToolDeclarations({
        personaRoleKey: "veterinarian",
        structuredFindings: sampleBlocks,
        stagePermissions: permsBoth,
      }),
    ).toBeUndefined();
    expect(
      buildNurseFindingsToolDeclarations({
        personaRoleKey: "owner",
        structuredFindings: sampleBlocks,
        stagePermissions: permsBoth,
      }),
    ).toBeUndefined();
    expect(
      buildNurseFindingsToolDeclarations({
        personaRoleKey: "veterinary-nurse",
        structuredFindings: sampleBlocks,
        stagePermissions: { allowPhysical: false, allowDiagnostics: false },
      }),
    ).toBeUndefined();

    // Tool signature changes between exam-only Stage 1 and diagnostics Stage 2 so useGeminiLive reconnects
    const stage1Tools = buildNurseFindingsToolDeclarations({
      personaRoleKey: "veterinary-nurse",
      structuredFindings: sampleBlocks,
      stagePermissions: { allowPhysical: true, allowDiagnostics: false },
    });
    expect(getToolsSignature(stage1Tools)).not.toBe(getToolsSignature(nurseTools));
  });

  it("wires tools into buildPersonaSystemInstruction for Nurse only while preserving DISCLAIMER_SUPPRESSION", () => {
    const caseItem = {
      id: "case-1",
      title: "Peggy",
      species: "Equine",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
      structuredFindings: sampleBlocks,
    } as unknown as Case;
    const labStage = {
      id: "st-2",
      title: "Initial Investigations",
      settings: { stage_type: "laboratory", allow_physical_data: true, allow_diagnostic_data: true },
    } as unknown as Stage;

    const nurseInstr = buildPersonaSystemInstruction({
      caseItem,
      stage: labStage,
      personaRoleKey: "veterinary-nurse",
    });
    expect(nurseInstr.tools).toBeDefined();
    expect(nurseInstr.systemInstruction).toContain("RESULT PANEL TOOL (release_findings — MANDATORY)");
    expect(nurseInstr.systemInstruction).toContain("DISCLAIMER SUPPRESSION");

    const tutorInstr = buildPersonaSystemInstruction({
      caseItem,
      stage: labStage,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
    });
    expect(tutorInstr.tools).toBeUndefined();
    expect(tutorInstr.systemInstruction).not.toContain("RESULT PANEL TOOL (release_findings");
  });

  it("parses tool args and formats exact confirmed panel status (newly_added vs already_displayed vs not_recorded)", () => {
    const parsed = parseReleaseFindingsToolArgs({
      report_ids: ["faecal_worm_egg_count"],
      physical_parameters: ["respiratory auscultation"],
    });
    const query = buildFindingsQueryFromToolArgs(parsed, sampleBlocks);
    expect(query.requestedReportIds).toEqual(["faecal_worm_egg_count"]);
    expect(query.userText).toContain("Faecal Worm Egg Count");
    expect(query.userText).toContain("respiratory auscultation");

    const addedResp = formatFindingsToolResponseForNurse({
      items: [
        { key: "diag:fwec", label: "FWEC", value: "0 epg", source: "diagnostic", panelTitle: "Faecal Worm Egg Count (FWEC)" },
        { key: "phys:resp", label: "Respiratory auscultation (at rest)", value: "Normal", source: "physical" },
      ],
      previousKeys: new Set(["phys:resp"]),
    });
    expect(addedResp.status).toBe("added");
    expect(addedResp.newly_added_to_panel).toEqual(["Faecal Worm Egg Count (FWEC)"]);
    expect(addedResp.already_displayed_in_panel).toEqual(["Respiratory auscultation (at rest)"]);

    const alreadyResp = formatFindingsToolResponseForNurse({
      items: [{ key: "phys:resp", label: "Respiratory auscultation (at rest)", value: "Normal", source: "physical" }],
      previousKeys: new Set(["phys:resp"]),
    });
    expect(alreadyResp.status).toBe("already_displayed");
    expect(alreadyResp.newly_added_to_panel).toEqual([]);
    expect(alreadyResp.already_displayed_in_panel).toEqual(["Respiratory auscultation (at rest)"]);
  });

  it("emits toolCall & toolCallCancellation from GeminiLiveService and forwards sendToolResponse to session", () => {
    const events: LiveEvent[] = [];
    const service = new GeminiLiveService({
      onEvent: (ev) => events.push(ev),
    });

    const sendToolResponseSpy = vi.fn();
    (service as unknown as { session: { sendToolResponse: typeof sendToolResponseSpy } }).session = {
      sendToolResponse: sendToolResponseSpy,
    };

    const handleMessage = (service as unknown as { handleMessage: (msg: unknown) => void }).handleMessage.bind(service);
    handleMessage({
      toolCall: {
        functionCalls: [
          { id: "fc-1", name: RELEASE_FINDINGS_TOOL_NAME, args: { report_ids: ["fwec"] } },
        ],
      },
    });
    handleMessage({
      toolCallCancellation: { ids: ["fc-1"] },
    });

    expect(events).toEqual([
      {
        type: "toolCall",
        data: {
          functionCalls: [
            { id: "fc-1", name: RELEASE_FINDINGS_TOOL_NAME, args: { report_ids: ["fwec"] } },
          ],
        },
      },
      {
        type: "toolCallCancellation",
        data: { ids: ["fc-1"] },
      },
    ]);

    service.sendToolResponse([
      { id: "fc-1", name: RELEASE_FINDINGS_TOOL_NAME, response: { status: "added" } },
    ]);
    expect(sendToolResponseSpy).toHaveBeenCalledWith({
      functionResponses: [
        { id: "fc-1", name: RELEASE_FINDINGS_TOOL_NAME, response: { status: "added" } },
      ],
    });
  });
});
