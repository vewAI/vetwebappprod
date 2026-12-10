import { describe, expect, it } from "vitest";
import {
  getTutorNurseStageDataPermissions,
  resolveStageDataPermissions,
} from "@/features/stages/utils/stageDataPermissions";
import {
  buildPersonaSystemInstruction,
  stripDiagnosticSectionsFromDetails,
} from "@/features/live/services/systemInstructionBuilder";
import { buildConversationContext } from "@/features/live/utils/conversationContext";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import type { Message } from "@/features/chat/models/chat";

describe("per-stage clinical data permissions", () => {
  it("falls back to classic OSCE defaults when explicit flags are unset", () => {
    expect(resolveStageDataPermissions({}, "history")).toEqual({
      allowPhysical: false,
      allowDiagnostics: false,
      isExplicit: false,
    });
    expect(resolveStageDataPermissions({}, "physical")).toEqual({
      allowPhysical: true,
      allowDiagnostics: false,
      isExplicit: false,
    });
    expect(resolveStageDataPermissions({}, "laboratory")).toEqual({
      allowPhysical: false,
      allowDiagnostics: true,
      isExplicit: false,
    });
  });

  it("honors explicit allow_physical and allow_diagnostics flags on any stage", () => {
    expect(
      resolveStageDataPermissions({ allow_physical: true, allow_diagnostics: true }, "history"),
    ).toEqual({
      allowPhysical: true,
      allowDiagnostics: true,
      isExplicit: true,
    });

    expect(
      resolveStageDataPermissions({ allow_physical: true, allow_diagnostics: false }, "custom"),
    ).toEqual({
      allowPhysical: true,
      allowDiagnostics: false,
      isExplicit: true,
    });
  });

  it("prevents Nurse prompt contradiction when labs are unlocked on a fluid physical stage", () => {
    const sampleCase: Case = {
      id: "coughing-horse",
      title: "Coughing Warmblood",
      description: "Equine cough case.",
      species: "Equine",
      condition: "Equine asthma",
      category: "Internal Medicine",
      difficulty: "Medium",
      estimatedTime: 20,
      imageUrl: "",
      physicalExamFindings: "HR 36 bpm, RR 16 bpm",
      diagnosticFindings: "BAL cytology: 28% neutrophils",
    };

    const fluidPhysicalStage: Stage = {
      id: "s1",
      title: "Physical Examination & Initial Workup",
      description: "Examine and run tests as needed.",
      role: "Veterinary Nurse",
      completed: false,
      settings: {
        stage_type: "physical",
        allow_physical: true,
        allow_diagnostics: true,
      },
    };

    const nursePrompt = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage: fluidPhysicalStage,
      personaRoleKey: "veterinary-nurse",
      persona: { displayName: "Sarah Mitchell", sex: "female" },
    });

    expect(nursePrompt.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(nursePrompt.systemInstruction).toContain("FLUID STAGE DATA RELEASE");
    expect(nursePrompt.systemInstruction).toContain("BAL cytology: 28% neutrophils");
    expect(nursePrompt.systemInstruction).not.toContain("NO LABS YET");
  });

  it("defaults non-owner Tutor + Nurse History/Physical stages to exam-only (labs OFF) and Stage 2+ to both ON", () => {
    expect(
      resolveStageDataPermissions({}, "history", { isNonOwnerTutorCase: true }),
    ).toEqual({ allowPhysical: true, allowDiagnostics: false, isExplicit: false });
    expect(
      resolveStageDataPermissions({}, "physical", { isNonOwnerTutorCase: true }),
    ).toEqual({ allowPhysical: true, allowDiagnostics: false, isExplicit: false });
    expect(
      resolveStageDataPermissions({}, "laboratory", { isNonOwnerTutorCase: true }),
    ).toEqual({ allowPhysical: true, allowDiagnostics: true, isExplicit: false });

    // Multi-stage extractor defaults vs single-stage case
    expect(getTutorNurseStageDataPermissions("physical", 0, 8, "History and examination — 6 min")).toEqual({
      allowPhysical: true,
      allowDiagnostics: false,
    });
    expect(getTutorNurseStageDataPermissions("laboratory", 1, 8, "Initial investigations and haematology — 7 min")).toEqual({
      allowPhysical: true,
      allowDiagnostics: true,
    });
    expect(getTutorNurseStageDataPermissions("history", 0, 1, "Single-stage discussion")).toEqual({
      allowPhysical: true,
      allowDiagnostics: true,
    });
  });

  it("redacts diagnostic sections of details from Sarah's prompt on exam-only stages while keeping full details for Tutor", () => {
    const details = [
      "History and examination — 6 min",
      "Respiratory rate: 16 breaths/min",
      "Tracheal auscultation: Mucoid rattle",
      "",
      "Initial investigations and haematology — 7 min",
      "Eosinophils: 1.4 x 10^9/L",
      "",
      "Tracheal wash — 5 min",
      "28% eosinophils, abundant mucus",
      "",
      "Bronchoalveolar lavage (BAL) — 4 min",
      "18% eosinophils, 4% mast cells",
    ].join("\n");

    const redacted = stripDiagnosticSectionsFromDetails(details);
    expect(redacted).toContain("Respiratory rate: 16 breaths/min");
    expect(redacted).toContain("Mucoid rattle");
    expect(redacted).not.toContain("Eosinophils: 1.4");
    expect(redacted).not.toContain("28% eosinophils");
    expect(redacted).not.toContain("18% eosinophils");
    expect(redacted).toContain("Diagnostic/laboratory results withheld");

    const tutorCase: Case = {
      id: "cough-1",
      title: "Coughing Pony",
      description: "Chronic cough",
      species: "Equine",
      condition: "Cough",
      category: "Equine",
      difficulty: "Medium",
      estimatedTime: 45,
      imageUrl: "",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
      details,
      diagnosticFindings: "Baermann: positive L1 larvae",
    };
    const stage1: Stage = {
      id: "s1",
      title: "Examination and problem list",
      description: "Examine patient",
      role: "veterinarian",
      completed: false,
      settings: { stage_type: "physical" }, // NO explicit flags saved!
    };

    const nursePrompt = buildPersonaSystemInstruction({
      caseItem: tutorCase,
      stage: stage1,
      personaRoleKey: "veterinary-nurse",
    });
    expect(nursePrompt.systemInstruction).toContain("Respiratory rate: 16 breaths/min");
    expect(nursePrompt.systemInstruction).not.toContain("Baermann: positive L1 larvae");
    expect(nursePrompt.systemInstruction).not.toContain("28% eosinophils");
    expect(nursePrompt.systemInstruction).toContain("STAGE BOUNDARY - NO LABS YET");
    expect(nursePrompt.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);

    const vetPrompt = buildPersonaSystemInstruction({
      caseItem: tutorCase,
      stage: stage1,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
    });
    expect(vetPrompt.systemInstruction).toContain("28% eosinophils");
    expect(vetPrompt.systemInstruction).toContain("Baermann: positive L1 larvae");
  });
});

