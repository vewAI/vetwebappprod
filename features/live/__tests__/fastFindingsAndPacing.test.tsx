import { describe, expect, it } from "vitest";
import { shouldRunSemanticFindingsFallback } from "@/app/api/live/findings/route";
import { parseRequestedKeys } from "@/features/chat/services/physFinder";
import { resolveUnrecordedWithNormalSimulation } from "@/features/live/services/normalRangeSimulator";
import { DEFAULT_EQUINE_NURSE } from "@/features/personas/data/defaultNurseSpecializations";
import { buildPersonaSystemInstruction } from "@/features/live/services/systemInstructionBuilder";
import { buildConversationContext, buildTutorStageBriefingTrigger } from "@/features/live/utils/conversationContext";
import { DISCLAIMER_SUPPRESSION } from "@/features/chat/prompts/systemGuideline";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";

describe("fast-path findings, expanded equine normal-range baseline, and tutor pacing prompts", () => {
  it("skips slow semantic LLM fallback for standard deterministic hits and absent details, firing only on unrecognized ASR or details stem matches", () => {
    // Ordinary recognized query: immediate deterministic response (no LLM wait)
    expect(
      shouldRunSemanticFindingsFallback({
        queryText: "Can I get heart rate, respiratory rate, and temperature please?",
        detItemCount: 3,
        requestedPhysCount: 3,
        requestedDiagCount: 0,
        isBloodwork: false,
        unmatchedLabels: [],
        detailsText: "HR 36 bpm, RR 16 bpm, Temp 37.8 C",
      }),
    ).toBe(false);

    // Unauthored normal-range parameter absent from detailsText: skip LLM
    expect(
      shouldRunSemanticFindingsFallback({
        queryText: "Check jugular refill and body condition score",
        detItemCount: 0,
        requestedPhysCount: 2,
        requestedDiagCount: 0,
        isBloodwork: false,
        unmatchedLabels: ["Jugular refill", "Body condition score"],
        detailsText: "Horse with chronic cough. Mild wheezes on rebreathing.",
      }),
    ).toBe(false);

    // Unmatched parameter whose stem actually appears inside detailsText: invoke fast fallback
    expect(
      shouldRunSemanticFindingsFallback({
        queryText: "Please check guttural pouch findings",
        detItemCount: 0,
        requestedPhysCount: 1,
        requestedDiagCount: 0,
        isBloodwork: false,
        unmatchedLabels: ["Guttural pouch"],
        detailsText: "Guttural pouch palpation unremarkable, no distension.",
      }),
    ).toBe(true);

    // Garbled ASR with zero deterministic intent on meaningful words: invoke fast fallback
    expect(
      shouldRunSemanticFindingsFallback({
        queryText: "ensayos percusion please",
        detItemCount: 0,
        requestedPhysCount: 0,
        requestedDiagCount: 0,
        isBloodwork: false,
        unmatchedLabels: [],
        detailsText: "Sinus percussion resonant bilaterally.",
      }),
    ).toBe(true);

    // Pure greeting: skip LLM
    expect(
      shouldRunSemanticFindingsFallback({
        queryText: "Hello thanks",
        detItemCount: 0,
        requestedPhysCount: 0,
        requestedDiagCount: 0,
        isBloodwork: false,
        unmatchedLabels: [],
        detailsText: "HR 36 bpm",
      }),
    ).toBe(false);
  });

  it("recognizes new physical exam keys and simulates normal-range equine values (including signed Base Excess) while keeping unauthored imaging not recorded", () => {
    const parsed = parseRequestedKeys(
      "cardiac auscultation, thoracic percussion, respiratory effort, body condition score, jugular refill, gait, laryngeal palpation, and pulse oximetry",
    );
    expect(parsed.canonical).toEqual(
      expect.arrayContaining([
        "cardiac_auscultation",
        "thoracic_percussion",
        "respiratory_effort",
        "body_condition",
        "jugular_refill",
        "gait",
        "larynx",
        "spo2",
      ]),
    );

    const equineNurseProfile = {
      speciesKey: DEFAULT_EQUINE_NURSE.species_key,
      vitalReferenceRanges: DEFAULT_EQUINE_NURSE.vital_reference_ranges,
      labReferenceRanges: DEFAULT_EQUINE_NURSE.lab_reference_ranges,
    };

    const physSim = resolveUnrecordedWithNormalSimulation({
      caseId: "case-equine-cough-1",
      speciesKey: "equine",
      nurse: equineNurseProfile,
      userText: "cardiac auscultation, jugular refill, body condition score",
      existingItems: [],
      unrecordedLabels: ["Submandibular gland palpation"],
      requestedPhysKeys: ["cardiac_auscultation", "jugular_refill", "body_condition"],
      requestedDiagKeys: [],
      isGeneralBloodwork: false,
      physAllowed: true,
      diagAllowed: false,
    });
    expect(physSim.simulatedItems.length).toBe(4);
    expect(physSim.simulatedItems.some((item) => /within normal limits/i.test(item.value))).toBe(true);
    expect(physSim.remainingNotRecorded).toEqual([]);

    const labSim = resolveUnrecordedWithNormalSimulation({
      caseId: "case-equine-cough-1",
      speciesKey: "equine",
      nurse: equineNurseProfile,
      userText: "albumin, globulin, eosinophils, base excess, thoracic ultrasound, endoscopy, radiographs",
      existingItems: [],
      unrecordedLabels: [
        "Albumin",
        "Globulin",
        "Eosinophils",
        "Base Excess",
        "Thoracic ultrasound",
        "Endoscopy",
        "Radiographs",
        "Nonexistent bespoke assay",
      ],
      requestedPhysKeys: [],
      requestedDiagKeys: [],
      isGeneralBloodwork: false,
      physAllowed: true,
      diagAllowed: true,
    });
    const labels = labSim.simulatedItems.map((item) => item.label);
    expect(labels).toEqual(
      expect.arrayContaining([
        "Albumin",
        "Globulin",
        "Eosinophils",
        "Base Excess",
        "Ultrasound",
        "Endoscopy",
        "Radiography",
      ]),
    );
    expect(labSim.simulatedItems.find((i) => i.label === "Ultrasound")?.value).toBe(
      "WNL / no abnormality present",
    );
    expect(labSim.simulatedItems.find((i) => i.label === "Endoscopy")?.value).toBe(
      "WNL / no abnormality present",
    );
    expect(labSim.simulatedItems.find((i) => i.label === "Radiography")?.value).toBe(
      "WNL / no abnormality present",
    );
    expect(labSim.remainingNotRecorded).toEqual(["Nonexistent bespoke assay"]);

    const baseExcess = labSim.simulatedItems.find((item) => item.label === "Base Excess");
    expect(baseExcess?.value).toMatch(/^-?\d+(?:\.\d+)?/);
  });

  it("instructs Nurse to confirm routine unauthored values as within normal limits and instructs Tutor on early/timed Next Stage pacing without altering DISCLAIMER_SUPPRESSION", () => {
    const caseItem = {
      id: "case-1",
      title: "Chronic Coughing Horse",
      species: "Equine",
      condition: "Cough",
      description: "Adult horse with chronic cough",
      difficulty: "Medium",
      selectedPersonaRoles: ["veterinarian", "veterinary-nurse"],
      details: "HR 36 bpm, RR 16 bpm",
    } as unknown as Case;

    const stages: Stage[] = [
      {
        id: "s1",
        title: "History and examination",
        description: "Review history and perform physical exam",
        role: "Veterinarian",
        settings: {
          stage_type: "physical",
          allow_physical: true,
          allow_diagnostics: false,
          suggested_duration_minutes: 6,
          timer_mode: "suggested",
        },
      } as unknown as Stage,
      {
        id: "s2",
        title: "Initial investigations and haematology",
        description: "Select baseline bloods",
        role: "Veterinarian",
        settings: {
          stage_type: "laboratory",
          allow_physical: true,
          allow_diagnostics: true,
          suggested_duration_minutes: 7,
          timer_mode: "suggested",
        },
      } as unknown as Stage,
    ];

    const nursePrompt = buildPersonaSystemInstruction({
      caseItem,
      stage: stages[0],
      stages,
      currentStageIndex: 0,
      personaRoleKey: "veterinary-nurse",
      persona: { displayName: "Sarah Mitchell" },
    }).systemInstruction;

    expect(nursePrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(nursePrompt).toContain("within the normal range");
    expect(nursePrompt).toContain("STAGE BOUNDARY - NO LABS YET");
    expect(nursePrompt).not.toContain("say 'No recorded value for that, Doctor.'");

    const vetPrompt = buildPersonaSystemInstruction({
      caseItem,
      stage: stages[0],
      stages,
      currentStageIndex: 0,
      personaRoleKey: "veterinarian",
      hasClinicalDataTeam: true,
      persona: { displayName: "Dr. Aaron" },
    }).systemInstruction;

    expect(vetPrompt).toContain(DISCLAIMER_SUPPRESSION);
    expect(vetPrompt).toContain("STAGE PACING & NEXT-STAGE RECOMMENDATIONS");
    expect(vetPrompt).toContain("STAGE-OPENING BRIEFING");
    expect(vetPrompt).toContain("Initial investigations and haematology");
    expect(vetPrompt).toContain("6 min");

    const stage1Trigger = buildTutorStageBriefingTrigger({
      stageTitle: "History and examination",
      stageDescription: "Review history and perform physical exam",
      suggestedMinutes: 6,
      isFirstStage: true,
      hasNurse: true,
      difficulty: "Medium",
    });
    expect(stage1Trigger.startsWith("[SYS_TRIGGER]")).toBe(true);
    expect(stage1Trigger).toContain("History and examination");
    expect(stage1Trigger).toContain("6 min");
    expect(stage1Trigger).toContain("click the Nurse");

    const stage2Trigger = buildTutorStageBriefingTrigger({
      stageTitle: "Initial investigations and haematology",
      suggestedMinutes: 7,
      isFirstStage: false,
      hasNurse: true,
      difficulty: "Medium",
    });
    expect(stage2Trigger).toContain("Do NOT re-introduce yourself");
    expect(stage2Trigger).toContain("7 min");

    const hardTrigger = buildTutorStageBriefingTrigger({
      stageTitle: "Tracheal wash",
      suggestedMinutes: 5,
      isFirstStage: false,
      hasNurse: true,
      difficulty: "Hard",
    });
    expect(hardTrigger).toContain("Do not provide clinical hints");
  });

  it("includes [PACING STATUS] in replayed context for veterinarian tutor only", () => {
    const pacing = "[PACING STATUS — Current stage \"History\": 01:00 remaining]";
    const vetCtx = buildConversationContext([], {
      viewerRoleKey: "veterinarian",
      revealedFindings: [],
      pacingStatus: pacing,
    });
    const nurseCtx = buildConversationContext([], {
      viewerRoleKey: "veterinary-nurse",
      revealedFindings: [],
      pacingStatus: pacing,
    });
    const ownerCtx = buildConversationContext([], {
      viewerRoleKey: "owner",
      pacingStatus: pacing,
    });

    expect(vetCtx).toContain(pacing);
    expect(nurseCtx).not.toContain(pacing);
    expect(ownerCtx).not.toContain(pacing);
  });
});
