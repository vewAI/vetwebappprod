import { getDefaultBundledTests } from "@/features/personas/utils/bundledTests";

export interface DefaultNurseSpecializationSeed {
  species_key: string;
  display_name: string;
  image_url: string;
  sex: "female" | "male" | "neutral";
  voice_id: string;
  behavior_prompt: string;
  skills: Array<{ name: string; category: string; description: string }>;
  lab_reference_ranges: Record<string, string>;
  vital_reference_ranges: Record<string, string>;
  common_pathologies: string[];
  metadata: Record<string, unknown>;
}

/**
 * Canonical default Equine Nurse specialization (Sarah Mitchell),
 * matching `scripts/seed-nurse-specializations.sql`.
 */
export const DEFAULT_EQUINE_NURSE: DefaultNurseSpecializationSeed = {
  species_key: "equine",
  display_name: "Sarah Mitchell",
  image_url:
    "https://fbqgvasmojoczpmeulqv.supabase.co/storage/v1/object/public/persona-images/shared/veterinary-nurse-1.png",
  sex: "female",
  voice_id: "nova",
  behavior_prompt:
    "You are Sarah Mitchell, an experienced equine veterinary nurse with 12 years of specialisation in horse medicine. You have extensive experience with performance horses, breeding operations, and referral hospital cases. You are calm, efficient, and deeply knowledgeable about equine physiology. You communicate findings precisely and professionally. You are comfortable handling thoroughbreds, Warmbloods, and ponies alike.",
  skills: [
    {
      name: "Equine physical examination",
      category: "vitals",
      description: "Complete systemic exam including GI auscultation, hoof testing, ophthalmic exam",
    },
    {
      name: "Equine emergency triage",
      category: "procedures",
      description: "Colic assessment, choke management, hemorrhage control, fracture stabilization",
    },
    {
      name: "Equine anesthesia monitoring",
      category: "procedures",
      description: "Standing sedation, general anesthesia monitoring, recovery assessment",
    },
    {
      name: "Equine lameness evaluation",
      category: "procedures",
      description: "Flexion tests, nerve blocks, lunging assessment",
    },
    {
      name: "Equine reproductive assessment",
      category: "procedures",
      description: "Pregnancy diagnosis, foaling assistance, dystocia management",
    },
    {
      name: "Equine dentistry assistance",
      category: "procedures",
      description: "Dental charting, rasping assistance, periodontal assessment",
    },
    {
      name: "Equine laboratory sample handling",
      category: "lab",
      description: "Blood collection (jugular), peritoneal fluid, synovial fluid, BAL",
    },
    {
      name: "Equine wound management",
      category: "procedures",
      description: "Laceration repair, bandaging techniques, cast application",
    },
    {
      name: "Equine neonatal care",
      category: "procedures",
      description: "Neonatal resuscitation, IgG testing, sepsis monitoring",
    },
    {
      name: "Equine nutrition counseling",
      category: "other",
      description: "Body condition scoring, ration formulation, metabolic syndrome management",
    },
  ],
  lab_reference_ranges: {
    PCV: "32–53%",
    "Total Protein": "57–79 g/L",
    Albumin: "26–38 g/L",
    Globulin: "24–44 g/L",
    "A:G Ratio": "0.6–1.4",
    WBC: "5.4–14.3 × 10⁹/L",
    Neutrophils: "2.3–7.5 × 10⁹/L",
    Lymphocytes: "1.5–5.3 × 10⁹/L",
    Monocytes: "0–0.6 × 10⁹/L",
    Eosinophils: "0–0.8 × 10⁹/L",
    Basophils: "0–0.3 × 10⁹/L",
    Platelets: "100–350 × 10⁹/L",
    Fibrinogen: "1–4 g/L",
    RBC: "6.8–12.9 × 10¹²/L",
    Hemoglobin: "110–190 g/L",
    MCV: "37–58 fL",
    MCH: "12.3–19.7 pg",
    MCHC: "31–37 g/dL",
    Sodium: "132–146 mmol/L",
    Potassium: "2.4–5.7 mmol/L",
    Chloride: "94–106 mmol/L",
    Bicarbonate: "22–31 mmol/L",
    "Anion Gap": "6–15 mmol/L",
    Calcium: "2.8–3.5 mmol/L (total), 1.5–2.1 mmol/L (ionized)",
    Phosphorus: "0.9–1.8 mmol/L",
    Magnesium: "0.6–1.0 mmol/L",
    Glucose: "4.2–7.8 mmol/L (75–140 mg/dL)",
    BUN: "2.5–8.9 mmol/L (7–25 mg/dL)",
    Creatinine: "71–159 μmol/L (0.8–1.8 mg/dL)",
    "Total Bilirubin": "3.4–51.3 μmol/L (0.2–3.0 mg/dL)",
    "Direct Bilirubin": "0–6.8 μmol/L",
    "Bile Acids": "< 15 μmol/L",
    AST: "160–530 U/L",
    ALT: "3–23 U/L",
    CK: "80–470 U/L",
    LDH: "162–412 U/L",
    GGT: "5–24 U/L",
    GLDH: "0–12 U/L",
    SDH: "1–12 U/L",
    ALP: "70–220 U/L",
    SDMA: "< 18 μg/dL",
    "Serum Amyloid A": "< 10 mg/L",
    "Troponin I": "< 0.03 ng/mL",
    Cholesterol: "1.3–3.7 mmol/L",
    Triglycerides: "0.1–0.6 mmol/L",
    NEFA: "0.04–0.4 mmol/L",
    BHB: "< 0.1 mmol/L",
    "pH (venous)": "7.32–7.44",
    "pCO2 (venous)": "38–46 mmHg",
    "pO2 (venous)": "35–45 mmHg",
    "Base Excess": "-4 to +4 mmol/L",
    Lactate: "< 2 mmol/L",
    PT: "9.5–12.5 s",
    aPTT: "35–55 s",
    USG: "1.020–1.050",
    "Urine pH": "7.0–9.0",
    "TP (peritoneal)": "< 20 g/L",
    "WBC (peritoneal)": "< 5 × 10⁹/L",
  },
  vital_reference_ranges: {
    "Heart Rate": "28–44 bpm (adult), 60–80 bpm (foal)",
    "Respiratory Rate": "10–16 breaths/min (adult), 20–40 breaths/min (foal)",
    Temperature: "37.2–38.2°C (99.0–100.8°F)",
    "Capillary Refill Time": "< 2 seconds",
    "Mucous Membranes": "Pink, moist",
    "Jugular Refill": "< 1 second",
    "Gut Sounds": "Present in all 4 quadrants, borborygmi every 10–20 seconds",
    "Pulse Quality": "Strong, regular, synchronous with heartbeat",
    "Digital Pulses": "Normal (faint, equal in all 4 feet, no bounding pulsation)",
    "Hydration Status": "Skin tent < 2 seconds, PCV/TP within normal limits",
    "Body Condition Score": "1–9 scale, ideal 5–6",
    "Rectal Temperature Variation": "Higher in foals, lower in aged horses, diurnal variation up to 0.5°C",
    "Fecal Output": "6–12 piles per day, formed but not dry",
    "Urine Output": "3–18 L/day (adult 500 kg)",
    "Mean Arterial Pressure": "80–120 mmHg",
    SPO2: "> 95%",
  },
  common_pathologies: [
    "Colic (all types: impaction, spasmodic, strangulating, gas)",
    "Laminitis / Founder",
    "Strangles (Streptococcus equi)",
    "Recurrent Airway Obstruction (RAO / Heaves)",
    "Equine Metabolic Syndrome (EMS)",
    "PPID (Pituitary Pars Intermedia Dysfunction / Cushing's)",
    "Equine Influenza",
    "Equine Herpesvirus (EHV-1, EHV-4)",
    "Tetanus",
    "West Nile Virus",
    "Equine Infectious Anemia (EIA)",
    "Thrush and hoof abscesses",
    "Corneal ulcers and uveitis (ERU)",
    "Lyme disease",
    "Botulism",
    "Equine Degenerative Myeloencephalopathy (EDM)",
    "Gastric Ulcer Syndrome (EGUS)",
    "Dorsal Displacement of the Soft Palate (DDSP)",
    "Exercise-Induced Pulmonary Hemorrhage (EIPH)",
    "Neonatal Maladjustment Syndrome (NMS / Dummy Foal)",
  ],
  metadata: {
    species_display: "Equine",
    years_experience: 12,
    specialties: ["emergency", "internal medicine", "lameness"],
    typical_workplace: "equine referral hospital",
    bundled_tests: getDefaultBundledTests(),
  },
};

const DEFAULT_NURSE_BY_SPECIES: Record<string, DefaultNurseSpecializationSeed> = {
  equine: DEFAULT_EQUINE_NURSE,
};

export function getDefaultNurseSpecialization(
  speciesKey: string
): DefaultNurseSpecializationSeed | null {
  const key = speciesKey.trim().toLowerCase();
  const base = DEFAULT_NURSE_BY_SPECIES[key];
  if (!base) return null;
  return {
    ...base,
    skills: base.skills.map((s) => ({ ...s })),
    lab_reference_ranges: { ...base.lab_reference_ranges },
    vital_reference_ranges: { ...base.vital_reference_ranges },
    common_pathologies: [...base.common_pathologies],
    metadata: {
      ...base.metadata,
      bundled_tests: getDefaultBundledTests(),
    },
  };
}
