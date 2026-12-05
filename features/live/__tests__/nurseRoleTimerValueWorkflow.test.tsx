import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import type { Message } from "@/features/chat/models/chat";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import {
  buildPersonaSystemInstruction,
  stripTutorQuestionsAndTeachingNotes,
} from "@/features/live/services/systemInstructionBuilder";
import {
  buildConversationContext,
  buildTutorStageBriefingTrigger,
} from "@/features/live/utils/conversationContext";
import {
  formatStageTimerResetNote,
  getStagePacingMilestone,
} from "@/features/stages/utils/stageTimer";
import {
  groupFindingsIntoPanels,
  splitInlineReferenceRange,
  type PanelFindingInput,
} from "@/features/live/utils/resultPanelGrouping";
import { TestResultsPanel } from "@/features/live/components/test-results-panel";
import { extractPendingVetRequestQuery } from "@/features/live/utils/nurseHandover";
import { refreshSpecializedNurseCases } from "@/features/personas/services/nurseSpecializationService";

function msg(partial: Partial<Message> & { id: string; content: string }): Message {
  return {
    role: "user",
    timestamp: new Date().toISOString(),
    ...partial,
  } as Message;
}

describe("1. Nurse strict role lock, tutor prompt stripping & author instruction precedence", () => {
  const detailsWithTutorQuestions = [
    "Stage 1: History and examination",
    "Heart rate: 44 bpm",
    "Respiratory rate: 22 breaths/min",
    "",
    "Discussion questions:",
    "1. What worm species can cause chronic coughing in horses sharing pasture with donkeys?",
    "2. Explain the prepatent period of Dictyocaulus arnfieldi.",
    "",
    "Haematology:",
    "| Parameter | Value | Reference Range |",
    "| WBC | 14.2 × 10⁹/L | 5.5–12.5 × 10⁹/L |",
    "Eosinophils: 1.4 × 10⁹/L (0.0–0.8 × 10⁹/L)",
    "Ask the student why eosinophilia may be present here.",
    "Why might a faecal worm egg count be negative in an infected horse?",
    "",
    "Tutor notes:",
    "Encourage the student to link donkey contact with lungworm before discussing Baermann.",
  ].join("\n");

  const sampleCase = {
    id: "case-lungworm",
    title: "Chronic Coughing Equine",
    species: "Equine",
    difficulty: "Medium",
    selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
    details: detailsWithTutorQuestions,
    physicalExamFindings: "HR: 44 bpm; RR: 22 breaths/min",
    diagnosticFindings:
      "FWEC: 0 epg (<200 epg)\nWhat is the life cycle of Dictyocaulus arnfieldi?",
  } as unknown as Case;

  const fwecStage: Stage = {
    id: "stage-3",
    title: "Faecal worm egg count",
    description: "Quiz the student on worm life cycles and interpret FWEC.",
    role: "Veterinarian",
    stagePrompt:
      "Ask the student about strongyles and lungworm life cycles, and challenge them on why FWEC is 0 epg.",
    completed: false,
    settings: {
      stage_type: "laboratory",
      allow_physical_data: true,
      allow_diagnostic_data: true,
      suggested_duration_minutes: 6,
    },
  };

  it("strips discussion questions, tutor notes, and '?' lines from clinical text while preserving measurements", () => {
    const cleaned = stripTutorQuestionsAndTeachingNotes(detailsWithTutorQuestions);
    expect(cleaned).toContain("Heart rate: 44 bpm");
    expect(cleaned).toContain("| WBC | 14.2 × 10⁹/L | 5.5–12.5 × 10⁹/L |");
    expect(cleaned).toContain("Eosinophils: 1.4 × 10⁹/L");
    expect(cleaned).not.toContain("What worm species can cause");
    expect(cleaned).not.toContain("Explain the prepatent period");
    expect(cleaned).not.toContain("Ask the student why eosinophilia");
    expect(cleaned).not.toContain("Why might a faecal worm egg count be negative");
    expect(cleaned).not.toContain("Encourage the student to link donkey contact");
  });

  it("excludes tutor stagePrompt and teaching description from the Nurse prompt and places case-specific instructions at highest precedence (top & bottom)", () => {
    const innate = "INNATE_NURSE_RULE: Never ask questions or provide explanations.";
    const caseSpecific = "CASE_NURSE_OVERRIDE: Only acknowledge added panel results in 1 short sentence.";

    const nursePrompt = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage: fwecStage,
      stages: [fwecStage],
      currentStageIndex: 0,
      personaRoleKey: "veterinary-nurse",
      personaCaseInstructions: caseSpecific,
      persona: {
        displayName: "Sarah Mitchell",
        sex: "female",
        behaviorPrompt: innate,
      },
    }).systemInstruction;

    expect(nursePrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(nursePrompt).not.toContain("Ask the student about strongyles and lungworm");
    expect(nursePrompt).not.toContain("Quiz the student on worm life cycles");
    expect(nursePrompt).not.toContain("What is the life cycle of Dictyocaulus arnfieldi?");
    expect(nursePrompt).not.toContain("What worm species can cause");
    expect(nursePrompt).not.toContain("You may gently prompt if something seems off.");
    expect(nursePrompt).not.toContain("Where shall we start?");
    expect(nursePrompt).not.toContain("shouldn't we finish");
    expect(nursePrompt).toContain("HARD ROLE LOCK — ZERO QUESTIONS, ZERO INTERPRETATION, ZERO EXPLANATIONS");
    expect(nursePrompt).toContain("FWEC: 0 epg");

    // Case-specific instructions appear both near top (right after disclaimer/identity) and at very bottom override tail
    const firstCaseIdx = nursePrompt.indexOf(caseSpecific);
    const rulesIdx = nursePrompt.indexOf("NURSE/LAB PERSONA RULES:");
    const lastCaseIdx = nursePrompt.lastIndexOf(caseSpecific);
    const lastInnateIdx = nursePrompt.lastIndexOf(innate);
    expect(firstCaseIdx).toBeGreaterThan(-1);
    expect(firstCaseIdx).toBeLessThan(rulesIdx);
    expect(lastCaseIdx).toBeGreaterThan(rulesIdx);
    expect(lastInnateIdx).toBeGreaterThan(rulesIdx);
    expect(lastCaseIdx).toBeGreaterThan(lastInnateIdx);
  });

  it("keeps tutor stagePrompt inside the Veterinarian Tutor prompt intact", () => {
    const vetPrompt = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage: fwecStage,
      stages: [fwecStage],
      currentStageIndex: 0,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
      persona: { displayName: "Dr. Aaron Smith", sex: "male" },
    }).systemInstruction;

    expect(vetPrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(vetPrompt).toContain("Ask the student about strongyles and lungworm");
  });

  it("appends [ROLE REMINDER FOR NURSE] when replaying Tutor transcript turns to the Nurse only", () => {
    const transcript: Message[] = [
      msg({
        id: "m1",
        role: "assistant",
        personaRoleKey: "veterinarian",
        displayRole: "Veterinarian",
        content: "Why might strongyle egg counts be low right now?",
      }),
      msg({
        id: "m2",
        role: "user",
        personaRoleKey: "veterinarian",
        content: "Maybe because of encysted larvae.",
      }),
    ];

    const nurseCtx = buildConversationContext(transcript, {
      viewerRoleKey: "veterinary-nurse",
      revealedFindings: [],
    });
    const vetCtx = buildConversationContext(transcript, {
      viewerRoleKey: "veterinarian",
      revealedFindings: [],
    });
    const emptyNurseCtx = buildConversationContext([], {
      viewerRoleKey: "veterinary-nurse",
      revealedFindings: [],
    });

    expect(nurseCtx).toContain("[ROLE REMINDER FOR NURSE:");
    expect(vetCtx).not.toContain("[ROLE REMINDER FOR NURSE:");
    expect(emptyNurseCtx).not.toContain("[ROLE REMINDER FOR NURSE:");
  });

  it("syncs edited innate behavior_prompt onto auto-assigned case_personas in refreshSpecializedNurseCases", async () => {
    const updatePayloads: Array<Record<string, unknown>> = [];
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "nurse_specializations") {
          return {
            select: () => ({
              eq: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "spec-eq",
                      species_key: "equine",
                      display_name: "Sarah Mitchell",
                      behavior_prompt: "STRICT: Zero questions, zero explanations.",
                      skills: ["equine nursing"],
                      lab_reference_ranges: {},
                      vital_reference_ranges: {},
                      common_pathologies: [],
                      image_url: null,
                      sex: "female",
                      voice_id: "Aoede",
                      metadata: {},
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                contains: async () => ({
                  data: [{ id: "cp-1", metadata: { nurseSpecialization: { speciesKey: "equine" } } }],
                  error: null,
                }),
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            updatePayloads.push(payload);
            return {
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            };
          },
        };
      }),
    };

    const count = await refreshSpecializedNurseCases(mockSupabase as never, "equine");
    expect(count).toBe(1);
    expect(updatePayloads[0]?.behavior_prompt).toBe("STRICT: Zero questions, zero explanations.");
  });
});

