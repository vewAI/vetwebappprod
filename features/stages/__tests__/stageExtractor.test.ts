import { describe, expect, it } from "vitest";
import {
  assembleCaseSourceTextForStageExtraction,
  extractStagesDeterministically,
  normalizeExtractedStages,
} from "@/features/stages/services/stageExtractor";

describe("stageExtractor", () => {
  it("assembles full case source preferring longer checkpoint details when available", () => {
    const { sourceText, sourceOrigin } = assembleCaseSourceTextForStageExtraction(
      {
        title: "Coughing Warmblood",
        description: "12yo Warmblood with 3-week cough.",
        details: "Short summary only.",
        settings: {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
          persona_instructions: {
            veterinarian: "Challenge the student on airway differentials.",
          },
        },
      },
      [
        {
          details:
            "Stage 1: History & Initial Differentials\nDiscuss cough onset.\n\nStage 2: Physical Examination\nRequest respiratory vitals from nurse.\n\nStage 3: Diagnostics & BAL\nInterpret cytology.",
        },
      ],
    );

    expect(sourceOrigin).toBe("saved case checkpoint + case record");
    expect(sourceText).toContain("Stage 1: History & Initial Differentials");
    expect(sourceText).toContain("Challenge the student on airway differentials.");
  });

  it("extracts explicit numbered stages deterministically and respects Tutor + Nurse roles (no Owner)", () => {
    const doc = [
      "Stage 1: Initial Case Presentation & Differentials",
      "The student reviews the signalment and proposes prioritized differentials for chronic cough.",
      "",
      "Stage 2: Physical Examination",
      "The student asks the veterinary nurse for respiratory rate, heart rate, and lung auscultation.",
      "",
      "Stage 3: Diagnostic Workup & BAL Interpretation",
      "Discuss tracheal wash vs BAL and interpret the cytology findings.",
      "",
      "Stage 4: Management & Treatment Plan",
      "Outline environmental management and medical therapy.",
    ].join("\n");

    const stages = extractStagesDeterministically(
      doc,
      ["veterinarian", "veterinary-nurse"],
      {
        veterinarian: "Dr. Aaron Smith",
        "veterinary-nurse": "Sarah Mitchell",
      },
    );

    expect(stages).toHaveLength(4);
    expect(stages.map((s) => s.title)).toEqual([
      "Initial Case Presentation & Differentials",
      "Physical Examination",
      "Diagnostic Workup & BAL Interpretation",
      "Management & Treatment Plan",
    ]);

    // Never assigns Owner when Owner is not selected
    for (const s of stages) {
      expect(s.persona_role_key).not.toBe("owner");
    }
    expect(stages[0].persona_role_key).toBe("veterinarian");
    expect(stages[0].role_label).toBe("Dr. Aaron Smith");
    expect(stages[1].persona_role_key).toBe("veterinary-nurse");
    expect(stages[1].role_label).toBe("Sarah Mitchell");
    expect(stages[2].stage_type).toBe("laboratory");
    expect(stages[3].stage_type).toBe("treatment");

    // Multi-stage Tutor + Nurse defaults: History & Physical stages are exam-only (labs OFF),
    // while Stage 3+ investigation / treatment stages unlock both exam and labs explicitly.
    expect(stages[0].settings.allow_physical).toBe(true);
    expect(stages[0].settings.allow_diagnostics).toBe(false);
    expect(stages[1].settings.allow_physical).toBe(true);
    expect(stages[1].settings.allow_diagnostics).toBe(false);
    expect(stages[2].settings.allow_physical).toBe(true);
    expect(stages[2].settings.allow_diagnostics).toBe(true);
    expect(stages[3].settings.allow_physical).toBe(true);
    expect(stages[3].settings.allow_diagnostics).toBe(true);
  });

  it("drops invalid leading or trailing recheck_transition stages and keeps middle ones", () => {
    const normalized = normalizeExtractedStages(
      [
        { title: "Bad Leading Transition", stage_type: "recheck_transition", transition_message: "2 days later" },
        { title: "Initial Workup", stage_type: "history", persona_role_key: "owner" },
        { title: "48 Hours Later", stage_type: "recheck_transition", transition_message: "48 hours later the horse returns." },
        { title: "Recheck Assessment", stage_type: "physical", persona_role_key: "veterinary-nurse" },
        { title: "Bad Trailing Transition", stage_type: "recheck_transition", transition_message: "1 week later" },
      ],
      ["veterinarian", "veterinary-nurse"],
    );

    expect(normalized).toHaveLength(3);
    expect(normalized.map((s) => s.title)).toEqual([
      "Initial Workup",
      "48 Hours Later",
      "Recheck Assessment",
    ]);
    // Owner role remapped cleanly to veterinarian because Owner is unchecked
    expect(normalized[0].persona_role_key).toBe("veterinarian");
    expect(normalized[0].role_info_key).toBeNull();
    expect(normalized[1].stage_type).toBe("recheck_transition");
    expect(normalized[2].persona_role_key).toBe("veterinary-nurse");
  });
});
