import { describe, expect, it } from "vitest";
import {
  buildFieldExtractionInstruction,
  isAiExtractableCaseField,
  isPlaceholderCaseFieldValue,
  resolveBestCaseSourceText,
} from "@/features/cases/services/caseFieldExtractor";
import { isCaseFieldAutomatable } from "@/features/prompts/services/casePromptAutomation";
import { applyCaseDefaults } from "@/features/cases/services/caseCompletion";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

describe("caseFieldExtractor & Auto-generate upgrade", () => {
  it("detects legacy placeholder instruction strings and preserves real clinical data", () => {
    expect(
      isPlaceholderCaseFieldValue(
        "List physical exam findings for an equine patient, highlighting abnormalities relevant to the suspected diagnosis.",
      ),
    ).toBe(true);
    expect(
      isPlaceholderCaseFieldValue(
        "Share diagnostic results only for investigations the learner specifically ordered.",
      ),
    ).toBe(true);
    expect(isPlaceholderCaseFieldValue("HR 36 bpm, RR 16 breaths/min, Temp 37.6 C")).toBe(false);
    expect(isPlaceholderCaseFieldValue("BAL cytology: 28% neutrophils")).toBe(false);
  });

  it("enables Auto-generate for clinical, tutor, nurse, and learning-objective fields", () => {
    for (const field of [
      "description",
      "physical_exam_findings",
      "diagnostic_findings",
      "learning_objectives",
      "veterinarian_instructions",
      "nurse_instructions",
      "lab_technician_instructions",
      "history_feedback",
    ]) {
      expect(isCaseFieldAutomatable(field)).toBe(true);
      expect(isAiExtractableCaseField(field)).toBe(true);
    }
  });

  it("assembles source text from Full Clinical History and ignores placeholder fields", () => {
    const { sourceText, sourceOrigin } = resolveBestCaseSourceText({
      caseRow: {
        title: "Coughing Warmblood",
        species: "Equine",
        details: "12yo Warmblood gelding. Physical exam: HR 36 bpm, RR 16 bpm, Temp 37.5 C. BAL: 30% neutrophils.",
        physical_exam_findings:
          "List physical exam findings for an equine patient, highlighting abnormalities relevant to the suspected diagnosis.",
        diagnostic_findings:
          "Share diagnostic results only for investigations the learner specifically ordered.",
      },
    });

    expect(sourceOrigin).toBe("saved Full Clinical History");
    expect(sourceText).toContain("HR 36 bpm");
    expect(sourceText).toContain("BAL: 30% neutrophils");
    expect(sourceText).not.toContain("List physical exam findings for an equine patient");
    expect(sourceText).not.toContain("Share diagnostic results only");
  });

  it("enforces strict non-fabrication for exam/lab extraction and tutor-aware instructions", () => {
    const physSpec = buildFieldExtractionInstruction("physical_exam_findings", ["veterinarian", "veterinary-nurse"]);
    expect(physSpec.strictFactOnly).toBe(true);
    expect(physSpec.instructions).toContain("NEVER invent");

    const diagSpec = buildFieldExtractionInstruction("diagnostic_findings", ["veterinarian", "veterinary-nurse"]);
    expect(diagSpec.strictFactOnly).toBe(true);
    expect(diagSpec.instructions).toContain("NEVER invent");

    const tutorSpec = buildFieldExtractionInstruction("veterinarian_instructions", ["veterinarian", "veterinary-nurse"]);
    expect(tutorSpec.instructions).toContain("Veterinary Nurse");

    const rubricSpec = buildFieldExtractionInstruction("history_feedback", ["veterinarian", "veterinary-nurse"]);
    expect(rubricSpec.fieldLabel).toBe("Clinical Reasoning & Assessment Rubric");
    expect(rubricSpec.instructions).toContain("NO owner/client communication");
  });

  it("does not populate placeholder instruction sentences in applyCaseDefaults", () => {
    const body: Record<string, unknown> = {
      title: "Coughing Horse",
      species: "Equine",
      condition: "Equine asthma",
    };
    applyCaseDefaults(body, { selectedRoles: ["veterinarian", "veterinary-nurse"] });

    expect(body.physical_exam_findings).toBe("");
    expect(body.diagnostic_findings).toBe("");
  });

  it("omits placeholder clinical strings from Live system instructions while keeping DISCLAIMER_SUPPRESSION", () => {
    const caseItem: Case = {
      id: "coughing-horse",
      title: "Coughing Horse",
      description: "Equine cough case.",
      species: "Equine",
      condition: "Equine asthma",
      category: "Internal Medicine",
      difficulty: "Medium",
      estimatedTime: 20,
      imageUrl: "",
      details: "Real clinical history with HR 36 bpm.",
      physicalExamFindings:
        "List physical exam findings for an equine patient, highlighting abnormalities relevant to the suspected diagnosis.",
      diagnosticFindings:
        "Share diagnostic results only for investigations the learner specifically ordered.",
    };
    const stage: Stage = {
      id: "s1",
      title: "Clinical Reasoning",
      description: "Discuss the case.",
      role: "Veterinarian",
      completed: false,
    };

    const result = buildPersonaSystemInstruction({
      caseItem,
      stage,
      personaRoleKey: "veterinarian",
      persona: { displayName: "Dr. Aaron Smith", sex: "male" },
    });

    expect(result.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(result.systemInstruction).toContain("Real clinical history with HR 36 bpm.");
    expect(result.systemInstruction).not.toContain("List physical exam findings for an equine patient");
    expect(result.systemInstruction).not.toContain("Share diagnostic results only");
  });
});
