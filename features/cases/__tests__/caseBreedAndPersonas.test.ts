import { describe, it, expect } from "vitest";
import { caseFieldMeta, orderedCaseFieldKeys, createEmptyCaseFormState } from "@/features/cases/fieldMeta";
import { formatSpeciesKnowledgePrompt } from "@/features/personas/services/speciesKnowledgeFormatter";
import { validatePersonaVoices } from "@/features/personas/utils/personaVoiceValidation";
import { resolveSelectedPersonaRoles } from "@/features/personas/services/casePersonaPersistence";

describe("Case Field Meta - Signalment & Breed", () => {
  it("includes patient_breed in caseFieldMeta with appropriate clinical label and help", () => {
    expect(caseFieldMeta.patient_breed).toBeDefined();
    expect(caseFieldMeta.patient_breed.label).toBe("Patient Breed");
    expect(caseFieldMeta.patient_breed.placeholder).toContain("Thoroughbred");
    expect(caseFieldMeta.patient_breed.help).toContain("signalment");
  });

  it("places patient_breed directly alongside patient_name in orderedCaseFieldKeys", () => {
    const nameIndex = orderedCaseFieldKeys.indexOf("patient_name");
    const breedIndex = orderedCaseFieldKeys.indexOf("patient_breed");
    expect(nameIndex).toBeGreaterThan(-1);
    expect(breedIndex).toBe(nameIndex + 1);
  });

  it("initializes patient_breed as an empty string in empty form state", () => {
    const empty = createEmptyCaseFormState();
    expect(empty.patient_breed).toBe("");
  });
});

describe("Species Knowledge & Diagnostic Simulation Rules", () => {
  it("injects clinical simulation instructions stating authored findings are ground-truth and unspecified are normal", () => {
    const prompt = formatSpeciesKnowledgePrompt({
      speciesKey: "equine",
      labReferenceRanges: {
        "Albumin": "28 - 38 g/L",
        "WBC": "5.5 - 12.5 x10^9/L",
      },
    });

    expect(prompt).toContain("LAB REFERENCE RANGES (equine):");
    expect(prompt).toContain("Albumin: 28 - 38 g/L");
    expect(prompt).toContain("DIAGNOSTIC & CLINICAL SIMULATION INSTRUCTIONS FOR NURSE");
    expect(prompt).toContain("Auto-Simulation of Unspecified Normal Values");
    expect(prompt).toContain("CLINICALLY NORMAL");
    expect(prompt).toContain("WITHIN the species LAB REFERENCE RANGES");
  });
});

describe("Case Personas Voice Conflict Rules", () => {
  it("rejects case creation/update when owner and nurse share the same voice", () => {
    const validation = validatePersonaVoices([
      { role: "Animal Owner", displayName: "Sarah", voiceId: "nova" },
      { role: "Veterinary Nurse", displayName: "Emily", voiceId: "nova" },
    ]);

    expect(validation.valid).toBe(false);
    expect(validation.conflicts).toHaveLength(1);
    expect(validation.conflicts[0].voiceId).toBe("nova");
    expect(validation.error).toContain('cannot share the same voice ("Nova (American Female)")');
    expect(validation.error).toContain("Please select a different voice");
  });

  it("permits case creation when owner and nurse have distinct voices", () => {
    const validation = validatePersonaVoices([
      { role: "Animal Owner", displayName: "Sarah", voiceId: "shimmer" },
      { role: "Veterinary Nurse", displayName: "Emily", voiceId: "nova" },
    ]);

    expect(validation.valid).toBe(true);
    expect(validation.conflicts).toHaveLength(0);
    expect(validation.error).toBeUndefined();
  });

  it("supports flexible persona selection including veterinarian-only cases without owner or nurse", () => {
    const vetOnly = resolveSelectedPersonaRoles({}, ["veterinarian"]);
    expect(vetOnly.has("veterinarian")).toBe(true);
    expect(vetOnly.has("owner")).toBe(false);
    expect(vetOnly.has("veterinary-nurse")).toBe(false);

    const fromSettings = resolveSelectedPersonaRoles({
      settings: { selected_persona_roles: ["owner", "veterinarian"] },
    });
    expect(fromSettings.has("owner")).toBe(true);
    expect(fromSettings.has("veterinarian")).toBe(true);
    expect(fromSettings.has("veterinary-nurse")).toBe(false);

    // Backward-compatible default when omitted
    const defaultRoles = resolveSelectedPersonaRoles({});
    expect(defaultRoles.has("owner")).toBe(true);
    expect(defaultRoles.has("veterinary-nurse")).toBe(true);

    // Voice validation passes for a single-persona vet case and catches vet+owner voice clashes
    expect(
      validatePersonaVoices([
        { role: "Veterinarian / Tutor", displayName: "Aaron Smith", voiceId: "george" },
      ]).valid
    ).toBe(true);

    expect(
      validatePersonaVoices([
        { role: "Animal Owner", displayName: "John", voiceId: "george" },
        { role: "Veterinarian / Tutor", displayName: "Aaron Smith", voiceId: "george" },
      ]).valid
    ).toBe(false);
  });
});
