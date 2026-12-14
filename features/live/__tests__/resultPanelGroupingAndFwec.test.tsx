import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  classifyFindingPanel,
  evaluateAbnormalFlag,
  groupFindingsIntoPanels,
  isResourceOrUrlEntry,
  splitInlineReferenceRange,
  stripUrlsAndCitations,
} from "@/features/live/utils/resultPanelGrouping";
import { TestResultsPanel, type RevealedFinding } from "@/features/live/components/test-results-panel";
import { extractDiagPairs, isGarbageEntry, extractFindingsFromDetails } from "@/app/api/live/findings/route";
import { isLikelyNonEnglish } from "@/features/live/utils/transcriptLanguage";
import { filterLivePersonaText } from "@/features/live/utils/filterLiveResponse";
import { ProgressSidebar } from "@/features/chat/components/progress-sidebar";
import { normalizeExtractedStages } from "@/features/stages/services/stageExtractor";
import { DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE, type Stage } from "@/features/stages/types";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Case } from "@/features/case-selection/models/case";

describe("Result Panel grouping, 3-column lab layout, abnormal red flags, FWEC URL stripping & defaults", () => {
  it("orders simultaneous bloodwork as Haematology -> Biochemistry -> Additional, preserves exact request order across separate requests, uses Bacteriology & concise FWEC labels, centers Value on a single row, and highlights abnormal rows in red", () => {
    // Simultaneous batch (all bloodwork at revealedAt: 100) puts Haematology -> Biochemistry -> Additional;
    // subsequent separate requests (FWEC -> Baermann -> Tracheal Wash -> Bacteriology) follow exact request order.
    const mixed: RevealedFinding[] = [
      // Deliberately list Biochemistry BEFORE Haematology at the same batch timestamp to verify tie-breaker
      { key: "diag:ast", label: "AST", value: "620 U/L", referenceRange: "150–400 U/L", source: "diagnostic", revealedAt: 100 },
      { key: "diag:glucose", label: "Glucose", value: "5.2 mmol/L", referenceRange: "4.2–7.8 mmol/L", source: "diagnostic", revealedAt: 100 },
      { key: "diag:albumin", label: "Albumin", value: "24 g/L", referenceRange: "29–38 g/L", source: "diagnostic", revealedAt: 100 },
      { key: "diag:wbc", label: "WBC", value: "14.8 × 10⁹/L (ref: 5.5–12.5 × 10⁹/L)", source: "diagnostic", revealedAt: 100 },
      { key: "diag:pcv", label: "PCV", value: "38%", referenceRange: "32–48%", source: "diagnostic", revealedAt: 100 },
      { key: "diag:eosinophils", label: "Eosinophils", value: "1.4 × 10⁹/L", referenceRange: "0.0–0.8 × 10⁹/L", source: "diagnostic", revealedAt: 100 },
      { key: "diag:saa", label: "Serum Amyloid A", value: "8 mg/L", referenceRange: "< 20 mg/L", source: "diagnostic", revealedAt: 100 },
      { key: "diag:fib", label: "Fibrinogen", value: "3.1 g/L", referenceRange: "1–5 g/L", source: "diagnostic", revealedAt: 100 },
      { key: "diag:acth", label: "Resting ACTH", value: "22 pg/mL", referenceRange: "< 30 pg/mL", source: "diagnostic", revealedAt: 100 },
      { key: "diag:fwec", label: "Faecal worm egg count (FWEC) or faecal egg count", value: "350 epg", referenceRange: "< 200 epg", source: "diagnostic", revealedAt: 200 },
      { key: "diag:baermann", label: "Baermann test", value: "Dictyocaulus arnfieldi larvae detected", source: "diagnostic", revealedAt: 300 },
      { key: "diag:tw_eos", label: "Eosinophils", value: "28% (elevated)", category: "Tracheal wash", source: "diagnostic", revealedAt: 400 },
      { key: "diag:bact", label: "Bacterial culture and sensitivity", value: "No significant growth", category: "Bacterial culture and sensitivity", source: "diagnostic", revealedAt: 500 },
      { key: "phys:rr", label: "Respiratory rate", value: "16 breaths/min", referenceRange: "8–16 breaths/min", source: "physical", revealedAt: 50 },
    ];

    const panels = groupFindingsIntoPanels(mixed);
    expect(panels.map((p) => p.id)).toEqual([
      "physical",
      "haematology",
      "biochemistry",
      "additional",
      "fwec",
      "baermann",
      "tracheal_wash",
      "microbiology",
    ]);

    // Separate sequential requests strictly follow the order requested (even if FWEC is requested before Haematology)
    const sequential = groupFindingsIntoPanels([
      { key: "seq:fwec", label: "FWEC", value: "0 epg", source: "diagnostic", revealedAt: 10 },
      { key: "seq:bio", label: "Albumin", value: "32 g/L", source: "diagnostic", revealedAt: 20 },
      { key: "seq:haem", label: "PCV", value: "38%", source: "diagnostic", revealedAt: 30 },
    ]);
    expect(sequential.map((p) => p.id)).toEqual(["fwec", "biochemistry", "haematology"]);

    const haem = panels.find((p) => p.id === "haematology")!;
    expect(haem.items.map((i) => i.label)).toEqual(["PCV", "WBC", "Eosinophils"]);
    expect(haem.items.find((i) => i.label === "WBC")?.referenceRange).toBe("5.5–12.5 × 10⁹/L");
    expect(haem.items.find((i) => i.label === "WBC")?.abnormalFlag).toBe("high");
    expect(haem.items.find((i) => i.label === "PCV")?.abnormalFlag).toBe("normal");
    expect(haem.abnormalCount).toBe(2);

    const biochem = panels.find((p) => p.id === "biochemistry")!;
    expect(biochem.items.find((i) => i.label === "AST")?.abnormalFlag).toBe("high");
    expect(biochem.items.find((i) => i.label === "Albumin")?.abnormalFlag).toBe("low");
    expect(biochem.items.find((i) => i.label === "Glucose")?.abnormalFlag).toBe("normal");

    const additional = panels.find((p) => p.id === "additional")!;
    expect(additional.title).toBe("Additional");
    expect(additional.tabLabel).toBe("Additional");
    expect(additional.items.map((i) => i.label)).toEqual(["Serum Amyloid A", "Fibrinogen", "Resting ACTH"]);

    const fwec = panels.find((p) => p.id === "fwec")!;
    expect(fwec.title).toBe("Faecal Worm Egg Count (FWEC)");
    expect(fwec.items[0].label).toBe("Faecal worm egg count");
    expect(fwec.items[0].abnormalFlag).toBe("high");

    const bacteriology = panels.find((p) => p.id === "microbiology")!;
    expect(bacteriology.title).toBe("Bacteriology");
    expect(bacteriology.tabLabel).toBe("Bacteriology");

    const html = renderToStaticMarkup(<TestResultsPanel findings={mixed} defaultOpen />);
    expect(html.indexOf('data-testid="result-panel-box-haematology"')).toBeLessThan(
      html.indexOf('data-testid="result-panel-box-biochemistry"'),
    );
    expect(html.indexOf('data-testid="result-panel-box-biochemistry"')).toBeLessThan(
      html.indexOf('data-testid="result-panel-box-additional"'),
    );
    expect(html).toContain('data-testid="result-panel-box-fwec"');
    expect(html).toContain("Test/Parameter");
    expect(html).toContain("Value");
    expect(html).toContain("Reference Range");
    expect(html).toContain("table-auto");
    expect(html).toContain("text-center");
    expect(html).toContain("whitespace-nowrap");
    expect(html).toContain("Bacteriology");
    expect(html).not.toContain(">Culture<");
    expect(html).toContain('data-abnormal="true"');
    expect(html).toContain("text-red-600");
    expect(html).toContain("2 abnormal");
  });

  it("avoids false abnormal flags on incompatible units (g/L vs g/dL) and simulated normals, and splits inline ref ranges cleanly", () => {
    expect(evaluateAbnormalFlag("68 g/L", "5.7–7.9 g/dL")).toBe("normal");
    expect(evaluateAbnormalFlag("68 g/L", "57–79 g/L")).toBe("normal");
    expect(evaluateAbnormalFlag("84 g/L", "57–79 g/L")).toBe("high");
    expect(evaluateAbnormalFlag("-5 mmol/L", "-4 to +4 mmol/L")).toBe("low");
    expect(evaluateAbnormalFlag("0 epg", "< 200 epg")).toBe("normal");
    expect(evaluateAbnormalFlag("< 50 epg", "< 200 epg")).toBe("normal");
    expect(evaluateAbnormalFlag("No larvae detected")).toBe("normal");
    expect(evaluateAbnormalFlag("999 U/L", "10–20 U/L", true)).toBe("normal");

    expect(splitInlineReferenceRange("14.2 × 10⁹/L (ref: 5.5–12.5 × 10⁹/L)")).toEqual({
      value: "14.2 × 10⁹/L",
      referenceRange: "5.5–12.5 × 10⁹/L",
    });
    expect(classifyFindingPanel({ label: "Faecal warm up egg count", source: "diagnostic" }).id).toBe("fwec");
  });

  it("blocks Moredun / external URLs from diagnostic entries while keeping genuine FWEC results, parses 3-col lab tables, and catches Swedish ASR glitches", () => {
    expect(isGarbageEntry("Moredun", "https://moredun.org.uk/resources/fwec")).toBe(true);
    expect(isGarbageEntry("FWEC", "See Moredun https://moredun.org.uk/worm-egg-counts")).toBe(true);
    expect(isResourceOrUrlEntry("Further reading", "Equine worming booklet")).toBe(true);
    expect(stripUrlsAndCitations("250 epg strongyle eggs (see Moredun: https://moredun.org.uk/fwec)")).toBe(
      "250 epg strongyle eggs",
    );

    const extracted = extractFindingsFromDetails(`
Stage 3: Faecal worm egg count — 6 min
Faecal worm egg count: 150 epg strongyle eggs (ref: < 200 epg) (see Moredun: https://moredun.org.uk/fwec)
Moredun Foundation: https://moredun.org.uk/research/disease/equine-parasites

Further reading:
Moredun worming factsheet: https://moredun.org.uk/factsheet
`);
    expect(extracted.diagnostic).toContain("150 epg strongyle eggs");
    expect(extracted.diagnostic).not.toContain("https://");
    expect(extracted.diagnostic).not.toMatch(/moredun/i);

    const threeCol = extractDiagPairs(`
Haematology
| Test/Parameter | Value | Reference Range |
| --- | --- | --- |
| WBC | 15.1 × 10^9/L | 5.5–12.5 × 10^9/L |
| PCV | 39% | 32–48% |

Biochemistry
| Test/Parameter | Value | Reference Range |
| --- | --- | --- |
| AST | 280 U/L | 150–400 U/L |
`);
    expect(threeCol).toHaveLength(3);
    expect(threeCol[0]).toMatchObject({
      label: "WBC",
      value: "15.1 × 10^9/L",
      referenceRange: "5.5–12.5 × 10^9/L",
      category: "Haematology",
    });
    expect(threeCol[2]).toMatchObject({
      label: "AST",
      value: "280 U/L",
      referenceRange: "150–400 U/L",
      category: "Biochemistry",
    });

    // Catch Swedish ASR hallucination reported during FWEC test without touching English vet terms
    expect(isLikelyNonEnglish("rutinerna kring konton skiljer inte på stora och små transaktioner")).toBe(true);
    expect(isLikelyNonEnglish("Can I have the faecal warm up egg count please?")).toBe(false);
    expect(isLikelyNonEnglish("Dictyocaulus arnfieldi and haematology")).toBe(false);

    // Strip any leaked URL in live persona text
    const filtered = filterLivePersonaText("Added. See https://moredun.org.uk/fwec for details.");
    expect(filtered.text).not.toContain("https://");
  });

  it("populates default transition message, injects it into Tutor instructions (preserving DISCLAIMER_SUPPRESSION), strips URLs from Nurse details, and renders 'Suggested duration' sidebar header", () => {
    const normalized = normalizeExtractedStages(
      [
        { title: "History and examination", description: "Physical exam" },
        { title: "Initial investigations", description: "Bloodwork" },
      ],
      ["veterinarian", "veterinary-nurse"],
    );
    expect(normalized[0].transition_message).toBe(DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE);
    expect(normalized[0].transition_message?.toLowerCase()).toContain("next stage button");

    const caseItem = {
      id: "case-horse",
      title: "Chronic Coughing Horse",
      species: "Equine",
      category: "Internal Medicine",
      condition: "Cough",
      description: "Horse with cough",
      difficulty: "Medium",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
      details: "Faecal worm egg count: 150 epg\n\nReferences:\nMoredun: https://moredun.org.uk/fwec",
    } as unknown as Case;

    const stages: Stage[] = [
      {
        id: "s1",
        title: "Stage 1: Examination and Problem List",
        description: "Perform exam",
        completed: false,
        role: "Veterinarian",
        transitionMessage: DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE,
        settings: { stage_type: "physical", suggested_duration_minutes: 6, allow_physical: true, allow_diagnostics: true },
      },
      {
        id: "s2",
        title: "Stage 2: Initial investigations",
        description: "Haematology and biochemistry",
        completed: false,
        role: "Veterinarian",
        settings: { stage_type: "laboratory", suggested_duration_minutes: 7, allow_physical: true, allow_diagnostics: true },
      },
    ];

    const vetPrompt = buildPersonaSystemInstruction({
      caseItem,
      stage: stages[0],
      stages,
      currentStageIndex: 0,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
    }).systemInstruction;
    expect(vetPrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(vetPrompt).toContain(DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE);

    const nursePrompt = buildPersonaSystemInstruction({
      caseItem,
      stage: stages[1],
      stages,
      currentStageIndex: 1,
      personaRoleKey: "veterinary-nurse",
    }).systemInstruction;
    expect(nursePrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(nursePrompt).not.toContain("https://moredun.org.uk");

    const sidebarWithDur = renderToStaticMarkup(
      <ProgressSidebar
        caseItem={caseItem}
        stages={stages}
        currentStageIndex={0}
        onStageSelect={vi.fn()}
        stageSecondsLeft={300}
        stageDurationSeconds={360}
        stageTimerMode="suggested"
      />,
    );
    expect(sidebarWithDur).toContain('data-testid="sidebar-suggested-duration-header"');
    expect(sidebarWithDur).toContain("Suggested duration");

    const sidebarNoDur = renderToStaticMarkup(
      <ProgressSidebar
        caseItem={caseItem}
        stages={[{ ...stages[0], settings: {} }]}
        currentStageIndex={0}
        onStageSelect={vi.fn()}
      />,
    );
    expect(sidebarNoDur).not.toContain("sidebar-suggested-duration-header");
  });
});
