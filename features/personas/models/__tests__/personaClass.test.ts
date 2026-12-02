import { describe, expect, it } from "vitest";
import {
  PERSONA_ADMIN_TABS,
  PERSONA_CLASSES,
  PERSONA_CLASS_BY_ID,
  buildCustomPersonaRoleKey,
  extractPersonaClass,
  isLibraryPersonaRow,
  isPersonaClassId,
} from "../personaClass";
import {
  DEFAULT_EQUINE_NURSE,
  getDefaultNurseSpecialization,
} from "../../data/defaultNurseSpecializations";

describe("personaClass helpers & defaults", () => {
  it("exposes veterinarian as a first-class persona class distinct from veterinary-nurse", () => {
    expect(isPersonaClassId("veterinarian")).toBe(true);
    expect(isPersonaClassId("veterinary-nurse")).toBe(true);
    expect(isPersonaClassId("unknown-role")).toBe(false);
    expect(PERSONA_CLASS_BY_ID["veterinarian"].label).toBe("Veterinarian");
    expect(PERSONA_CLASSES.some((c) => c.id === "veterinarian")).toBe(true);
  });

  it("builds clean collision-resistant role keys for custom personas", () => {
    expect(buildCustomPersonaRoleKey("veterinarian", "Aaron Smith")).toBe(
      "veterinarian-aaron-smith"
    );
    expect(buildCustomPersonaRoleKey("veterinarian", "Dr. Aaron Smith!", "42")).toBe(
      "veterinarian-dr-aaron-smith-42"
    );
  });

  it("extracts persona class from metadata first and role_key prefix second", () => {
    expect(
      extractPersonaClass("veterinarian-aaron-smith", { personaClass: "veterinarian" })
    ).toBe("veterinarian");
    expect(extractPersonaClass("veterinarian-aaron-smith", null)).toBe("veterinarian");
    expect(extractPersonaClass("lab-technician-alex", null)).toBe("lab-technician");
    expect(extractPersonaClass("professor-jones", null)).toBe("professor");
  });

  it("excludes seeded bulk avatar pools from the admin persona library", () => {
    expect(
      isLibraryPersonaRow({
        role_key: "owner-pool-12",
        generated_by: "seed-script",
        metadata: {},
      })
    ).toBe(false);
    expect(
      isLibraryPersonaRow({
        role_key: "veterinary-nurse-1",
        generated_by: "seed-script",
        metadata: {},
      })
    ).toBe(false);
    expect(
      isLibraryPersonaRow({
        role_key: "veterinarian-aaron-smith",
        generated_by: "manual",
        metadata: { personaClass: "veterinarian", isCustomPersona: true },
      })
    ).toBe(true);
  });

  it("provides the canonical Equine Nurse (Sarah Mitchell) default with full clinical ranges", () => {
    const equine = getDefaultNurseSpecialization("equine");
    expect(equine).not.toBeNull();
    expect(equine?.display_name).toBe("Sarah Mitchell");
    expect(equine?.species_key).toBe("equine");
    expect(equine?.skills.length).toBeGreaterThanOrEqual(10);
    expect(Object.keys(equine?.lab_reference_ranges ?? {}).length).toBeGreaterThanOrEqual(35);
    expect(Object.keys(equine?.vital_reference_ranges ?? {}).length).toBeGreaterThanOrEqual(15);
    expect(equine?.vital_reference_ranges["Digital Pulses"]).toBeDefined();
    expect(equine?.common_pathologies.length).toBe(DEFAULT_EQUINE_NURSE.common_pathologies.length);
  });

  it("organizes all persona classes cleanly across the top admin tabs (Nurses, Vets / Tutors, Techs, Owners & Producers)", () => {
    expect(PERSONA_ADMIN_TABS.map((t) => t.id)).toEqual([
      "nurses",
      "vets-tutors",
      "techs",
      "owners",
    ]);
    const coveredClasses = new Set(PERSONA_ADMIN_TABS.flatMap((t) => t.classes));
    for (const cls of PERSONA_CLASSES) {
      expect(coveredClasses.has(cls.id)).toBe(true);
    }
  });
});
