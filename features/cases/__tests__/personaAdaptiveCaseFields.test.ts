import { describe, expect, it } from "vitest";
import {
  extractLegacyOwnerNotesForTutor,
  getCaseFieldDisplayMeta,
  getCasePersonaInstructions,
  hydrateCasePersonaInstructionFields,
  isCaseFieldVisibleForPersonas,
  moveCasePersonaInstructionFields,
} from "@/features/cases/utils/casePersonaFields";
import { prepareCaseSettings } from "@/features/cases/utils/caseAuthorship";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import {
  hasNurseOrLabPartnerForTutor,
  resolveEffectiveStagePersonaRole,
  resolveVisibleLivePersonaRoles,
} from "@/features/live/utils/resolveLivePersonas";
import { getLiveFeedbackPrompt } from "@/features/role-info/db-role-info";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

describe("persona-adaptive case fields", () => {
  it("hides owner/nurse/tech boxes for veterinarian-only cases and exposes tutor + clinical data", () => {
    const roles = ["veterinarian"];

    expect(isCaseFieldVisibleForPersonas("veterinarian_instructions", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("physical_exam_findings", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("diagnostic_findings", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("details", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("learning_objectives", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("history_feedback", roles)).toBe(true);

    expect(isCaseFieldVisibleForPersonas("owner_background", roles)).toBe(false);
    expect(isCaseFieldVisibleForPersonas("owner_follow_up", roles)).toBe(false);
    expect(isCaseFieldVisibleForPersonas("owner_diagnosis", roles)).toBe(false);
    expect(isCaseFieldVisibleForPersonas("owner_follow_up_feedback", roles)).toBe(false);
    expect(isCaseFieldVisibleForPersonas("nurse_instructions", roles)).toBe(false);
    expect(isCaseFieldVisibleForPersonas("lab_technician_instructions", roles)).toBe(false);
    expect(isCaseFieldVisibleForPersonas("findings_release_strategy", roles)).toBe(false);

    const rubricMeta = getCaseFieldDisplayMeta("history_feedback", roles);
    expect(rubricMeta.label).toBe("Clinical Reasoning & Assessment Rubric");
    expect(rubricMeta.personaBadge).toBe("Tutor feedback rubric");

    const tutorMeta = getCaseFieldDisplayMeta("veterinarian_instructions", roles);
    expect(tutorMeta.personaBadge).toBe("Veterinarian / Tutor only");
  });

  it("shows owner and nurse boxes when owner + veterinary-nurse are selected", () => {
    const roles = ["owner", "veterinary-nurse"];

    expect(isCaseFieldVisibleForPersonas("owner_background", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("owner_follow_up", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("owner_diagnosis", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("owner_follow_up_feedback", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("nurse_instructions", roles)).toBe(true);
    expect(isCaseFieldVisibleForPersonas("findings_release_strategy", roles)).toBe(true);

    expect(isCaseFieldVisibleForPersonas("veterinarian_instructions", roles)).toBe(false);
    expect(isCaseFieldVisibleForPersonas("lab_technician_instructions", roles)).toBe(false);

    const rubricMeta = getCaseFieldDisplayMeta("history_feedback", roles);
    expect(rubricMeta.label).toBe("History-Taking Rubric");
  });

  it("moves virtual persona instruction fields into settings and hydrates them back cleanly", () => {
    const body = moveCasePersonaInstructionFields({
      id: "coughing-horse",
      title: "Coughing Horse",
      veterinarian_instructions: "Probe respiratory differentials calmly without volunteering BAL cytology.",
      nurse_instructions: "",
      lab_technician_instructions: "Note tracheal wash pending unless requested.",
    });

    expect(body.veterinarian_instructions).toBeUndefined();
    expect(body.nurse_instructions).toBeUndefined();
    expect(body.lab_technician_instructions).toBeUndefined();

    const parsed = getCasePersonaInstructions(body.settings);
    expect(parsed.veterinarian).toBe("Probe respiratory differentials calmly without volunteering BAL cytology.");
    expect(parsed["veterinary-nurse"]).toBeUndefined();
    expect(parsed["lab-technician"]).toBe("Note tracheal wash pending unless requested.");

    const hydrated = hydrateCasePersonaInstructionFields(body);
    expect(hydrated.veterinarian_instructions).toBe(
      "Probe respiratory differentials calmly without volunteering BAL cytology.",
    );
    expect(hydrated.lab_technician_instructions).toBe("Note tracheal wash pending unless requested.");
  });

  it("deep-merges persona_instructions in prepareCaseSettings", () => {
    const existing = {
      persona_instructions: {
        veterinarian: "Keep probing differential list.",
        "veterinary-nurse": "Keep equine digital pulses distinct.",
      },
    };
    const incoming = {
      persona_instructions: {
        veterinarian: "Updated tutor instructions.",
      },
    };
    const merged = prepareCaseSettings(incoming, existing, "00000000-0000-0000-0000-000000000001", false);
    const parsed = getCasePersonaInstructions(merged);
    expect(parsed.veterinarian).toBe("Updated tutor instructions.");
    expect(parsed["veterinary-nurse"]).toBe("Keep equine digital pulses distinct.");
  });

  it("extracts educator-authored notes from legacy owner fields while ignoring boilerplate templates", () => {
    const notes = extractLegacyOwnerNotesForTutor({
      owner_background: "Role: Animal owner or primary caretaker.\nPatient: Horse\nBoilerplate",
      owner_follow_up: "Ask the student to justify why they want endoscopy before BAL.",
      owner_diagnosis: "Confirm equine asthma management plan.",
    });
    expect(notes).not.toContain("Boilerplate");
    expect(notes).toContain("Ask the student to justify why they want endoscopy before BAL.");
    expect(notes).toContain("Confirm equine asthma management plan.");
  });
});

describe("isolated per-persona Live system instructions", () => {
  const sampleCase: Case = {
    id: "coughing-horse",
    title: "Coughing Warmblood Gelding",
    description: "12yo Warmblood with 3-week cough during exercise.",
    species: "Equine",
    condition: "Equine asthma",
    category: "Internal Medicine",
    difficulty: "Medium",
    estimatedTime: 20,
    imageUrl: "",
    patientName: "Apollo",
    patientAge: "12 years",
    patientSex: "Gelding",
    details: "Coughs mainly at start of trot; kept in dusty straw bedding.",
    physicalExamFindings: "HR 36 bpm, RR 16 bpm, Temp 37.6 C, slight tracheal mucus on auscultation.",
    diagnosticFindings: "BAL cytology: 28% neutrophils, 4% mast cells.",
    ownerBackground: "SECRET_OWNER_ONLY_CONTEXT: Worried about competition season next month.",
  };

  const starterStage: Stage = {
    id: "stage-1",
    title: "Clinical Consultation",
    description: "Discuss the coughing horse with the veterinary tutor.",
    role: "Veterinarian",
    completed: false,
  };

  it("gives veterinarian tutor full clinical data with strict on-demand disclosure and zero owner bleed", () => {
    const result = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage: starterStage,
      personaRoleKey: "veterinarian",
      ownerBackground: sampleCase.ownerBackground,
      personaCaseInstructions: "TUTOR_ONLY_NOTE: Challenge the student on airway sampling choice.",
      persona: { displayName: "Aaron Smith", sex: "male" },
    });

    expect(result.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(result.systemInstruction).toContain("TUTOR_ONLY_NOTE: Challenge the student on airway sampling choice.");
    expect(result.systemInstruction).toContain("HR 36 bpm");
    expect(result.systemInstruction).toContain("BAL cytology: 28% neutrophils");
    expect(result.systemInstruction).toContain("STRICT ON-DEMAND DISCLOSURE");
    expect(result.systemInstruction).not.toContain("SECRET_OWNER_ONLY_CONTEXT");
  });

  it("isolates owner from clinical findings and tutor instructions", () => {
    const result = buildPersonaSystemInstruction({
      caseItem: sampleCase,
      stage: { ...starterStage, title: "History Taking", role: "Owner" },
      personaRoleKey: "owner",
      ownerBackground: sampleCase.ownerBackground,
      personaCaseInstructions: "TUTOR_ONLY_NOTE: Should never appear for owner.",
      persona: { displayName: "Jane Doe", sex: "female" },
    });

    expect(result.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(result.systemInstruction).toContain("SECRET_OWNER_ONLY_CONTEXT");
    expect(result.systemInstruction).not.toContain("TUTOR_ONLY_NOTE");
    expect(result.systemInstruction).not.toContain("BAL cytology");
    expect(result.systemInstruction).not.toContain("HR 36 bpm");
  });
});

describe("tutor-aware Live feedback prompt", () => {
  it("switches to clinical reasoning evaluation when no owner is present", () => {
    const prompt = getLiveFeedbackPrompt(
      {
        history_feedback: "Student should distinguish upper vs lower airway causes of cough.",
        settings: {
          selected_persona_roles: ["veterinarian"],
          persona_instructions: {
            veterinarian: "Ask the student to justify BAL vs tracheal wash.",
          },
        },
      },
      "Turn 1 | Veterinarian / Tutor: What are your top differentials?\n\nTurn 2 | Student: Equine asthma or infectious respiratory disease.",
      { hasOwner: false, hasTutor: true, hasNurse: false, hasLabTech: false },
    );

    expect(prompt).toContain("CLINICAL REASONING & VETERINARY TUTOR SESSION ASSESSMENT");
    expect(prompt).toContain("There is NO simulated animal owner/client in this session.");
    expect(prompt).toContain("Student should distinguish upper vs lower airway causes of cough.");
    expect(prompt).toContain("Ask the student to justify BAL vs tracheal wash.");
    expect(prompt).not.toContain("Calgary-Cambridge");
  });

  it("keeps Calgary-Cambridge communication assessment when an owner is present", () => {
    const prompt = getLiveFeedbackPrompt(
      {
        settings: {
          selected_persona_roles: ["owner", "veterinary-nurse"],
        },
      },
      "Turn 1 | Owner: My horse has been coughing.\n\nTurn 2 | Student: Tell me more about when it started.",
      { hasOwner: true, hasTutor: false, hasNurse: true, hasLabTech: false },
    );

    expect(prompt).toContain("Calgary-Cambridge");
    expect(prompt).toContain("VOICE-TO-VOICE COMMUNICATION ASSESSMENT");
  });
});

describe("Tutor + Nurse (no Owner) tab isolation and delegation", () => {
  it("shows only VET and NURSE tabs/buttons and starts on VET even if legacy stages say owner", () => {
    const selected = ["veterinarian", "veterinary-nurse"];

    const visible = resolveVisibleLivePersonaRoles({
      selectedPersonaRoles: selected,
      stageRoles: new Set(["owner", "veterinary-nurse"]),
      personaDirectoryKeys: ["veterinarian", "veterinary-nurse"],
      activePersonaKey: "veterinarian",
      hasLabStage: false,
    });

    expect(visible).toEqual(["veterinarian", "veterinary-nurse"]);
    expect(resolveEffectiveStagePersonaRole("owner", selected)).toBe("veterinarian");
    expect(
      hasNurseOrLabPartnerForTutor({
        selectedPersonaRoles: selected,
        personaDirectoryKeys: ["veterinarian", "veterinary-nurse"],
      }),
    ).toBe(true);
  });

  it("instructs the veterinary tutor to delegate raw exam/lab requests to the Nurse tab when Nurse is present", () => {
    const caseItem: Case = {
      id: "coughing-horse",
      title: "Coughing Warmblood Gelding",
      description: "12yo Warmblood with cough.",
      species: "Equine",
      condition: "Equine asthma",
      category: "Internal Medicine",
      difficulty: "Medium",
      estimatedTime: 20,
      imageUrl: "",
      physicalExamFindings: "HR 36 bpm, RR 16 bpm",
      diagnosticFindings: "BAL cytology: 28% neutrophils",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
    };

    const stage: Stage = {
      id: "stage-1",
      title: "Clinical Consultation",
      description: "Discuss the coughing horse.",
      role: "Veterinarian",
      completed: false,
    };

    const tutorPrompt = buildPersonaSystemInstruction({
      caseItem,
      stage,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
      persona: { displayName: "Aaron Smith", sex: "male" },
    });

    expect(tutorPrompt.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(tutorPrompt.systemInstruction).toContain("DELEGATE EXAM & LAB RESULTS TO THE NURSE (STRICT)");
    expect(tutorPrompt.systemInstruction).toContain("NURSE HAND-OFF FOR EXAM & LAB RESULTS (CRITICAL)");

    // On a History/Examination stage with no explicit allow_diagnostics flag, the Nurse
    // exposes physical exam findings ONLY (matching Stage Manager's unticked Labs box).
    const nurseExamStagePrompt = buildPersonaSystemInstruction({
      caseItem,
      stage: { ...stage, title: "History Taking", role: "Veterinary Nurse" },
      personaRoleKey: "veterinary-nurse",
      persona: { displayName: "Sarah Mitchell", sex: "female" },
    });

    expect(nurseExamStagePrompt.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(nurseExamStagePrompt.systemInstruction).toContain("HR 36 bpm");
    expect(nurseExamStagePrompt.systemInstruction).not.toContain("BAL cytology: 28% neutrophils");

    // Once on a Stage 2+ laboratory/diagnostic stage (or with allow_diagnostics: true),
    // the Nurse gets access to both physical exam & diagnostic results.
    const nurseLabStagePrompt = buildPersonaSystemInstruction({
      caseItem,
      stage: {
        ...stage,
        title: "Initial investigations and haematology",
        role: "Veterinary Nurse",
        settings: { stage_type: "laboratory", allow_physical: true, allow_diagnostics: true },
      },
      personaRoleKey: "veterinary-nurse",
      persona: { displayName: "Sarah Mitchell", sex: "female" },
    });

    expect(nurseLabStagePrompt.systemInstruction).toContain(DISCLAIMER_SUPPRESSION);
    expect(nurseLabStagePrompt.systemInstruction).toContain("HR 36 bpm");
    expect(nurseLabStagePrompt.systemInstruction).toContain("BAL cytology: 28% neutrophils");
  });
});