describe("Tutor Result Panel status sync in buildConversationContext", () => {
  const msgs: Message[] = [
    { id: "1", role: "user", content: "Can I get heart rate and CBC?", personaRoleKey: "veterinary-nurse", timestamp: "2026-12-04T12:00:00Z" },
    { id: "2", role: "assistant", content: "Results released.", personaRoleKey: "veterinary-nurse", displayRole: "Veterinary Nurse", timestamp: "2026-12-04T12:00:05Z" },
  ];

  it("appends full Result Panel values for veterinarian, label-only display awareness for nurse, and nothing for owner", () => {
    const tutorCtx = buildConversationContext(msgs, {
      viewerRoleKey: "veterinarian",
      revealedFindings: [
        { label: "Heart rate", value: "36 bpm", source: "physical" },
        { label: "CBC", value: "WBC 8.2 x 10^9/L", source: "diagnostic" },
      ],
    });

    expect(tutorCtx).toContain("[RESULT PANEL STATUS");
    expect(tutorCtx).toContain("[Exam] Heart rate: 36 bpm");
    expect(tutorCtx).toContain("[Lab/Diag] CBC: WBC 8.2 x 10^9/L");
    expect(tutorCtx).toContain("Do NOT assume the student has seen any finding or test NOT listed above");

    const nurseCtx = buildConversationContext(msgs, {
      viewerRoleKey: "veterinary-nurse",
      revealedFindings: [{ label: "Heart rate", value: "36 bpm", source: "physical" }],
    });
    expect(nurseCtx).toContain("ALREADY DISPLAYED in the student's Result Panel");
    expect(nurseCtx).toContain("- [Exam] Heart rate");
    expect(nurseCtx).not.toContain("36 bpm");

    const ownerCtx = buildConversationContext(msgs, {
      viewerRoleKey: "owner",
      revealedFindings: [{ label: "Heart rate", value: "36 bpm", source: "physical" }],
    });
    expect(ownerCtx).not.toContain("[RESULT PANEL STATUS");
  });

  it("explicitly informs the Tutor when no Result Panel findings have been obtained yet", () => {
    const tutorCtx = buildConversationContext(msgs, {
      viewerRoleKey: "veterinarian",
      revealedFindings: [],
    });

    expect(tutorCtx).toContain("student has NOT obtained any physical exam or laboratory results from the nurse yet");
  });
});