describe("2. Stage overtime reset note & fresh-stage milestone", () => {
  it("formats an explicit [STAGE TIMER RESET] banner clearing prior overtime state", () => {
    const timed = formatStageTimerResetNote({
      stageNumber: 2,
      stageTitle: "Initial investigations",
      stageDurationSeconds: 300,
    });
    expect(timed).toContain("[STAGE TIMER RESET");
    expect(timed).toContain('Stage 2 ("Initial investigations")');
    expect(timed).toContain("FULL 05:00 suggested time remaining");
    expect(timed).toContain("COMPLETELY DISREGARD all earlier overtime notices");

    const untimed = formatStageTimerResetNote({
      stageNumber: 3,
      stageTitle: "Summary",
      stageDurationSeconds: null,
    });
    expect(untimed).toContain("no fixed stage timer");
  });

  it("includes stage-timer reset wording on Stage 2+ briefing triggers (Medium and Hard)", () => {
    const med = buildTutorStageBriefingTrigger({
      stageTitle: "Initial investigations",
      suggestedMinutes: 5,
      isFirstStage: false,
      hasNurse: true,
      difficulty: "Medium",
    });
    const hard = buildTutorStageBriefingTrigger({
      stageTitle: "Initial investigations",
      suggestedMinutes: 5,
      isFirstStage: false,
      hasNurse: true,
      difficulty: "Hard",
    });
    expect(med).toContain("disregard any earlier overtime notices");
    expect(med).toContain("plan and justify");
    expect(hard).toContain("disregard any earlier overtime notices");
  });

  it("resets milestone from elapsed back to ok when entering a new stage with 5 min left", () => {
    expect(getStagePacingMilestone(-45, 360)).toBe("elapsed");
    expect(getStagePacingMilestone(300, 300)).toBe("ok");
  });
});

