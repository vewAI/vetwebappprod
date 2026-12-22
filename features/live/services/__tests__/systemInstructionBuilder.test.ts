import { describe, expect, it } from "vitest";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import { buildPersonaSystemInstruction } from "../systemInstructionBuilder";

const caseItem: Case = {
  id: "case-1",
  title: "Horse case",
  description: "A clinical communication case",
  species: "Horse",
  condition: "Lameness",
  category: "Equine",
  difficulty: "Easy",
  estimatedTime: 10,
  imageUrl: "",
};

const stage: Stage = {
  id: "stage-1",
  title: "History Taking",
  description: "Take the history",
  completed: false,
  role: "owner",
  settings: { stage_type: "history" },
};

describe("buildPersonaSystemInstruction", () => {
  it("withholds future overnight history until the written recheck is passed", () => {
    const stages = [stage, { ...stage, settings: { stage_type: "recheck_transition" },
      transitionMessage: "13 hours after the 21:00 visit, it is 10:00 the next morning." }, { ...stage, title: "Follow up" }];
    const prompt = (index: number) => buildPersonaSystemInstruction({
      caseItem: { ...caseItem, description: "Seen at 21:00. Day 2 wet bedding." },
      stages, stage: stages[index], currentStageIndex: index, personaRoleKey: "owner",
      ownerBackground: "Last night was quiet. Saw damp patches overnight but did not see urination.",
      personaCaseInstructions: "At recheck report reduced intake.",
    }).systemInstruction;
    expect(prompt(0)).toContain("Last night was quiet");
    expect(prompt(0)).toContain("Initial consultation at 21:00");
    expect(prompt(0)).toContain("has not happened");
    expect(prompt(0)).not.toMatch(/wet bedding|damp patches|reduced intake|10:00/);
    expect(prompt(2)).toContain("10:00 the next morning");
    expect(prompt(2)).toContain("damp patches overnight but did not see urination");
  });

  it("refers yard-wide concerns only to an available equine yard manager", () => {
    const owner = (selectedPersonaRoles: string[], species = "Horse") =>
      buildPersonaSystemInstruction({
        caseItem: { ...caseItem, species, category: species, selectedPersonaRoles },
        stage, personaRoleKey: "owner",
      }).systemInstruction;
    const referral = "speak to the yard manager about the other horses";
    expect(owner(["owner", "producer-yard"])).toContain(referral);
    expect(owner(["owner", "veterinary-nurse"])).not.toContain(referral);
    expect(owner(["owner", "producer-yard"], "Cattle")).not.toContain(referral);
  });

  it("keeps the yard manager from suggesting the student's next measure", () => {
    const { systemInstruction } = buildPersonaSystemInstruction({
      caseItem, stage, personaRoleKey: "producer-yard",
    });
    expect(systemInstruction).toContain("Never volunteer a solution");
    expect(systemInstruction).toContain("Only after the student proposes a specific measure");
    expect(systemInstruction).not.toContain("speak to the yard manager about the other horses");
  });

  it.each(["owner", "veterinary-nurse", "lab-technician"])(
    "includes the British accent directive for %s",
    (personaRoleKey) => {
      const result = buildPersonaSystemInstruction({
        caseItem,
        stage,
        personaRoleKey,
      });

      expect(result.systemInstruction).toContain("British English accent");
      expect(result.systemInstruction).toContain("Received Pronunciation");
    },
  );

  it("includes the classic shared guideline and role-info stage contract", () => {
    const result = buildPersonaSystemInstruction({
      caseItem,
      stage: {
        ...stage,
        roleInfoKey: "getOwnerPrompt",
      },
      personaRoleKey: "owner",
      persona: {
        displayName: "Maria Smith",
        behaviorPrompt: "You are worried but cooperative and answer in plain language.",
      },
    });

    expect(result.systemInstruction).toContain("LIVE SESSION GUIDELINES");
    expect(result.systemInstruction).toContain("CLASSIC ROLE-INFO LAYER (getOwnerPrompt)");
    expect(result.systemInstruction).toContain("You are worried but cooperative");

    const stagePromptResult = buildPersonaSystemInstruction({
      caseItem,
      stage: {
        ...stage,
        roleInfoKey: "getOwnerPrompt",
        stagePrompt: "Open with the presenting complaint, then wait for the student's questions.",
      },
      personaRoleKey: "owner",
    });
    expect(stagePromptResult.systemInstruction).toContain("Open with the presenting complaint");
    expect(stagePromptResult.systemInstruction).not.toContain("CLASSIC ROLE-INFO LAYER (getOwnerPrompt)");
    expect(result.systemInstruction).toContain("PERSONA IDENTITY (STRICT)");
  });

  it("injects only the structured test index, never the values, and forbids dumping unrequested tests", () => {
    const structuredCase: Case = {
      ...caseItem,
      diagnosticFindings: "Haematology\nWBC 9.8 x10^9/L\n\nBiochemistry\nCreatinine 210 umol/L",
      structuredFindings: [
        { id: "haematology", title: "Haematology (CBC)", content: "WBC 9.8 x10^9/L (5.5-12.5)" },
        { id: "biochemistry", title: "Biochemistry", content: "Creatinine 210 umol/L (60-180)" },
      ],
    };

    const result = buildPersonaSystemInstruction({
      caseItem: structuredCase,
      stage: { ...stage, settings: { stage_type: "laboratory" } },
      personaRoleKey: "veterinary-nurse",
    });

    expect(result.systemInstruction).toContain("Available diagnostic tests (INDEX ONLY");
    expect(result.systemInstruction).toContain("Haematology (CBC), Biochemistry");
    expect(result.systemInstruction).toContain("DIAGNOSTIC TEST ISOLATION");
    expect(result.systemInstruction).not.toContain("9.8 x10^9/L");
    expect(result.systemInstruction).not.toContain("210 umol/L");
  });

  it("tells the nurse to defer procedures and withholds their authored values during the exam", () => {
    const result = buildPersonaSystemInstruction({
      caseItem: { ...caseItem, physicalExamFindings: "- Abdomen & GI: Gut sounds decreased. NGT has no reflux. Abdominocentesis yields no fluid.\n- Rectal palpation: Vault empty." },
      stage: { ...stage, title: "Physical Examination", settings: { stage_type: "physical" } },
      personaRoleKey: "veterinary-nurse",
    });
    expect(result.systemInstruction).toContain("Gut sounds decreased");
    expect(result.systemInstruction).toContain("must wait until diagnostics");
    expect(result.systemInstruction).not.toMatch(/no reflux|yields no fluid|vault empty/i);
  });

  it("omits diagnostic findings from clinical data during history and physical exam stages", () => {
    const caseWithBoth: Case = {
      ...caseItem,
      physicalExamFindings: "Heart rate: 40 bpm\nRespiratory rate: 16 bpm",
      diagnosticFindings: "Haematology: Normal\nBiochemistry: Elevated lactate",
    };

    const physicalResult = buildPersonaSystemInstruction({
      caseItem: caseWithBoth,
      stage: {
        ...stage,
        id: "stage-2",
        title: "Physical Examination",
        settings: { stage_type: "physical" },
      },
      personaRoleKey: "veterinary-nurse",
    });

    expect(physicalResult.systemInstruction).toContain("Physical Examination Findings:");
    expect(physicalResult.systemInstruction).toContain("Heart rate: 40 bpm");
    expect(physicalResult.systemInstruction).not.toContain("Diagnostic/Lab Results:");
    expect(physicalResult.systemInstruction).not.toContain("Elevated lactate");
    expect(physicalResult.systemInstruction).toContain("STAGE BOUNDARY - NO LABS YET");

    const labResult = buildPersonaSystemInstruction({
      caseItem: caseWithBoth,
      stage: {
        ...stage,
        id: "stage-3",
        title: "Laboratory Tests",
        settings: { stage_type: "diagnostic" },
      },
      personaRoleKey: "veterinary-nurse",
    });

    expect(labResult.systemInstruction).toContain("Diagnostic/Lab Results:");
    expect(labResult.systemInstruction).toContain("CURRENT STAGE: Laboratory Tests (laboratory)");
    expect(labResult.systemInstruction).toContain("Elevated lactate");
  });

  it("gives the owner author-supplied exercise facts when the persona background omits them", () => {
    const result = buildPersonaSystemInstruction({
      caseItem: {
        ...caseItem,
        details: "2 Presenting signs and clinical history\n2.4 Frequency, severity and triggers\nToday 30 km hilly; usual rides 10–15 km flat.\nEssential\n3.6 Exercise, work, training or daily activity\nUsually 10–15 km flat.\nEssential",
      },
      stage,
      personaRoleKey: "owner",
      ownerBackground: "She thought it was an enjoyable weekend hack.",
    });

    expect(result.systemInstruction).toContain("AUTHOR-SUPPLIED HISTORY FACTS");
    expect(result.systemInstruction).toContain("Today 30 km hilly; usual rides 10–15 km flat.");
    expect(result.systemInstruction).toContain("these take precedence over shorthand owner background");
  });

  describe("difficulty-based clinical reasoning guidance for veterinary nurse", () => {
    it("scaffolds student reasoning without quizzing the clinician when difficulty is Easy", () => {
      const easyResult = buildPersonaSystemInstruction({
        caseItem: { ...caseItem, difficulty: "Easy" },
        stage: { ...stage, settings: { stage_type: "physical" } },
        personaRoleKey: "veterinary-nurse",
      });

      expect(easyResult.systemInstruction).toContain("CLINICAL REASONING GUIDANCE (EARLY-YEAR / NOVICE STUDENT SCAFFOLDING)");
      expect(easyResult.systemInstruction).toContain("NO SOCRATIC QUIZZING OF THE CLINICIAN");
      expect(easyResult.systemInstruction).toContain("NEVER ask the doctor 'What do you think?'");
      expect(easyResult.systemInstruction).toContain("Never ask for a differential or justification before making the requested result available");
      expect(easyResult.systemInstruction).toContain("NON-SPOILER GUARDRAIL");
      expect(easyResult.systemInstruction).toContain("CLINICAL REASONING SCAFFOLDING (EASY DIFFICULTY)");
      expect(easyResult.systemInstruction).toContain("EQUINE CLINICAL DISTINCTION - DIGITAL PULSES VS PERIPHERAL PULSES");
    });

    it("provides standard professional assistance when difficulty is Medium", () => {
      const mediumResult = buildPersonaSystemInstruction({
        caseItem: { ...caseItem, difficulty: "Medium" },
        stage: { ...stage, settings: { stage_type: "physical" } },
        personaRoleKey: "veterinary-nurse",
      });

      expect(mediumResult.systemInstruction).toContain("CLINICAL REASONING GUIDANCE (INTERMEDIATE CLINICAL PRACTICE)");
      expect(mediumResult.systemInstruction).toContain("standard professional clinical assistance");
      expect(mediumResult.systemInstruction).not.toContain("EARLY-YEAR / NOVICE");
    });

    it("enforces strict exam neutrality and no hints when difficulty is Hard", () => {
      const hardResult = buildPersonaSystemInstruction({
        caseItem: { ...caseItem, difficulty: "Hard" },
        stage: { ...stage, settings: { stage_type: "physical" } },
        personaRoleKey: "veterinary-nurse",
      });

      expect(hardResult.systemInstruction).toContain("CLINICAL REASONING GUIDANCE (ADVANCED / EXAM SIMULATION)");
      expect(hardResult.systemInstruction).toContain("STRICT NEUTRALITY");
      expect(hardResult.systemInstruction).toContain("EXAM CONDITIONS (HARD DIFFICULTY)");
      expect(hardResult.systemInstruction).not.toContain("SOCRATIC QUESTIONS");
    });

    it("does not include nurse clinical reasoning guidance for non-clinical roles (owner)", () => {
      const ownerResult = buildPersonaSystemInstruction({
        caseItem: { ...caseItem, difficulty: "Easy" },
        stage: { ...stage, settings: { stage_type: "history" } },
        personaRoleKey: "owner",
      });

      expect(ownerResult.systemInstruction).not.toContain("CLINICAL REASONING GUIDANCE");
      expect(ownerResult.systemInstruction).not.toContain("SOCRATIC QUESTIONS");
    });

    it("supports custom veterinarian colleague personas (e.g. Aaron Smith) while preserving DISCLAIMER_SUPPRESSION", () => {
      const vetResult = buildPersonaSystemInstruction({
        caseItem,
        stage: { ...stage, title: "Referral Discussion", settings: { stage_type: "custom" } },
        personaRoleKey: "veterinarian-aaron-smith",
        persona: {
          displayName: "Aaron Smith",
          sex: "male",
          behaviorPrompt: "You are Aaron Smith, an equine referring veterinarian.",
        },
      });

      expect(vetResult.displayName).toBe("Aaron Smith");
      expect(vetResult.systemInstruction).toContain("You are Aaron Smith, a veterinarian in a veterinary clinical simulation.");
      expect(vetResult.systemInstruction).toContain("VETERINARIAN / TUTOR PERSONA RULES:");
      expect(vetResult.systemInstruction).toContain("You are Aaron Smith, an equine referring veterinarian.");
      expect(vetResult.systemInstruction).toContain("DISCLAIMER SUPPRESSION");
    });

    it("applies two-layer owner behaviour profiles (personality × case mental state) while preserving DISCLAIMER_SUPPRESSION and clinical boundaries", () => {
      const farmPersonality = {
        animalDomain: "farm" as const,
        relationshipOrientation: "commercial-pragmatic" as const,
        communicationStyle: "analytical-data" as const,
        traitTendencies: ["control-detail" as const],
        healthLiteracy: "experienced-keeper" as const,
        backgroundNote: "Dairy producer balancing herd welfare and farm margins.",
      };

      const calmChronic = buildPersonaSystemInstruction({
        caseItem,
        stage: { ...stage, settings: { stage_type: "history" } },
        personaRoleKey: "owner",
        persona: {
          displayName: "Tom Davies",
          sex: "male",
          ownerBehaviorProfile: {
            personality: farmPersonality,
            mentalState: {
              mentalState: "calm-receptive",
              intensity: "subtle",
            },
          },
        },
      });

      expect(calmChronic.systemInstruction).toContain("OWNER BEHAVIOUR PROFILE");
      expect(calmChronic.systemInstruction).toContain("LAYER 1 — ENDURING PERSONALITY");
      expect(calmChronic.systemInstruction).toContain("LAYER 2 — SITUATIONAL MENTAL STATE");
      expect(calmChronic.systemInstruction).toContain("calm, grounded, and receptive");
      expect(calmChronic.systemInstruction).not.toContain("sleep-deprived");
      expect(calmChronic.systemInstruction).toContain("DISCLAIMER SUPPRESSION");
      expect(calmChronic.systemInstruction).toContain("GROUNDED LAY OBSERVATIONS");
      expect(calmChronic.systemInstruction).toContain("TREATMENT DECISIONS BELONG TO THE VET");

      const acuteEmergency = buildPersonaSystemInstruction({
        caseItem,
        stage: { ...stage, settings: { stage_type: "history" } },
        personaRoleKey: "owner",
        persona: {
          displayName: "Tom Davies",
          sex: "male",
          ownerBehaviorProfile: {
            personality: farmPersonality,
            mentalState: {
              mentalState: "panicking-acute",
              intensity: "heightened",
              unspokenWorry: "Afraid of losing half the milking herd.",
            },
          },
        },
      });

      expect(acuteEmergency.systemInstruction).toContain("acutely distressed and panicking");
      expect(acuteEmergency.systemInstruction).toContain("Afraid of losing half the milking herd.");
      expect(acuteEmergency.systemInstruction).toContain("Dairy producer balancing herd welfare");
      expect(acuteEmergency.systemInstruction).toContain("DISCLAIMER SUPPRESSION");
    });

    it("preserves legacy default owner prompt unchanged when no ownerBehaviourProfile is configured", () => {
      const legacyOwner = buildPersonaSystemInstruction({
        caseItem,
        stage: { ...stage, settings: { stage_type: "history" } },
        personaRoleKey: "owner",
      });

      expect(legacyOwner.systemInstruction).toContain("deeply worried, anxious animal owner");
      expect(legacyOwner.systemInstruction).not.toContain("OWNER BEHAVIOUR PROFILE");
      expect(legacyOwner.systemInstruction).toContain("DISCLAIMER SUPPRESSION");
    });
  });
});
