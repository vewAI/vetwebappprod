import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeSpokenNumbersToDigits } from "@/features/live/utils/normalizeSpokenNumbers";
import {
  buildWorkupProgressContext,
  hasExplicitWorkupOverridePhrase,
  partitionPrematureInvasiveFindings,
} from "@/features/live/utils/clinicalWorkupGuard";
import { verifySemanticFindings } from "@/features/live/services/liveFindingsMatcher";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { buildConversationContext } from "@/features/live/utils/conversationContext";
import { TestResultsPanel } from "@/features/live/components/test-results-panel";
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

import { POST, extractFindingsFromDetails } from "@/app/api/live/findings/route";

const EIGHT_STAGES: string[] = [
  "History and examination — 6 min",
  "Initial investigations and haematology — 7 min",
  "Faecal worm egg count — 6 min",
  "Parasite life cycles and Baermann test — 5 min",
  "Tracheal wash — 5 min",
  "Bronchoalveolar lavage (BAL) — 4 min",
  "Host–parasite immunology — 8 min",
  "Case summary and follow-up — 4 min",
];

const PROSE_TEACHING_DOC = `
History and examination — 6 min
- Respiratory rate: sixteen breaths/min
- Heart rate: 36 bpm

Initial investigations and haematology — 7 min
- WBC: 8.9 × 10⁹/L
- Eosinophils: 1.4 × 10⁹/L
- RBC: 7.2 × 10¹²/L

Faecal worm egg count — 6 min
One hundred and fifty strongyle eggs per gram on McMaster flotation.

Parasite life cycles and Baermann test — 5 min
Positive for Dictyocaulus arnfieldi L1 larvae (thirteen larvae recovered).

Tracheal wash — 5 min
Cytology shows abundant mucoid exudate with twenty-eight percent eosinophils and no bacteria seen.

Bronchoalveolar lavage (BAL) — 4 min
Eighteen percent eosinophils and four percent mast cells.
`;

function buildMockDb(caseRow: Record<string, unknown>, stageSettings?: unknown) {
  return {
    from: (table: string) => ({
      select: () => {
        const filters: Record<string, unknown> = {};
        const chain: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return chain;
          },
          order: () => chain,
          limit: async () => ({ data: [], error: null }),
          maybeSingle: async () => {
            if (table === "cases") {
              return { data: filters.id === caseRow.id ? caseRow : null, error: null };
            }
            if (table === "case_stages") {
              return {
                data: stageSettings !== undefined ? { settings: stageSettings } : null,
                error: null,
              };
            }
            return { data: null, error: null };
          },
        };
        return chain;
      },
    }),
  };
}

describe("Spoken number -> digit normalization", () => {
  it("converts cardinals, decimals, ranges, percentages, and scientific notation to digits", () => {
    expect(normalizeSpokenNumbersToDigits("thirteen")).toBe("13");
    expect(
      normalizeSpokenNumbersToDigits("The respiratory rate is thirteen breaths per minute."),
    ).toBe("The respiratory rate is 13 breaths per minute.");
    expect(
      normalizeSpokenNumbersToDigits("Temperature is thirty-seven point nine degrees Celsius."),
    ).toBe("Temperature is 37.9 degrees Celsius.");
    expect(normalizeSpokenNumbersToDigits("Venous pH is seven point three eight.")).toBe(
      "Venous pH is 7.38.",
    );
    expect(normalizeSpokenNumbersToDigits("BHB is zero point oh five mmol/L.")).toBe(
      "BHB is 0.05 mmol/L.",
    );
    expect(
      normalizeSpokenNumbersToDigits("One hundred and fifty strongyle eggs per gram."),
    ).toBe("150 strongyle eggs per gram.");
    expect(normalizeSpokenNumbersToDigits("CK is twelve thousand U/L.")).toBe(
      "CK is 12000 U/L.",
    );
    expect(
      normalizeSpokenNumbersToDigits(
        "Eosinophils are one point four times ten to the power of nine per litre.",
      ),
    ).toBe("Eosinophils are 1.4 × 10^9 per litre.");
    expect(
      normalizeSpokenNumbersToDigits("Normal range is twenty-eight to forty-four bpm."),
    ).toBe("Normal range is 28 to 44 bpm.");
    expect(normalizeSpokenNumbersToDigits("CRT is less than two seconds.")).toBe(
      "CRT is less than 2 seconds.",
    );
    expect(normalizeSpokenNumbersToDigits("Tracheal wash shows twenty-eight percent eosinophils.")).toBe(
      "Tracheal wash shows 28% eosinophils.",
    );
    expect(normalizeSpokenNumbersToDigits("Fibrinogen is one to four grams per litre.")).toBe(
      "Fibrinogen is 1 to 4 grams per litre.",
    );
    expect(normalizeSpokenNumbersToDigits("Jugular refill is under one second.")).toBe(
      "Jugular refill is under 1 second.",
    );
    expect(normalizeSpokenNumbersToDigits("A fourteen-year-old gelding.")).toBe(
      "A 14-year-old gelding.",
    );
  });

  it("preserves natural English prose and never adds non-compound adjacent numbers", () => {
    const prose =
      "Someone asked which one of the horses had a first opinion check on the second day; no one saw it once or twice.";
    expect(normalizeSpokenNumbersToDigits(prose)).toBe(prose);
    expect(normalizeSpokenNumbersToDigits("twenty thirty")).toBe("20 30");
    expect(normalizeSpokenNumbersToDigits("four five")).toBe("4 5");
  });
});