describe("3. Duplicate reference range stripped from Value column", () => {
  it("strips inline parenthetical/bracketed ranges even when referenceRange is already provided", () => {
    expect(splitInlineReferenceRange("14.2 × 10⁹/L (5.5–12.5 × 10⁹/L)", "5.5–12.5 × 10⁹/L")).toEqual({
      value: "14.2 × 10⁹/L",
      referenceRange: "5.5–12.5 × 10⁹/L",
    });
    expect(splitInlineReferenceRange("14.2 x 10^9/L (5.5 - 12.5)", "5.5–12.5 × 10⁹/L")).toEqual({
      value: "14.2 x 10^9/L",
      referenceRange: "5.5–12.5 × 10⁹/L",
    });
    expect(splitInlineReferenceRange("38% (32–48%)", "32–48%")).toEqual({
      value: "38%",
      referenceRange: "32–48%",
    });
    expect(splitInlineReferenceRange("62 g/L (ref: 57–79 g/L)", "57–79 g/L")).toEqual({
      value: "62 g/L",
      referenceRange: "57–79 g/L",
    });
    expect(splitInlineReferenceRange("68 g/L [57–79 g/L]", "57–79 g/L")).toEqual({
      value: "68 g/L",
      referenceRange: "57–79 g/L",
    });
    expect(splitInlineReferenceRange("< 50 epg (< 200 epg)", "< 200 epg")).toEqual({
      value: "< 50 epg",
      referenceRange: "< 200 epg",
    });
    expect(splitInlineReferenceRange("520 U/L (150–400 U/L) High", "150–400 U/L")).toEqual({
      value: "520 U/L High",
      referenceRange: "150–400 U/L",
    });
  });

  it("renders Haematology and Biochemistry tables with clean Value cells and no duplicate (reference range)", () => {
    const grouped = groupFindingsIntoPanels<PanelFindingInput>([
      {
        key: "wbc",
        label: "WBC",
        value: "15.8 × 10⁹/L (5.5–12.5 × 10⁹/L)",
        referenceRange: "5.5–12.5 × 10⁹/L",
        source: "diagnostic",
      },
      {
        key: "ast",
        label: "AST",
        value: "240 U/L (ref: 150–400 U/L)",
        referenceRange: "150–400 U/L",
        source: "diagnostic",
      },
    ]);

    expect(grouped.map((g) => g.title)).toEqual(["Haematology", "Biochemistry"]);
    expect(grouped[0].items[0].value).toBe("15.8 × 10⁹/L");
    expect(grouped[0].items[0].referenceRange).toBe("5.5–12.5 × 10⁹/L");
    expect(grouped[0].items[0].abnormalFlag).toBe("high");
    expect(grouped[1].items[0].value).toBe("240 U/L");
    expect(grouped[1].items[0].referenceRange).toBe("150–400 U/L");

    const html = renderToStaticMarkup(
      <TestResultsPanel
        defaultOpen
        findings={[
          {
            key: "wbc",
            label: "WBC",
            value: "15.8 × 10⁹/L (5.5–12.5 × 10⁹/L)",
            referenceRange: "5.5–12.5 × 10⁹/L",
            source: "diagnostic",
            revealedAt: 1,
          },
          {
            key: "tp",
            label: "Total Protein",
            value: "65 g/L (57–79 g/L)",
            referenceRange: "57–79 g/L",
            source: "diagnostic",
            revealedAt: 2,
          },
        ]}
      />,
    );
    expect(html).not.toContain("15.8 × 10⁹/L (5.5–12.5");
    expect(html).not.toContain("65 g/L (57–79");
    expect(html).toContain("15.8 × 10⁹/L");
    expect(html).toContain("5.5–12.5 × 10⁹/L");
    expect(html).toContain("text-red-");
  });
});

