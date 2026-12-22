import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Stage } from "@/features/stages/types";
import type { Message } from "@/features/chat/models/chat";
import { getDefaultNurseSpecialization } from "@/features/personas/data/defaultNurseSpecializations";
import {
  parseAuthorLabDirectives,
  reconcileWbcWithDifferential,
} from "@/features/live/services/normalRangeSimulator";
import {
  CANONICAL_AUSCULTATION_AT_REST,
  CANONICAL_AUSCULTATION_REBREATHING,
  evaluateAbnormalFlag,
  groupFindingsIntoPanels,
  type PanelFindingInput,
} from "@/features/live/utils/resultPanelGrouping";
import { TestResultsPanel } from "@/features/live/components/test-results-panel";
import { extractEarlierDeferredTests } from "@/features/live/utils/nurseHandover";
import {
  buildConversationContext,
  buildTutorStageBriefingTrigger,
} from "@/features/live/utils/conversationContext";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

function msg(partial: Partial<Message> & { id: string; content: string }): Message {
  return {
    role: "user",
    timestamp: new Date().toISOString(),
    ...partial,
  } as Message;
}

describe("1. Respiratory auscultation consolidation & zero duplicate label===value rows", () => {
  it("consolidates Marco's exact 4 duplicated screenshot rows into exactly 2 clean categories", () => {
    const brokenRows: PanelFindingInput[] = [
      {
        key: "p1",
        label: "Auscultation at rest",
        value: "Auscultation at rest",
        source: "physical",
        revealedAt: 1,
      },
      {
        key: "p2",
        label: "Rebreathing examination",
        value: "Rebreathing examination",
        source: "physical",
        revealedAt: 2,
      },
      {
        key: "p3",
        label: "Crackles audible with the rebreathing bag; not audible at rest",
        value: "Crackles audible with the rebreathing bag; not audible at rest",
        source: "physical",
        revealedAt: 3,
      },
      {
        key: "p4",
        label: "Respiratory auscultation",
        value:
          "Normal bronchovesicular lung sounds bilaterally; no crackles, wheezes, or pleural friction rubs",
        source: "physical",
        simulated: true,
        revealedAt: 4,
      },
      {
        key: "p5",
        label: "Tracheal auscultation",
        value: "Clear airflow over the length of the trachea",
        source: "physical",
        revealedAt: 5,
      },
      {
        key: "p6",
        label: "Cardiac auscultation",
        value: "Regular rhythm, no murmurs",
        source: "physical",
        revealedAt: 6,
      },
    ];

    const grouped = groupFindingsIntoPanels(brokenRows);
    expect(grouped).toHaveLength(1);
    const items = grouped[0].items;
    expect(items.map((i) => i.label)).toEqual([
      CANONICAL_AUSCULTATION_AT_REST,
      CANONICAL_AUSCULTATION_REBREATHING,
      "Tracheal auscultation",
      "Cardiac auscultation",
    ]);
    expect(items[0].value).toContain("Normal bronchovesicular lung sounds bilaterally");
    expect(items[1].value).toBe("Crackles audible with the rebreathing bag; not audible at rest");

    const html = renderToStaticMarkup(
      <TestResultsPanel
        defaultOpen
        findings={brokenRows.map((r, i) => ({
          key: r.key,
          label: r.label,
          value: r.value,
          source: r.source,
          revealedAt: i + 1,
        }))}
      />,
    );
    expect(html).toContain(CANONICAL_AUSCULTATION_AT_REST);
    expect(html).toContain(CANONICAL_AUSCULTATION_REBREATHING);
    expect(html).not.toContain(">Auscultation at rest<");
    expect(html).not.toContain(">Rebreathing examination<");
  });

  it("pairs adjacent bare heading lines with their following value and drops orphan headings in extractFindingsEntries", async () => {
    const { extractFindingsEntries } = await import("@/app/api/live/findings/route");
    const rawText = [
      "Auscultation at rest",
      "Rebreathing examination",
      "Crackles audible with the rebreathing bag; not audible at rest",
      "Heart rate: 40 bpm",
    ].join("\n");

    const entries = extractFindingsEntries(rawText);
    expect(entries).toEqual([
      {
        label: "Rebreathing examination",
        value: "Crackles audible with the rebreathing bag; not audible at rest",
      },
      {
        label: "Heart rate",
        value: "40 bpm",
      },
    ]);
  });

  it("prefers authored auscultation over simulated baseline when both target the same category", () => {
    const grouped = groupFindingsIntoPanels<PanelFindingInput>([
      {
        key: "sim",
        label: "Respiratory auscultation",
        value: "Normal bronchovesicular lung sounds bilaterally",
        source: "physical",
        simulated: true,
      },
      {
        key: "auth",
        label: "Auscultation at rest",
        value: "Mild expiratory wheezes caudodorsally",
        source: "physical",
        simulated: false,
      },
    ]);
    expect(grouped[0].items).toHaveLength(1);
    expect(grouped[0].items[0].label).toBe(CANONICAL_AUSCULTATION_AT_REST);
    expect(grouped[0].items[0].value).toBe("Mild expiratory wheezes caudodorsally");
  });
});

