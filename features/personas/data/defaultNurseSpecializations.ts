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
    // Blood / Serum — Haematology
    RBC: "6.40–10.40 × 10¹²/L",
    "Haematocrit (Hct)": "30–47% (0.30–0.47)",
    PCV: "28–44%",
    Haemoglobin: "107–165 g/L",
    MCV: "41.1–52.4 fL",
    MCH: "14.1–18.6 pg",
    MCHC: "286–328 g/L",
    RDW: "26.4–33.3%",
    WBC: "4.90–11.10 × 10⁹/L",
    Neutrophils: "2.50–6.90 × 10⁹/L",
    Lymphocytes: "1.50–5.10 × 10⁹/L",
    Monocytes: "0.20–0.60 × 10⁹/L",
    Eosinophils: "0.00–0.80 × 10⁹/L",
    Basophils: "0–0.3 × 10⁹/L",
    Platelets: "100–250 × 10⁹/L",

    // Blood / Serum — Core Biochemistry
    Glucose: "4.0–7.0 mmol/L",
    Creatinine: "70–195 µmol/L",
    Urea: "3.6–8.9 mmol/L",
    Calcium: "2.60–3.22 mmol/L",
    Sodium: "133–150 mmol/L",
    Potassium: "3.0–5.3 mmol/L",
    Chloride: "97–109 mmol/L",
    "Total Protein": "56–79 g/L",
    Albumin: "19–32 g/L",
    Globulin: "24–47 g/L",
    "A:G Ratio": "0.6–1.4",
    AST: "100–600 IU/L",
    ALP: "10–326 IU/L",
    ALT: "3–23 IU/L",
    GGT: "0–87 IU/L",
    LDH: "225–700 IU/L",
    "Total Bilirubin": "9–39 µmol/L",
    CK: "10–350 IU/L",
    Bicarbonate: "22–31 mmol/L",
    "Anion Gap": "6–15 mmol/L",
    "Base Excess": "-4 to +4 mmol/L",
    SDMA: "< 18 µg/dL",
    NEFA: "0.04–0.4 mmol/L",
    BHB: "< 0.1 mmol/L",

    // Blood / Serum — Additional & Specialised Assays
    "Total Plasma Protein (TPP)": "58–77 g/L",
    "Conjugated Bilirubin (Direct)": "0–10 µmol/L",
    "Unconjugated Bilirubin (Indirect)": "3–34 µmol/L",
    "Bile Acids": "< 12 µmol/L",
    Triglycerides: "< 0.77 mmol/L",
    SDH: "0–8 IU/L",
    GLDH: "0–12 IU/L",
    "Alcohol Dehydrogenase": "6.9–12 IU/L",
    "LDH Isoenzyme 1": "0.10–0.18 proportion of total",
    "LDH Isoenzyme 2": "0.22–0.30 proportion of total",
    "LDH Isoenzyme 3": "0.34–0.42 proportion of total",
    "LDH Isoenzyme 4": "0.13–0.23 proportion of total",
    "LDH Isoenzyme 5": "0.01–0.07 proportion of total",
    Ammonia: "< 90 µmol/L",
    "Serum Amyloid A": "< 20 mg/L",
    Fibrinogen: "1–5 g/L",
    Lactate: "< 2 mmol/L",
    "Cardiac Troponin I (cTnI)": "0.05–0.2 µg/L",
    "Cardiac CK (CK-MB)": "5.5–32.7%",
    "Ionised Calcium (iCa)": "1.45–1.75 mmol/L",
    Magnesium: "0.98–1.40 mmol/L",
    "Ionised Magnesium (iMg)": "0.98–1.40 mmol/L",
    Osmolarity: "279–296 mOsmol/kg",
    "Colloid Oncotic Pressure": "20–22 mmHg",
    "Copper (Serum)": "14–23 µmol/L",
    "Copper (Plasma)": "18–29 µmol/L",
    Selenium: "0.7–8.7 µmol/L",
    Zinc: "10–16 µmol/L",
    Cadmium: "93–441 nmol/L",
    Lead: "0.09–0.3 µmol/L",
    Phosphorus: "1.0–1.8 mmol/L",
    "Ferritin (Serum)": "56.7–86.7 pmol/L",
    "Iron (Serum)": "10–41 µmol/L",
    "Total Iron Binding Capacity (TIBC)": "25.2–73.2 µmol/L",
    "Vitamin E": "4600–23500 µmol/L",
    ACTH: "< 50 pmol/L (Aug–Oct); < 30 pmol/L (other months)",
    Insulin: "0–300 pmol/L",
    Cholesterol: "1.9–4.0 mmol/L",
    Cortisol: "80–220 nmol/L",
    "Gastrin (Pre-prandial)": "18–72 pmol/L",
    Aldosterone: "0–27 pmol/L",
    "Arginine Vasopressin": "0.7–2.3 pmol/L",
    "Atrial Natriuretic Peptide": "2–8 pmol/L",
    "Free Thyroxine (fT4)": "5–27 pmol/L",
    "Total Thyroxine (tT4)": "5–45 pmol/L",
    "Free Tri-iodothyronine (fT3)": "1.5–5.0 pmol/L",
    "Total Tri-iodothyronine (tT3)": "1.0–3.0 nmol/L",
    "Thyroid Stimulating Hormone (TSH)": "1.6–53.5 mIU/L",

    // Reproduction (Female)
    "Reproduction (Female) - Progesterone (anestrus/oestrus)": "0.5–2 nmol/L",
    "Reproduction (Female) - Progesterone (luteal)": "10–55 nmol/L",
    "Reproduction (Female) - Testosterone": "0–0.5 nmol/L",
    "Reproduction (Female) - FSH (estrus)": "5–18 ng/mL",
    "Reproduction (Female) - FSH (diestrus)": "7–40 ng/mL",
    "Reproduction (Female) - LH (estrus)": "7.5–20 pg/mL",
    "Reproduction (Female) - LH (diestrus)": "0–3.9 ng/mL",
    "Reproduction (Female) - Estradiol (estrus)": "2.5–8.5 pg/mL",
    "Reproduction (Female) - Estradiol (diestrus)": "1.36 pg/mL",
    "Reproduction (Female) - Estrone sulphate (non-pregnant)": "0–0.30 ng/mL",
    "Reproduction (Female) - Estrone sulphate (pregnant)": "> 100 ng/mL",
    "Reproduction (Female) - Inhibin": "0.1–0.7 ng/mL",

    // Reproduction (Male)
    "Reproduction (Male) - Testosterone (pre-HCG/stallion)": "0.5–3.4 nmol/L",
    "Reproduction (Male) - Testosterone (30 min post-HCG)": "3.5–6.5 nmol/L",
    "Reproduction (Male) - Testosterone (1–2 h post-HCG)": "5–8 nmol/L",
    "Reproduction (Male) - Testosterone (castrate)": "0–0.8 nmol/L",
    "Reproduction (Male) - Estrone sulphate (normal male)": "5–280 nmol/mL",
    "Reproduction (Male) - Estrone sulphate (cryptorchid)": "0.1–12 nmol/mL",
    "Reproduction (Male) - Estrone sulphate (castrate)": "0–0.03 nmol/mL",
    "Reproduction (Male) - FSH (sexually active stallion)": "5–7.7 nmol/mL",
    "Reproduction (Male) - LH (sexually active stallion)": "4–7 nmol/mL",
    "Reproduction (Male) - Inhibin": "0.3–2.3 ng/mL",

    // Arterial Blood Gas (ABG)
    "ABG - pH": "7.36–7.45",
    "ABG - PaO2": "89–115 mmHg",
    "ABG - PaCO2": "37–49 mmHg",
    "ABG - Base Excess (BE)": "-3.2 to 1 mmol/L",
    "ABG - Bicarbonate": "23–30 mmol/L",

    // Venous Blood Gas (VBG)
    "VBG - pH": "7.33–7.41",
    "VBG - PvO2": "28.7–48.6 mmHg",
    "VBG - PvCO2": "46–64 mmHg",
    "VBG - Base Excess (BE)": "-2 to 3 mmol/L",
    "VBG - Bicarbonate": "31.6–37.7 mmol/L",

    // Coagulation
    "Coagulation - aPTT": "30–50 seconds",
    "Coagulation - PT": "10.1–15 seconds",
    "Coagulation - ACT": "150–200 seconds",
    "Coagulation - Factor VII": "198–254%",
    "Coagulation - Factor VIII": "163–265%",
    "Coagulation - Factor IX": "92–206%",
    "Coagulation - Factor X": "70–106%",

    // Serum Electrophoresis
    "Serum Electrophoresis - Alpha 1 globulin": "0.35–2.1 g/L",
    "Serum Electrophoresis - Alpha 2 globulin": "3.1–8.6 g/L",
    "Serum Electrophoresis - Beta 1 globulin": "3.7–8.7 g/L",
    "Serum Electrophoresis - Beta 2 globulin": "1.5–9.2 g/L",
    "Serum Electrophoresis - Gamma globulin": "4.3–14.2 g/L",

    // Peritoneal Fluid
    "Peritoneal Fluid - Protein": "0–25 g/L",
    "Peritoneal Fluid - Total nucleated cell count (TNCC)": "0–5 × 10⁹/L",
    "Peritoneal Fluid - Neutrophil %": "20–70%",
    "Peritoneal Fluid - Mononuclear cells %": "5–60%",
    "Peritoneal Fluid - Lymphocytes %": "5–60%",
    "Peritoneal Fluid - Eosinophils %": "0–30%",
    "Peritoneal Fluid - Basophils %": "0–2%",
    "Peritoneal Fluid - Total RBC count": "0–0.001 × 10¹²/L",
    "Peritoneal Fluid - Fibrinogen": "0–0.1 g/L",

    // Tracheal Wash Cytology
    "Tracheal Wash - Total nucleated cell count": "0.1–0.4 × 10⁹/L",
    "Tracheal Wash - Neutrophil %": "0–20%",
    "Tracheal Wash - Lymphocyte %": "10–40%",
    "Tracheal Wash - Macrophage %": "10–60%",
    "Tracheal Wash - Mast cell %": "0–2%",
    "Tracheal Wash - Eosinophil %": "0–4%",
    "Tracheal Wash - Epithelial cell %": "0–20%",

    // Bronchoalveolar Lavage Fluid (BALF) Cytology
    "BALF - Total nucleated cell count": "0.2–0.8 × 10⁹/L",
    "BALF - Neutrophil %": "0–10%",
    "BALF - Lymphocyte %": "20–40%",
    "BALF - Macrophage %": "30–60%",
    "BALF - Mast cell %": "0–1%",
    "BALF - Eosinophil %": "0–2%",
    "BALF - Epithelial cell %": "0–2%",

    // Cerebrospinal Fluid (CSF)
    "CSF - Total protein": "1–12 g/L",
    "CSF - Albumin quotient": "0.8–2.2%",
    "CSF - Total nucleated cell count": "0–0.05 × 10⁹/L",
    "CSF - Neutrophil count": "0–0.0005 × 10⁹/L",
    "CSF - Monocyte count": "0–0.01 × 10⁹/L",
    "CSF - Lymphocyte count": "0–0.04 × 10⁹/L",
    "CSF - Total RBC count": "0–55 × 10⁶/L",
    "CSF - Glucose": "1.5–4 mmol/L",
    "CSF - Lactate": "0.1–0.3 mmol/L",
    "CSF - Creatine kinase": "0–10 IU/L",
    "CSF - AST": "10–60 IU/L",
    "CSF - LDH": "0–10 IU/L",
    "CSF - Sodium": "140–150 mmol/L",
    "CSF - Potassium": "2.3–3.5 mmol/L",
    "CSF - Chloride": "90–120 mmol/L",
    "CSF - Calcium": "0.6–1.5 mmol/L",
    "CSF - Phosphorus": "0.1–0.5 mmol/L",
    "CSF - Urea": "0.8–3.3 mmol/L",

    // Pleural Fluid
    "Pleural Fluid - Volume": "2–8 mL",
    "Pleural Fluid - Total RBC count": "0.02–0.6 × 10⁹/L",
    "Pleural Fluid - Total nucleated cell count": "0–8 × 10⁹/L",
    "Pleural Fluid - Neutrophil count": "0.4–11.5 × 10⁹/L",
    "Pleural Fluid - Neutrophil %": "30–80%",
    "Pleural Fluid - Lymphocyte count": "0–0.7 × 10⁹/L",
    "Pleural Fluid - Lymphocyte %": "0–25%",
    "Pleural Fluid - Large mononuclear cell count": "0.1–2.8 × 10⁹/L",
    "Pleural Fluid - Large mononuclear cell %": "5–66%",
    "Pleural Fluid - Eosinophil count": "0–0.2 × 10⁹/L",
    "Pleural Fluid - Eosinophil %": "0–5%",
    "Pleural Fluid - Total protein": "0–25 g/L",

    // Urinalysis
    "Urinalysis - Urine pH": "7–9",
    "Urinalysis - Specific gravity": "> 1.012",
    "Urinalysis - Red blood cells (RBC)": "0–5 /HPF",
    "Urinalysis - White blood cells (WBC)": "0–5 /HPF",
    "Urinalysis - Protein": "0",
    "Urinalysis - Glucose": "0",
    "Urinalysis - Creatinine clearance": "1.2–2.5 mL/min/kg",
    "Urinalysis - Fractional excretion of sodium": "0–0.9%",
    "Urinalysis - Fractional excretion of potassium": "1–80%",
    "Urinalysis - Fractional excretion of chloride": "0.01–3.5%",
    "Urinalysis - Fractional excretion of phosphorus": "0.01–6%",
    "Urinalysis - Fractional excretion of calcium": "0–8%",
    "Urinalysis - Fractional excretion of magnesium": "20–45%",
    "Urinalysis - GGT/creatinine ratio": "0–2.9 IU/mmol",
    "Urinalysis - Corticoid/creatinine ratio": "1–7 × 10⁻⁶",

    // Synovial Fluid
    "Synovial Fluid - Total protein": "0–20 g/L",
    "Synovial Fluid - Total nucleated cell count": "0–0.5 × 10⁹/L",
    "Synovial Fluid - Neutrophil %": "0–10%",
    "Synovial Fluid - Mononuclear cells %": "90–100%",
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

