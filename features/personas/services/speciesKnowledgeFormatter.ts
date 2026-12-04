import type { NurseSpecialization } from "@/features/personas/models/nurseSpecialization";
import { formatBundledTestsForPrompt, type BundledTestsMap } from "@/features/personas/utils/bundledTests";

/**
 * Formats species-specific clinical knowledge from a nurse specialization
 * into a prompt section suitable for injection into AI system instructions.
 */
export function formatSpeciesKnowledgePrompt(specialization: Partial<NurseSpecialization>): string {
  const sections: string[] = [];

  if (specialization.vitalReferenceRanges && Object.keys(specialization.vitalReferenceRanges).length > 0) {
    const lines = Object.entries(specialization.vitalReferenceRanges)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join("\n");
    sections.push(`SPECIES NORMAL VITALS (${specialization.speciesKey ?? "unknown species"}):\n${lines}`);
  }

  if (specialization.labReferenceRanges && Object.keys(specialization.labReferenceRanges).length > 0) {
    const lines = Object.entries(specialization.labReferenceRanges)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join("\n");
    sections.push(`LAB REFERENCE RANGES (${specialization.speciesKey ?? "unknown species"}):\n${lines}`);
  }

  const bundled = (specialization.metadata?.bundled_tests ?? (specialization as any).bundled_tests ?? specialization.bundledTests) as BundledTestsMap | undefined;
  if (bundled && Object.keys(bundled).length > 0) {
    sections.push(formatBundledTestsForPrompt(bundled, specialization.speciesKey));
  }

  if (specialization.commonPathologies && specialization.commonPathologies.length > 0) {
    const lines = specialization.commonPathologies.map((p) => `- ${p}`).join("\n");
    sections.push(`COMMON PATHOLOGIES (${specialization.speciesKey ?? "unknown species"}):\n${lines}`);
  }

  if (specialization.skills && specialization.skills.length > 0) {
    const names = specialization.skills.map((s) => s.name).join(", ");
    sections.push(`SPECIALIZED SKILLS: ${names}`);
  }

  // Clinical simulation rules: author specifies abnormal findings; unspecified panel analytes are simulated within nurse reference ranges
  sections.push(
    `DIAGNOSTIC & CLINICAL SIMULATION INSTRUCTIONS FOR NURSE:\n` +
    `1. Ground-Truth Pathological Findings: The patient's authored diagnostic_findings and physical_exam_findings contain the true abnormal/pathological findings for this case. Always report these authored abnormal findings faithfully.\n` +
    `2. Auto-Simulation of Unspecified Normal Values: Authors often specify only the abnormal/key findings for a case. When a student explicitly requests a physical examination parameter (e.g. heart rate, temperature, sinus percussion, mucous membranes, digital pulses, gut sounds) or a laboratory parameter/panel (e.g. CBC/haematology, biochemistry, electrolytes, blood gas, urinalysis, fibrinogen, SAA) and certain parameters were NOT explicitly specified in the case, treat those unspecified parameters as CLINICALLY NORMAL for this patient and report realistic values safely WITHIN the species LAB REFERENCE RANGES (and SPECIES NORMAL VITALS for physical exam findings) above (never invent abnormal pathology or unperformed imaging/endoscopy/PCR reports).\n` +
    `3. Reference Ranges: When reporting laboratory or vital results to the student, state the measured value along with your reference range so the student can evaluate whether it is normal or abnormal (e.g. "Albumin: 32 g/L (ref 28-38 g/L)").`
  );

  if (sections.length === 0) return "";

  return sections.join("\n\n");
}

/**
 * Extracts nurse specialization data from persona metadata.
 * The metadata may contain { nurseSpecialization: { ... } } stored
 * by applySpecializedNurse().
 */
export function extractSpecializationFromMetadata(metadata: Record<string, unknown> | null | undefined): Partial<NurseSpecialization> | null {
  if (!metadata || typeof metadata !== "object") return null;

  const spec = metadata["nurseSpecialization"];
  if (!spec || typeof spec !== "object") return null;

  return spec as Partial<NurseSpecialization>;
}
