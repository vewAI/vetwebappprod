import { describe, expect, it } from "vitest";
import { resolveStageDataPermissions } from "@/features/stages/utils/stageDataPermissions";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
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
});

describe("Tutor Result Panel status sync in buildConversationContext", () => {
  const msgs: Message[] = [
    { id: "1", role: "user", content: "Can I get heart rate and CBC?", personaRoleKey: "veterinary-nurse", timestamp: "2026-12-04T12:00:00Z" },
    { id: "2", role: "assistant", content: "Results released.", personaRoleKey: "veterinary-nurse", displayRole: "Veterinary Nurse", timestamp: "2026-12-04T12:00:05Z" },
  ];

  it("appends revealed Result Panel items for veterinarian viewer only", () => {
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
    expect(nurseCtx).not.toContain("[RESULT PANEL STATUS");
  });

  it("explicitly informs the Tutor when no Result Panel findings have been obtained yet", () => {
    const tutorCtx = buildConversationContext(msgs, {
      viewerRoleKey: "veterinarian",
      revealedFindings: [],
    });

    expect(tutorCtx).toContain("student has NOT obtained any physical exam or laboratory results from the nurse yet");
  });
});