describe("2. Author lab directives (no-colon & relative), persona_instructions precedence, and WBC sum", () => {
  const equineLabs = getDefaultNurseSpecialization("equine")!.lab_reference_ranges;

  it("distinguishes percentage instructions from measured values and preserves thousands", () => {
    const read = (text: string) => parseAuthorLabDirectives({
      text: "Biochemistry\n" + text, caseId: "unit-test", labReferenceRanges: { CK: "10–200 U/L", AST: "100–600 U/L" },
    }).map(r => r.value);
    expect(read("CK: 15% above the reference range")).toEqual(["230 U/L"]);
    expect(read("Creatine Kinase (CK): Approximately 15% above the upper limit of the reference interval")).toEqual(["230 U/L"]);
    expect(read("CK: 15,222 U/L\nAST: 1,389 U/L")).toEqual(["15222 U/L", "1389 U/L"]);
  });

  const marcosInstruction = `Haematology
neutrophils 9.63 × 10⁹/L; lymphocytes within the selected interval; monocytes just above it; eosinophils within range. summ of these should give WBC value`;

  it("parses Marco's exact no-colon haematology instruction accurately and ignores reference ranges", () => {
    const parsed = parseAuthorLabDirectives({
      text: `${marcosInstruction}\nPlatelets: 100–350 × 10⁹/L`,
      caseId: "case-equine-1",
      labReferenceRanges: equineLabs,
    });

    const byKey = new Map(parsed.map((p) => [p.aliasKey, p]));
    const neut = byKey.get("neutrophils")!;
    expect(neut).toBeDefined();
    expect(neut.value).toBe("9.63 × 10⁹/L");
    expect(neut.isNormalDirective).toBe(false);
    expect(evaluateAbnormalFlag(neut.value, neut.referenceRange, neut.isNormalDirective)).toBe("high");

    const mono = byKey.get("monocytes")!;
    expect(mono).toBeDefined();
    const monoNum = Number(mono.value.match(/^(\d+(?:\.\d+)?)/)?.[1]);
    expect(monoNum).toBeGreaterThan(0.6);
    expect(monoNum).toBeLessThanOrEqual(0.9);
    expect(mono.isNormalDirective).toBe(false);
    expect(evaluateAbnormalFlag(mono.value, mono.referenceRange, mono.isNormalDirective)).toBe("high");

    const lymph = byKey.get("lymphocytes")!;
    expect(lymph).toBeDefined();
    const lymphNum = Number(lymph.value.match(/^(\d+(?:\.\d+)?)/)?.[1]);
    expect(lymphNum).toBeGreaterThanOrEqual(1.5);
    expect(lymphNum).toBeLessThanOrEqual(5.3);
    expect(lymph.isNormalDirective).toBe(true);

    const eos = byKey.get("eosinophils")!;
    expect(eos).toBeDefined();
    const eosNum = Number(eos.value.match(/^(\d+(?:\.\d+)?)/)?.[1]);
    expect(eosNum).toBeGreaterThanOrEqual(0);
    expect(eosNum).toBeLessThanOrEqual(0.8);
    expect(eos.isNormalDirective).toBe(true);

    // Reference range "100–350 × 10⁹/L" MUST NOT be mistaken for a measured patient value
    expect(byKey.has("platelets")).toBe(false);
  });

  it("reconciles simulated WBC to the exact mathematical sum of absolute differential counts without overriding authored WBC", () => {
    const items = [
      { key: "diag:wbc", label: "WBC", value: "8.2 × 10⁹/L", source: "diagnostic" as const, referenceRange: "5.4–14.3 × 10⁹/L", simulated: true },
      { key: "diag:neut", label: "Neutrophils", value: "9.63 × 10⁹/L", source: "diagnostic" as const, referenceRange: "2.3–7.5 × 10⁹/L", simulated: false },
      { key: "diag:lymph", label: "Lymphocytes", value: "3.4 × 10⁹/L", source: "diagnostic" as const, referenceRange: "1.5–5.3 × 10⁹/L", simulated: true },
      { key: "diag:mono", label: "Monocytes", value: "0.7 × 10⁹/L", source: "diagnostic" as const, referenceRange: "0–0.6 × 10⁹/L", simulated: false },
      { key: "diag:eos", label: "Eosinophils", value: "0.4 × 10⁹/L", source: "diagnostic" as const, referenceRange: "0–0.8 × 10⁹/L", simulated: true },
      { key: "diag:baso", label: "Basophils", value: "0.1 × 10⁹/L", source: "diagnostic" as const, referenceRange: "0–0.3 × 10⁹/L", simulated: true },
    ];
    reconcileWbcWithDifferential(items, equineLabs);
    expect(items[0].value).toBe("14.23 × 10⁹/L");
    expect(items[0].simulated).toBe(false);

    // Explicitly authored WBC must remain untouched
    const authored = [
      { key: "diag:wbc", label: "WBC", value: "16.5 × 10⁹/L", source: "diagnostic" as const, simulated: false },
      { key: "diag:neut", label: "Neutrophils", value: "9.63 × 10⁹/L", source: "diagnostic" as const, simulated: false },
      { key: "diag:lymph", label: "Lymphocytes", value: "3.4 × 10⁹/L", source: "diagnostic" as const, simulated: false },
    ];
    reconcileWbcWithDifferential(authored, equineLabs);
    expect(authored[0].value).toBe("16.5 × 10⁹/L");
  });

  describe("POST /api/live/findings reads persona_instructions overrides and respects stage lock", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockConsumeRateLimit.mockResolvedValue(true);
    });

    it("returns neutrophils 9.63 (high), monocytes just above 0.6 (high), and WBC equal to diff sum when authored inside nurse persona_instructions", async () => {
      const caseRow = {
        id: "case-neut-963",
        title: "Equine Respiratory Case",
        species: "equine",
        difficulty: "Medium",
        physical_exam_findings: "Heart rate: 40 bpm",
        diagnostic_findings: "",
        details: "",
        description: "",
        condition: "Chronic cough",
        settings: {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
          persona_instructions: {
            "veterinary-nurse": marcosInstruction,
          },
        },
      };

      const makeMockDb = (allowDiag: boolean) => ({
        from: (table: string) => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () =>
                table === "cases" ? { data: caseRow, error: null } : { data: null, error: null },
              eq: () => ({
                maybeSingle: async () =>
                  table === "case_stages"
                    ? {
                        data: {
                          settings: {
                            stage_type: allowDiag ? "laboratory" : "physical",
                            allow_physical_data: true,
                            allow_diagnostic_data: allowDiag,
                          },
                          stage_prompt: "",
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
      });

      const { POST } = await import("@/app/api/live/findings/route");

      // Unlocked diagnostic stage: returns 9.63 (high), monocytes > 0.6 (high), WBC = sum of diffs
      mockRequireUser.mockResolvedValue({
        user: { id: "u-1" },
        role: "student",
        supabase: makeMockDb(true),
        adminSupabase: makeMockDb(true),
      });
      const resOpen = await POST(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: "case-neut-963",
            stageId: "st-2",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
            userText: "Please run haematology",
            latestUserText: "Please run haematology",
          }),
        }),
      );
      expect(resOpen.status).toBe(200);
      const dataOpen = await resOpen.json();
      const items = dataOpen.items as Array<{
        label: string;
        value: string;
        referenceRange?: string;
        abnormalFlag?: string;
        source: string;
      }>;

      const neut = items.find((i) => i.label.toLowerCase() === "neutrophils")!;
      expect(neut).toBeDefined();
      expect(neut.value).toBe("9.63 × 10⁹/L");
      expect(neut.abnormalFlag).toBe("high");

      const mono = items.find((i) => i.label.toLowerCase() === "monocytes")!;
      expect(mono).toBeDefined();
      expect(Number(mono.value.match(/^(\d+(?:\.\d+)?)/)?.[1])).toBeGreaterThan(0.6);
      expect(mono.abnormalFlag).toBe("high");

      const wbc = items.find((i) => i.label.toLowerCase() === "wbc")!;
      expect(wbc).toBeDefined();
      const diffSum = ["neutrophils", "lymphocytes", "monocytes", "eosinophils", "basophils"]
        .map((k) => items.find((i) => i.label.toLowerCase() === k))
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .reduce((acc, row) => acc + Number(row.value.match(/^(\d+(?:\.\d+)?)/)?.[1] ?? 0), 0);
      const wbcNum = Number(wbc.value.match(/^(\d+(?:\.\d+)?)/)?.[1]);
      expect(wbcNum).toBeCloseTo(diffSum, 2);

      // Exam-only Stage 1: MUST still block all diagnostic overrides
      mockRequireUser.mockResolvedValue({
        user: { id: "u-1" },
        role: "student",
        supabase: makeMockDb(false),
        adminSupabase: makeMockDb(false),
      });
      const resLocked = await POST(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: "case-neut-963",
            stageId: "st-1",
            stageType: "physical",
            personaRoleKey: "veterinary-nurse",
            userText: "Please run haematology",
            latestUserText: "Please run haematology",
          }),
        }),
      );
      const dataLocked = await resLocked.json();
      expect(
        (dataLocked.items as Array<{ source: string }>).filter((i) => i.source === "diagnostic"),
      ).toHaveLength(0);
    });
  });
});