describe("Semantic verifier Unicode superscript, comma & spelled-out number grounding", () => {
  it("accepts 10^9 / 10^12 vs superscript 10⁹ / 10¹², commas (12,000 vs 12000), and spelled-out numbers, while still rejecting hallucinations", () => {
    const corpus = [
      "WBC: 8.9 × 10⁹/L",
      "RBC: 7.2 × 10¹²/L",
      "CK: 12,000 U/L",
      "Tracheal wash: twenty-eight percent eosinophils, thirteen larvae seen",
    ].join("\n");

    const verified = verifySemanticFindings({
      sourceCorpus: corpus,
      physAllowed: true,
      diagAllowed: true,
      rawItems: [
        { label: "WBC", value: "8.9 x 10^9/L", source: "diagnostic", sourceExcerpt: "WBC: 8.9 × 10⁹/L" },
        { label: "RBC", value: "7.2 x 10^12/L", source: "diagnostic", sourceExcerpt: "RBC: 7.2 × 10¹²/L" },
        { label: "CK", value: "12000 U/L", source: "diagnostic", sourceExcerpt: "CK: 12,000 U/L" },
        {
          label: "Tracheal wash",
          value: "28% eosinophils, 13 larvae seen",
          source: "diagnostic",
          sourceExcerpt: "twenty-eight percent eosinophils, thirteen larvae seen",
        },
        {
          // Genuine hallucination must still be rejected!
          label: "Neutrophils",
          value: "99.5 x 10^9/L",
          source: "diagnostic",
          sourceExcerpt: "WBC: 8.9 × 10⁹/L",
        },
      ],
    });

    expect(verified.items.map((i) => i.label)).toEqual(["WBC", "RBC", "CK", "Tracheal wash"]);
  });
});