const LEGACY_EQUINE_SUPERSEDED_KEYS = new Set([
  "hemoglobin",
  "bun",
  "ph (venous)",
  "pco2 (venous)",
  "po2 (venous)",
  "tp (peritoneal)",
  "wbc (peritoneal)",
  "pt",
  "aptt",
  "usg",
  "urine ph",
  "direct bilirubin",
  "troponin i",
]);

/**
 * Returns true when an Equine Nurse specialization row is still carrying the
 * stale 37-entry (or 58-entry) legacy seed instead of Marco's full 200+ equine
 * reference range library (which includes Eosinophils + compartmentalised fluid
 * cytology ranges like "Tracheal Wash - Neutrophil %").
 */
export function isLegacyEquineSeedLabRanges(
  ranges: Record<string, string> | null | undefined,
): boolean {
  if (!ranges || typeof ranges !== "object" || Array.isArray(ranges)) return true;
  const keys = Object.keys(ranges);
  if (keys.length === 0) return true;
  if (keys.length >= 100) return false;
  const lowerKeys = new Set(keys.map((k) => k.trim().toLowerCase()));
  const hasLegacyPeritonealSeed =
    lowerKeys.has("tp (peritoneal)") && lowerKeys.has("wbc (peritoneal)");
  const hasLegacyBloodSeedSignature =
    keys.length >= 20 &&
    lowerKeys.has("bun") &&
    lowerKeys.has("hemoglobin") &&
    lowerKeys.has("pcv") &&
    lowerKeys.has("wbc") &&
    !lowerKeys.has("eosinophils");
  const hasFullFluidCompartments =
    lowerKeys.has("tracheal wash - neutrophil %") ||
    lowerKeys.has("balf - neutrophil %") ||
    lowerKeys.has("csf - glucose");
  return (hasLegacyPeritonealSeed || hasLegacyBloodSeedSignature) && !hasFullFluidCompartments;
}

/**
 * Non-destructively merges the canonical 203-parameter equine lab reference
 * library with any custom user-added parameters not superseded by the legacy seed.
 */
export function mergeRestoredEquineLabRanges(
  existingRanges: Record<string, string> | null | undefined,
  defaultRanges: Record<string, string> = DEFAULT_EQUINE_NURSE.lab_reference_ranges,
): Record<string, string> {
  const defaultLower = new Set(
    Object.keys(defaultRanges).map((k) => k.trim().toLowerCase()),
  );
  const preservedCustom: Record<string, string> = {};
  if (existingRanges && typeof existingRanges === "object" && !Array.isArray(existingRanges)) {
    for (const [k, v] of Object.entries(existingRanges)) {
      const low = k.trim().toLowerCase();
      if (!low || defaultLower.has(low) || LEGACY_EQUINE_SUPERSEDED_KEYS.has(low)) continue;
      if (typeof v === "string" && v.trim()) {
        preservedCustom[k] = v;
      }
    }
  }
  return {
    ...defaultRanges,
    ...preservedCustom,
  };
}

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
