import { describe, expect, it } from "vitest";
import {
  buildNurseHandoverAnnouncementTrigger,
  doesStageExpectNurseResults,
  extractPendingVetRequestQuery,
  extractEarlierDeferredTests,
  nurseInvitationId,
  hasReceivedStageResultsFromNurse,
  summarizeHandoverPanelLabels,
} from "@/features/live/utils/nurseHandover";
import { formatPacingStatusForPrompt } from "@/features/stages/utils/stageTimer";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Message } from "@/features/chat/models/chat";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

function msg(overrides: Partial<Message>): Message {
  return {
    id: overrides.id ?? "m1",
    role: overrides.role ?? "user",
    content: overrides.content ?? "",
    timestamp: "2026-12-05T22:00:00.000Z",
    stageIndex: overrides.stageIndex ?? 1,
    personaRoleKey: overrides.personaRoleKey ?? "veterinarian",
    displayRole: overrides.displayRole ?? "You",
    status: "sent",
  };
}

describe("Nurse-results prerequisite gate & automatic Vet -> Nurse test handover", () => {
  it.each([
    "Click the Nurse icon to pick up your results.",
    "Please switch to the nurse tab now.",
    "Go over to the nurse and collect the blood results.",
    "Collect the results from the nurse.",
    "You can now ask the nurse for those.",
  ])("points to Nurse on a live tutor invitation: %s", content => {
    const invitation = msg({ role: "assistant", content });
    expect(nurseInvitationId([invitation], 1)).toBe(invitation.id);
    expect(nurseInvitationId([invitation], 2)).toBeNull();
    expect(nurseInvitationId([invitation, msg({ role: "assistant", content: "What did you notice?" })], 1)).toBeNull();
  });

  it.each([
    "Don't click the Nurse tab yet.",
    "Before you go to the nurse, what else would you check?",
    "Let's not ask the nurse just yet.",
    "The nurse will have those results later.",
    "You can ask the nurse in the next stage.",
  ])("ignores a mention or a postponed handover: %s", content => {
    expect(nurseInvitationId([msg({ role: "assistant", content })], 1)).toBeNull();
  });

  it("ignores requests from a student or another persona", () => {
    const content = "Go to the Nurse tab";
    expect(nurseInvitationId([msg({ content })], 1)).toBeNull();
    expect(nurseInvitationId([msg({ content, role: "assistant", personaRoleKey: "owner" })], 1)).toBeNull();
  });

  it("requires nurse results on exam/investigation/test stages but not on pure immunology or summary stages", () => {
    expect(
      doesStageExpectNurseResults({
        stageTitle: "History and examination",
        stageType: "physical",
        allowPhysical: true,
        allowDiagnostics: false,
        hasClinicalDataTeam: true,
      }),
    ).toBe(true);

    expect(
      doesStageExpectNurseResults({
        stageTitle: "Initial investigations and haematology",
        stageType: "laboratory",
        allowPhysical: true,
        allowDiagnostics: true,
        hasClinicalDataTeam: true,
      }),
    ).toBe(true);

    expect(
      doesStageExpectNurseResults({
        stageTitle: "Faecal worm egg count",
        stageType: "laboratory",
        allowPhysical: true,
        allowDiagnostics: true,
        hasClinicalDataTeam: true,
      }),
    ).toBe(true);

    expect(
      doesStageExpectNurseResults({
        stageTitle: "Parasite life cycles and Baermann test",
        stageType: "laboratory",
        allowPhysical: true,
        allowDiagnostics: true,
        hasClinicalDataTeam: true,
      }),
    ).toBe(true);

    expect(
      doesStageExpectNurseResults({
        stageTitle: "Host–parasite immunology",
        stageType: "custom",
        allowPhysical: true,
        allowDiagnostics: true,
        hasClinicalDataTeam: true,
      }),
    ).toBe(false);

    expect(
      doesStageExpectNurseResults({
        stageTitle: "Case summary and follow-up",
        stageType: "custom",
        allowPhysical: true,
        allowDiagnostics: true,
        hasClinicalDataTeam: true,
      }),
    ).toBe(false);

    expect(
      doesStageExpectNurseResults({
        stageTitle: "Initial investigations and haematology",
        stageType: "laboratory",
        allowPhysical: true,
        allowDiagnostics: true,
        hasClinicalDataTeam: false,
      }),
    ).toBe(false);
  });

  it("tracks per-stage receipt of physical vs diagnostic results and blocks Next Stage pacing cues until received", () => {
    // Stage 1 physical findings do NOT satisfy Stage 2 haematology/investigations gate
    const stage1Only = [{ source: "physical" as const, stageIndex: 0 }];
    expect(
      hasReceivedStageResultsFromNurse({
        revealedFindings: stage1Only,
        currentStageIndex: 0,
        allowPhysical: true,
        allowDiagnostics: false,
        stageTitle: "History and examination",
      }),
    ).toBe(true);
    expect(
      hasReceivedStageResultsFromNurse({
        revealedFindings: stage1Only,
        currentStageIndex: 1,
        allowPhysical: true,
        allowDiagnostics: true,
        stageTitle: "Initial investigations and haematology",
      }),
    ).toBe(false);
    expect(
      hasReceivedStageResultsFromNurse({
        revealedFindings: [...stage1Only, { source: "diagnostic", stageIndex: 1 }],
        currentStageIndex: 1,
        allowPhysical: true,
        allowDiagnostics: true,
        stageTitle: "Initial investigations and haematology",
      }),
    ).toBe(true);

    const waitingNote = formatPacingStatusForPrompt({
      stageTitle: "Faecal worm egg count",
      nextStageTitle: "Parasite life cycles and Baermann test",
      stageSecondsLeft: -15,
      stageDurationSeconds: 360,
      sessionElapsedSeconds: 900,
      totalCaseSeconds: 2700,
      awaitingNurseResults: true,
    });
    expect(waitingNote).toContain("Do NOT propose clicking Next Stage yet");
    expect(waitingNote).toContain("click the Nurse");

    const readyNote = formatPacingStatusForPrompt({
      stageTitle: "Faecal worm egg count",
      nextStageTitle: "Parasite life cycles and Baermann test",
      stageSecondsLeft: -15,
      stageDurationSeconds: 360,
      sessionElapsedSeconds: 900,
      totalCaseSeconds: 2700,
      awaitingNurseResults: false,
    });
    expect(readyNote).toContain("calmly recommend clicking Next Stage");
  });

  it("extracts non-negated tests discussed with the Tutor, ignores rejected/deferred clauses, and deduplicates consumed IDs", () => {
    const messages: Message[] = [
      msg({ id: "v1", stageIndex: 1, role: "user", personaRoleKey: "veterinarian", content: "Let's run haematology and biochemistry, rather than a BAL right now. Don't do radiographs yet." }),
      msg({ id: "v2", stageIndex: 1, role: "assistant", personaRoleKey: "veterinarian", content: "Good plan — click the Nurse to collect haematology and biochemistry." }),
    ];
    const handed = new Set<string>();
    const first = extractPendingVetRequestQuery({
      messages,
      currentStageIndex: 1,
      alreadyHandedOverIds: handed,
    });
    expect(first.consumedMessageIds).toEqual(["v1"]);
    expect(first.query.toLowerCase()).toContain("haematology and biochemistry");
    expect(first.query.toLowerCase()).not.toContain("bal");
    expect(first.query.toLowerCase()).not.toContain("radiograph");

    first.consumedMessageIds.forEach((id) => handed.add(id));
    const second = extractPendingVetRequestQuery({
      messages,
      currentStageIndex: 1,
      alreadyHandedOverIds: handed,
    });
    expect(second.query).toBe("");
    expect(second.consumedMessageIds).toEqual([]);
  });

  it("carries forward explicit Tutor test directives when the student simply replies 'Yes, let's do that'", () => {
    const messages: Message[] = [
      msg({ id: "t1", stageIndex: 2, role: "assistant", personaRoleKey: "veterinarian", content: "Great reasoning — ask the nurse for a faecal worm egg count and then tell me what you think." }),
      msg({ id: "u1", stageIndex: 2, role: "user", personaRoleKey: "veterinarian", content: "Yes, sounds good!" }),
    ];
    const res = extractPendingVetRequestQuery({
      messages,
      currentStageIndex: 2,
      alreadyHandedOverIds: new Set(),
    });
    expect(res.query.toLowerCase()).toContain("faecal worm egg count");
  });

  it("collapses multi-analyte CBC/biochem runs to panel titles and formats Sarah's handover announcement with Dr. Smith's name", () => {
    const labels = summarizeHandoverPanelLabels([
      { label: "WBC", source: "diagnostic", panelId: "haematology", panelTitle: "Haematology" },
      { label: "PCV", source: "diagnostic", panelId: "haematology", panelTitle: "Haematology" },
      { label: "Eosinophils", source: "diagnostic", panelId: "haematology", panelTitle: "Haematology" },
      { label: "AST", source: "diagnostic", panelId: "biochemistry", panelTitle: "Biochemistry" },
      { label: "GGT", source: "diagnostic", panelId: "biochemistry", panelTitle: "Biochemistry" },
      { label: "Albumin", source: "diagnostic", panelId: "biochemistry", panelTitle: "Biochemistry" },
      { label: "Faecal worm egg count", source: "diagnostic", panelId: "fwec", panelTitle: "Faecal Worm Egg Count (FWEC)" },
    ]);
    expect(labels).toEqual(["Haematology", "Biochemistry", "Faecal Worm Egg Count (FWEC)"]);

    const trigger = buildNurseHandoverAnnouncementTrigger({
      tutorDisplayName: "Dr. Aaron Smith",
      releasedItems: [
        { label: "WBC", source: "diagnostic", panelId: "haematology", panelTitle: "Haematology" },
        { label: "PCV", source: "diagnostic", panelId: "haematology", panelTitle: "Haematology" },
        { label: "RBC", source: "diagnostic", panelId: "haematology", panelTitle: "Haematology" },
      ],
    });
    expect(trigger?.startsWith("[SYS_TRIGGER]")).toBe(true);
    expect(trigger).toContain("As discussed with Dr. Aaron Smith, these are the results for Haematology, which you can find in the Result Panel.");
    expect(trigger).toContain("Do NOT recite individual numbers");
  });

  it("embeds the nurse-results prerequisite and handover exception in system instructions while preserving DISCLAIMER_SUPPRESSION", () => {
    const caseItem = {
      id: "case-horse",
      title: "Chronic Coughing Horse",
      species: "Equine",
      difficulty: "Medium",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
    } as unknown as Case;
    const stages: Stage[] = [
      {
        id: "s1",
        title: "Initial investigations and haematology",
        description: "Plan bloods",
        completed: false,
        role: "Veterinarian",
        settings: { stage_type: "laboratory", allow_physical: true, allow_diagnostics: true, suggested_duration_minutes: 7 },
      },
      {
        id: "s2",
        title: "Faecal worm egg count",
        description: "Check FWEC",
        completed: false,
        role: "Veterinarian",
        settings: { stage_type: "laboratory", allow_physical: true, allow_diagnostics: true, suggested_duration_minutes: 6 },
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
    expect(vetPrompt).toContain("PREREQUISITE BEFORE PROPOSING NEXT STAGE");
    expect(vetPrompt).toContain("passed over to the nurse automatically");
    expect(vetPrompt).toContain("Yes, an FWEC is appropriate. We'll discuss it in the next stage.");
    const later = buildPersonaSystemInstruction({
      caseItem, stage: stages[1], stages, currentStageIndex: 1,
      personaRoleKey: "veterinarian", hasClinicalDataTeam: true,
    });
    expect(later.systemInstruction).not.toContain("FWEC IS RESERVED");
    expect(extractEarlierDeferredTests({
      messages: [msg({ content: "Haematology and FWEC", stageIndex: 0 })],
      stages, currentStageIndex: 1, isNonOwnerTutorCase: true,
    })).toEqual(["faecal worm egg count (FWEC)"]);

    const nursePrompt = buildPersonaSystemInstruction({
      caseItem,
      stage: stages[0],
      stages,
      currentStageIndex: 0,
      personaRoleKey: "veterinary-nurse",
    }).systemInstruction;
    expect(nursePrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(nursePrompt).toContain("EXCEPTION — VET HANDOVER");
  });
});