describe("3. Recall of tests mentioned in an earlier (locked) stage", () => {
  const stages: Stage[] = [
    {
      id: "st-1",
      title: "Examination and problem list",
      description: "Physical exam and problem list.",
      role: "Veterinarian",
      completed: false,
      settings: { stage_type: "physical", allow_physical_data: true, allow_diagnostic_data: false },
    },
    {
      id: "st-2",
      title: "Initial investigations",
      description: "Baseline laboratory tests.",
      role: "Veterinarian",
      completed: false,
      settings: { stage_type: "laboratory", allow_physical_data: true, allow_diagnostic_data: true },
    },
  ];

  const messages: Message[] = [
    msg({
      id: "u1",
      stageIndex: 0,
      role: "user",
      personaRoleKey: "veterinarian",
      content: "I would also like to run haematology and biochemistry, rather than radiographs yet.",
    }),
  ];

  it("extracts haematology & biochemistry on entering Stage 2, ignores negated tests, and drops already-revealed ones", () => {
    expect(
      extractEarlierDeferredTests({
        messages,
        stages,
        currentStageIndex: 0,
        isNonOwnerTutorCase: true,
      }),
    ).toEqual([]);

    expect(
      extractEarlierDeferredTests({
        messages,
        stages,
        currentStageIndex: 1,
        isNonOwnerTutorCase: true,
      }),
    ).toEqual(["haematology", "biochemistry"]);

    expect(
      extractEarlierDeferredTests({
        messages,
        stages,
        currentStageIndex: 1,
        revealedFindings: [{ label: "WBC", panelTitle: "Haematology", source: "diagnostic" }],
        isNonOwnerTutorCase: true,
      }),
    ).toEqual(["biochemistry"]);
  });

  it("injects [TESTS MENTIONED IN AN EARLIER STAGE] into Tutor context & Stage 2 briefing trigger (Medium only, not Nurse or Hard)", () => {
    const vetCtx = buildConversationContext(messages, {
      viewerRoleKey: "veterinarian",
      revealedFindings: [],
      earlierMentionedTests: ["haematology", "biochemistry"],
    });
    const nurseCtx = buildConversationContext(messages, {
      viewerRoleKey: "veterinary-nurse",
      revealedFindings: [],
      earlierMentionedTests: ["haematology", "biochemistry"],
    });
    expect(vetCtx).toContain("[TESTS MENTIONED IN AN EARLIER STAGE");
    expect(vetCtx).toContain("haematology, biochemistry");
    expect(nurseCtx).not.toContain("[TESTS MENTIONED IN AN EARLIER STAGE");

    const medTrigger = buildTutorStageBriefingTrigger({
      stageTitle: "Initial investigations",
      suggestedMinutes: 7,
      isFirstStage: false,
      hasNurse: true,
      difficulty: "Medium",
      earlierMentionedTests: ["haematology", "biochemistry"],
    });
    const hardTrigger = buildTutorStageBriefingTrigger({
      stageTitle: "Initial investigations",
      suggestedMinutes: 7,
      isFirstStage: false,
      hasNurse: true,
      difficulty: "Hard",
      earlierMentionedTests: ["haematology", "biochemistry"],
    });
    expect(medTrigger).toContain("haematology, biochemistry");
    expect(medTrigger).toContain("justify those");
    expect(hardTrigger).not.toContain("haematology");
  });
});