describe("4. 4-step Tutor → Nurse → Tutor test workflow & batch handover", () => {
  const baseCase = {
    id: "case-flow",
    title: "Equine Weight Loss",
    species: "Equine",
    difficulty: "Medium",
    selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
  } as unknown as Case;

  const diagStage: Stage = {
    id: "stage-2",
    title: "Initial investigations",
    description: "Plan and interpret baseline diagnostics.",
    role: "Veterinarian",
    completed: false,
    settings: {
      stage_type: "laboratory",
      allow_physical_data: true,
      allow_diagnostic_data: true,
      suggested_duration_minutes: 7,
    },
  };

  it("instructs Easy/Medium Tutor to justify full plan -> recommend missing tests -> single Nurse handoff -> interpret before Next Stage", () => {
    const prompt = buildPersonaSystemInstruction({
      caseItem: baseCase,
      stage: diagStage,
      stages: [diagStage],
      currentStageIndex: 0,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
      persona: { displayName: "Dr. Aaron Smith", sex: "male" },
    }).systemInstruction;

    expect(prompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(prompt).toContain("STRUCTURED 4-STEP NURSE HAND-OFF");
    expect(prompt).toContain("do NOT tell the student to click the Nurse after every individual test");
    expect(prompt).toContain("PLAN & JUSTIFY FIRST");
    expect(prompt).toContain("RECOMMEND MISSING TESTS");
    expect(prompt).toContain("ONE BATCH HAND-OFF TO THE NURSE");
    expect(prompt).toContain("INTERPRET & DISCUSS BEFORE NEXT STAGE");
  });

  it("keeps Hard Tutor exam-mode neutral (no missing test hints) while still batching Nurse handoff", () => {
    const hardPrompt = buildPersonaSystemInstruction({
      caseItem: { ...baseCase, difficulty: "Hard" } as unknown as Case,
      stage: diagStage,
      stages: [diagStage],
      currentStageIndex: 0,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
      persona: { displayName: "Dr. Aaron Smith", sex: "male" },
    }).systemInstruction;

    expect(hardPrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(hardPrompt).toContain("Do NOT recommend missing tests or explain their rationale");
    expect(hardPrompt).toContain("direct them ONCE to click the Nurse");
  });

  it("merges missing tests recommended and summarized by Dr. Aaron in his final single handoff turn", () => {
    const messages: Message[] = [
      msg({
        id: "u1",
        stageIndex: 1,
        role: "user",
        personaRoleKey: "veterinarian",
        content: "I would like haematology and biochemistry to check for inflammation and organ function.",
      }),
      msg({
        id: "t1",
        stageIndex: 1,
        role: "assistant",
        personaRoleKey: "veterinarian",
        content: "Good justification. I would also recommend a faecal worm egg count — why might that be helpful?",
      }),
      msg({
        id: "u2",
        stageIndex: 1,
        role: "user",
        personaRoleKey: "veterinarian",
        content: "To screen for patent gastrointestinal parasitism.",
      }),
      msg({
        id: "t2",
        stageIndex: 1,
        role: "assistant",
        personaRoleKey: "veterinarian",
        content:
          "Exactly. Click the Nurse icon to pick up haematology, biochemistry, and faecal worm egg count together, then come back to discuss the results.",
      }),
    ];

    const handed = new Set<string>();
    const first = extractPendingVetRequestQuery({
      messages,
      currentStageIndex: 1,
      alreadyHandedOverIds: handed,
    });
    expect(first.query.toLowerCase()).toContain("haematology");
    expect(first.query.toLowerCase()).toContain("biochemistry");
    expect(first.query.toLowerCase()).toContain("faecal worm egg count");

    first.consumedMessageIds.forEach((id) => handed.add(id));
    const second = extractPendingVetRequestQuery({
      messages,
      currentStageIndex: 1,
      alreadyHandedOverIds: handed,
    });
    expect(second.query).toBe("");
    expect(second.consumedMessageIds).toEqual([]);
  });
});