describe("Non-colon prose extraction, shorthand aliases & stepwise workup guard", () => {
  beforeEach(() => {
    mockRequireUser.mockReset();
    mockConsumeRateLimit.mockReset();
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  it("extracts plain prose diagnostic paragraphs beneath test headings and formats values as digits", () => {
    const extracted = extractFindingsFromDetails(PROSE_TEACHING_DOC);
    expect(extracted.diagnostic).toContain("Faecal worm egg count:");
    expect(extracted.diagnostic).toContain("strongyle eggs per gram");
    expect(extracted.diagnostic).toContain("Tracheal wash:");
    expect(extracted.diagnostic).toContain("twenty-eight percent eosinophils");
    expect(extracted.diagnostic).toContain("Bronchoalveolar lavage (BAL):");
  });

  it("merges details tests even when diagnostic_findings is partially populated, and matches 'trach wash' and ASR 'Bearman'", async () => {
    const caseRow = {
      id: "case-prose",
      title: "Coughing Pony",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "PCV: 38%",
      details: PROSE_TEACHING_DOC,
      description: "",
      condition: "",
      settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
    };

    const db = buildMockDb(caseRow);
    mockRequireUser.mockResolvedValue({
      user: { id: "u1" },
      role: "admin",
      supabase: db,
      adminSupabase: db,
    });

    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-prose",
          userText: "Please show me the Bearman test and trach wash.",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
        }),
      }),
    );

    const data = await res.json();
    const items = data.items as Array<{ label: string; value: string }>;
    const baermann = items.find((i) => i.label.toLowerCase().includes("baermann"));
    const tw = items.find((i) => i.label.toLowerCase().includes("tracheal wash"));
    expect(baermann).toBeDefined();
    expect(baermann?.value).toContain("13 larvae");
    expect(tw).toBeDefined();
    expect(tw?.value).toContain("28% eosinophils");
  });

  it("holds premature trach wash & BAL when baseline physical exam / bloods / FWEC are missing, and releases on stage match or override", async () => {
    const caseRow = {
      id: "case-workup",
      title: "Coughing Pony",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "",
      details: PROSE_TEACHING_DOC,
      description: "",
      condition: "",
      settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
    };

    const db = buildMockDb(caseRow);
    mockRequireUser.mockResolvedValue({
      user: { id: "u1" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });

    // 0. On unflagged Stage 1 ("History and examination", physical), labs are OFF by default
    //    matching the unticked Stage Manager checkbox — returns blockedByStage!
    const stage1BlockedRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-workup",
          userText: "Let's do a trach wash and BAL please.",
          latestUserText: "Let's do a trach wash and BAL please.",
          stageType: "physical",
          stageIndex: 0,
          stageTitle: EIGHT_STAGES[0],
          allStageTitles: EIGHT_STAGES,
          personaRoleKey: "veterinary-nurse",
          enforceWorkupOrder: true,
          revealedFindings: [],
        }),
      }),
    );
    const stage1Blocked = await stage1BlockedRes.json();
    expect(stage1Blocked.items).toEqual([]);
    expect(stage1Blocked.debug.diagAllowed).toBe(false);
    expect(stage1Blocked.blockedByStage).toEqual(
      expect.arrayContaining(["Tracheal wash", "Bronchoalveolar lavage (BAL)"]),
    );

    // 1. On Stage 2 ("Initial investigations and haematology", labs unlocked), jumping straight
    //    to trach wash & BAL with zero prior baseline workup -> HELD with missing steps!
    const heldRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-workup",
          userText: "Let's do a trach wash and BAL please.",
          latestUserText: "Let's do a trach wash and BAL please.",
          stageType: "laboratory",
          stageIndex: 1,
          stageTitle: EIGHT_STAGES[1],
          allStageTitles: EIGHT_STAGES,
          personaRoleKey: "veterinary-nurse",
          enforceWorkupOrder: true,
          revealedFindings: [],
        }),
      }),
    );
    const heldData = await heldRes.json();
    expect(heldData.items).toEqual([]);
    expect(heldData.heldForWorkup).toHaveLength(2);
    expect(heldData.heldForWorkup[0].missingSteps).toEqual([
      "Physical examination",
      "Haematology / biochemistry",
      "Faecal worm egg count / Baermann test",
    ]);

    // 2. Clicking "Release anyway" for tracheal_wash unlocks ONLY tracheal_wash, keeping BAL held!
    const overrideRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-workup",
          userText: "Let's do a trach wash and BAL please.",
          latestUserText: "Let's do a trach wash and BAL please.",
          stageType: "laboratory",
          stageIndex: 1,
          stageTitle: EIGHT_STAGES[1],
          allStageTitles: EIGHT_STAGES,
          personaRoleKey: "veterinary-nurse",
          enforceWorkupOrder: true,
          overriddenWorkupKeys: ["tracheal_wash"],
          revealedFindings: [{ label: "Respiratory rate", source: "physical" }],
        }),
      }),
    );
    const overrideData = await overrideRes.json();
    expect(overrideData.items.some((i: { label: string }) => /tracheal wash/i.test(i.label))).toBe(true);
    expect(overrideData.heldForWorkup.map((h: { key: string }) => h.key)).toEqual(["bal"]);

    // 3. On Stage 5 ("Tracheal wash — 5 min"), tracheal wash unlocks automatically!
    const stage5 = partitionPrematureInvasiveFindings({
      items: [{ key: "diag:tracheal wash", label: "Tracheal wash", value: "28% eos", source: "diagnostic" }],
      alreadyRevealed: [],
      currentStageIndex: 4,
      currentStageTitle: EIGHT_STAGES[4],
      allStageTitles: EIGHT_STAGES,
      caseSourceText: PROSE_TEACHING_DOC,
      difficulty: "Medium",
      latestUserText: "Can I see the tracheal wash?",
    });
    expect(stage5.releasedItems).toHaveLength(1);
    expect(stage5.heldItems).toEqual([]);

    // 4. Verbal override & Hard difficulty release immediately
    expect(hasExplicitWorkupOverridePhrase("Yes, please go ahead anyway.")).toBe(true);
    const hardRes = partitionPrematureInvasiveFindings({
      items: [{ key: "diag:bal", label: "BAL", value: "18% eos", source: "diagnostic" }],
      alreadyRevealed: [],
      currentStageIndex: 0,
      currentStageTitle: EIGHT_STAGES[0],
      allStageTitles: EIGHT_STAGES,
      caseSourceText: PROSE_TEACHING_DOC,
      difficulty: "Hard",
      latestUserText: "Do a BAL.",
    });
    expect(hardRes.releasedItems).toHaveLength(1);
    expect(hardRes.heldItems).toEqual([]);
  });

  it("reports blockedByStage when diagnostic tests are requested in an explicitly physical-only stage", async () => {
    const caseRow = {
      id: "case-gated",
      title: "Coughing Pony",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "Heart rate: 36 bpm",
      diagnostic_findings: "FWEC: 150 epg",
      details: "",
      description: "",
      condition: "",
      settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
    };

    const db = buildMockDb(caseRow, { allow_physical: true, allow_diagnostics: false });
    mockRequireUser.mockResolvedValue({
      user: { id: "u1" },
      role: "student",
      supabase: db,
      adminSupabase: db,
    });

    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-gated",
          stageId: "stage-1",
          userText: "Please run a faecal worm egg count.",
          stageType: "physical",
          personaRoleKey: "veterinary-nurse",
        }),
      }),
    );
    const data = await res.json();
    expect(data.items).toEqual([]);
    expect(data.blockedByStage).toContain("Faecal worm egg count (FWEC)");
  });

  it("injects stage roadmap, stepwise workup progression, and digit rule into prompts while preserving DISCLAIMER_SUPPRESSION", () => {
    const sampleCase: Case = {
      id: "c1",
      title: "Coughing Pony",
      description: "Chronic cough",
      species: "Equine",
      condition: "Cough",
      category: "Equine",
      difficulty: "Medium",
      estimatedTime: 45,
      imageUrl: "",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
    };
    const stages: Stage[] = EIGHT_STAGES.map((title, idx) => ({
      id: `s${idx}`,
      title,
      description: "",
      completed: false,
      role: "veterinarian",
      settings: { stage_type: idx === 0 ? "physical" : "laboratory" },
    }));

    const vet = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage: stages[0],
      stages,
      currentStageIndex: 0,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
    });
    expect(vet.systemInstruction).toContain("CASE STAGE PROGRESSION");
    expect(vet.systemInstruction).toContain("1. History and examination — 6 min [CURRENT]");
    expect(vet.systemInstruction).toContain("STEPWISE FIRST-OPINION PROGRESSION (CRITICAL)");
    expect(vet.systemInstruction).toContain("DISCLAIMER SUPPRESSION (ABSOLUTE, HIGHEST PRIORITY)");

    const nurse = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage: stages[0],
      stages,
      currentStageIndex: 0,
      personaRoleKey: "veterinary-nurse",
    });
    expect(nurse.systemInstruction).toContain("Arabic numerals/digits");
    expect(nurse.systemInstruction).toContain("INVASIVE / ADVANCED PROCEDURE CHECK");
    expect(nurse.systemInstruction).toContain("DISCLAIMER SUPPRESSION (ABSOLUTE, HIGHEST PRIORITY)");

    const ctx = buildConversationContext([], {
      viewerRoleKey: "veterinary-nurse",
      revealedFindings: [{ label: "Respiratory rate", value: "16 breaths/min", source: "physical" }],
      currentStageIndex: 0,
      allStageTitles: EIGHT_STAGES,
    });
    expect(ctx).toContain("[WORKUP PROGRESS");
    expect(ctx).toContain("haematology/biochemistry");
    expect(ctx).toContain("faecal worm egg count / Baermann test");
    expect(buildWorkupProgressContext({ revealedFindings: [] })).toContain("NONE yet");
  });

  it("renders held-for-workup card with 'Release anyway' button and stage-blocked notice in TestResultsPanel", () => {
    const html = renderToStaticMarkup(
      <TestResultsPanel
        findings={[]}
        heldForWorkup={[
          {
            key: "tracheal_wash",
            label: "Tracheal wash",
            missingSteps: ["Haematology / biochemistry", "Faecal worm egg count (FWEC)"],
            message: "Consider less-invasive first-opinion steps first: Haematology / biochemistry, Faecal worm egg count (FWEC).",
          },
        ]}
        blockedByStage={["Baermann test"]}
        onReleaseHeldItem={() => {}}
        defaultOpen
      />,
    );
    expect(html).toContain("Held — check first-opinion steps first");
    expect(html).toContain("Tracheal wash");
    expect(html).toContain("Release anyway");
    expect(html).toContain("Available in a later diagnostic stage");
    expect(html).toContain("Baermann test");
  });
});
