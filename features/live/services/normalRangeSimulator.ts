import { LYMPH_NODE_PHRASE } from "@/features/chat/services/physFinder";
import {
  getDefaultBundledTests,
  getPanelAnalytesFromBundles,
} from "@/features/personas/utils/bundledTests";

export type NurseReferenceProfile = {
  speciesKey?: string | null;
  vitalReferenceRanges?: Record<string, string> | null;
  labReferenceRanges?: Record<string, string> | null;
  bundledTests?: Record<string, string[]> | null;
};

export type ExistingFindingRef = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  category?: string;
};

export type SimulatedFindingItem = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  category?: string;
  referenceRange?: string;
  simulated: true;
};

/** Deterministic FNV-1a 32-bit hash mapped to [0, 1). */
export function deterministicUnitFloat(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % 100_000) / 100_000;
}

function normalizeKey(s: string): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ae/g, "e")
    .replace(/oe/g, "e")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function countDecimals(numStr: string): number {
  const dot = numStr.indexOf(".");
  return dot === -1 ? 0 : numStr.length - dot - 1;
}

function extractPrimaryRangeClause(rawRange: string): string {
  let text = String(rawRange || "").trim();
  if (!text) return "";
  // Drop trailing alternative comma clauses like ", 60–80 bpm (foal)" or ", 1.5–2.1 mmol/L (ionized)"
  const firstComma = text.indexOf(",");
  if (firstComma > 0) {
    const beforeComma = text.slice(0, firstComma).trim();
    if (/\d/.test(beforeComma) && /(?:[–-]|<|>|≤|≥)/.test(beforeComma)) {
      text = beforeComma;
    }
  }
  // Drop trailing parenthetical conversions / age tags like "(adult)" or "(75–140 mg/dL)"
  text = text.replace(/\s*\([^)]*\)\s*$/g, "").trim();
  return text;
}

/**
 * Generates a single deterministic realistic value safely inside the middle
 * 50% of a configured reference range (never borderline high or low).
 * Returns qualitative strings verbatim when no numeric range leads the text.
 */
export function simulateValueFromReferenceRange(rangeText: string, seed: string): string {
  const raw = String(rangeText || "").trim();
  if (!raw) return "";

  // Special case: Body condition score scales ("1–9 scale, ideal 5–6" or "1–5 scale, ideal 3")
  const idealMatch = raw.match(/ideal\s+(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?/i);
  if (/\bscale\b/i.test(raw) && idealMatch) {
    const scaleMax = raw.match(/\d+\s*[–-]\s*(\d+)\s*scale/i)?.[1];
    const lo = Number(idealMatch[1]);
    const hi = idealMatch[2] ? Number(idealMatch[2]) : lo;
    const pick = Math.round(lo + deterministicUnitFloat(seed) * (hi - lo));
    return scaleMax ? `${pick}/${scaleMax} (ref ${raw})` : `${pick} (ref ${raw})`;
  }

  const primary = extractPrimaryRangeClause(raw);
  const u = deterministicUnitFloat(seed);

  // 1. Bounded range: e.g. "28–44 bpm", "37.2–38.2°C", "5.4–14.3 × 10⁹/L", "32–53%", "7.32–7.44", "-4 to +4 mmol/L"
  const bounded = primary.match(
    /^([+-]?\d+(?:\.\d+)?)\s*(?:[–—-]|\bto\b)\s*([+-]?\d+(?:\.\d+)?)(.*)$/i,
  );
  if (bounded) {
    const minStr = bounded[1];
    const maxStr = bounded[2];
    const unitRaw = bounded[3].trim();
    const min = Number(minStr);
    const max = Number(maxStr);
    if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
      const span = max - min;
      // Pick safely inside the middle 50% [0.25, 0.75] of the reference interval
      const rawVal = min + (0.25 + 0.5 * u) * span;
      let decimals = Math.max(countDecimals(minStr), countDecimals(maxStr));
      if (decimals === 0 && span <= 4 && max <= 12) {
        decimals = 1;
      }
      const rounded = Number(rawVal.toFixed(decimals));
      const safeVal = Math.min(max, Math.max(min, rounded));
      const formattedNum = decimals > 0 ? safeVal.toFixed(decimals) : String(Math.round(safeVal));
      const needsSpace = unitRaw.length > 0 && !unitRaw.startsWith("%") && !unitRaw.startsWith("°");
      const valuePart = unitRaw
        ? `${formattedNum}${needsSpace ? " " : ""}${unitRaw}`
        : formattedNum;
      return `${valuePart} (ref ${primary})`;
    }
  }

  // 2. Upper-bounded range: e.g. "< 2 seconds", "< 10 mg/L", "< 2 mmol/L", "< 0.1 mmol/L"
  const upper = primary.match(/^(?:<|≤|<=)\s*(\d+(?:\.\d+)?)(.*)$/);
  if (upper) {
    const maxStr = upper[1];
    const unitRaw = upper[2].trim();
    const max = Number(maxStr);
    if (/\b(?:sec|second|seconds|s)\b/i.test(unitRaw) && max <= 5) {
      return primary;
    }
    if (Number.isFinite(max) && max > 0) {
      const rawVal = max * (0.25 + 0.4 * u);
      let decimals = countDecimals(maxStr);
      if (decimals === 0 && max <= 5) decimals = 1;
      if (max < 1 && decimals < 2) decimals = 2;
      const formattedNum =
        decimals > 0 ? rawVal.toFixed(decimals) : String(Math.max(1, Math.round(rawVal)));
      const needsSpace = unitRaw.length > 0 && !unitRaw.startsWith("%") && !unitRaw.startsWith("°");
      const valuePart = unitRaw
        ? `${formattedNum}${needsSpace ? " " : ""}${unitRaw}`
        : formattedNum;
      return `${valuePart} (ref ${primary})`;
    }
  }

  // 3. Lower-bounded range: e.g. "> 95%"
  const lower = primary.match(/^(?:>|≥|>=)\s*(\d+(?:\.\d+)?)(.*)$/);
  if (lower) {
    const minStr = lower[1];
    const unitRaw = lower[2].trim();
    const min = Number(minStr);
    if (Number.isFinite(min)) {
      if (unitRaw.startsWith("%") && min >= 85 && min < 100) {
        const hi = 99;
        const lo = Math.min(hi, Math.ceil(min) + 1);
        const pick = Math.round(lo + u * (hi - lo));
        return `${pick}% (ref ${primary})`;
      }
      const decimals = countDecimals(minStr);
      // Urine specific gravity (> 1.012) stays in physiologic equine range (1.020–1.045)
      if (!unitRaw && decimals >= 3 && min >= 1.0 && min <= 1.03) {
        const sg = 1.02 + 0.024 * u;
        return `${sg.toFixed(3)} (ref ${primary})`;
      }
      const val = min * (1.05 + 0.1 * u);
      const formattedNum = decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
      const needsSpace = unitRaw.length > 0 && !unitRaw.startsWith("%") && !unitRaw.startsWith("°");
      const valuePart = unitRaw
        ? `${formattedNum}${needsSpace ? " " : ""}${unitRaw}`
        : formattedNum;
      return `${valuePart} (ref ${primary})`;
    }
  }

  // 4. Qualitative normal range phrase (e.g. "Pink, moist")
  return raw;
}

const VITAL_CANONICAL_TO_NURSE_KEYS: Record<string, string[]> = {
  heart_rate: ["heart rate", "hr", "pulse rate"],
  respiratory_rate: ["respiratory rate", "resp rate", "rr", "respiration"],
  temperature: ["temperature", "rectal temperature", "temp"],
  capillary_refill_time: ["capillary refill time", "crt"],
  mucous_membranes: ["mucous membranes", "mucous membrane", "mm", "gums"],
  pulse: ["pulse quality", "pulse", "peripheral pulse", "arterial pulse"],
  digital_pulse: ["digital pulses", "digital pulse"],
  hydration: ["hydration status", "hydration", "skin turgor"],
  gut_sounds: ["gut sounds", "borborygmi", "gi sounds", "rumen motility"],
  abdomen: ["abdominal palpation", "abdominal contour"],
  blood_pressure: ["mean arterial pressure", "blood pressure", "map", "systolic blood pressure"],
  body_condition: ["body condition score", "bcs", "body condition"],
  jugular_refill: ["jugular refill", "jugular fill"],
  spo2: ["spo2", "oxygen saturation"],
  urine_output: ["urine output"],
};

const PHYSICAL_DISPLAY_LABELS: Record<string, string> = {
  temperature: "Temperature",
  heart_rate: "Heart rate",
  respiratory_rate: "Respiratory rate",
  pulse: "Pulse",
  digital_pulse: "Digital pulses",
  blood_pressure: "Blood pressure",
  mucous_membranes: "Mucous membranes",
  capillary_refill_time: "Capillary refill time",
  hydration: "Hydration",
  thoracic_auscultation: "Respiratory auscultation (at rest)",
  tracheal_auscultation: "Tracheal auscultation",
  rebreathing: "Respiratory auscultation (with rebreathing bag)",
  sinus_percussion: "Sinus percussion",
  nasal_discharge: "Nasal discharge",
  lymph_nodes: "Lymph nodes",
  demeanour: "Demeanour",
  gut_sounds: "Gut sounds",
  abdomen: "Abdominal palpation",
  musculoskeletal: "Musculoskeletal / Muscle palpation",
  rectal_palpation: "Rectal examination",
  neurological: "Neurological examination",
  eyes: "Ophthalmic examination",
  skin: "Skin & coat",
  oral: "Oral examination",
  cardiac_auscultation: "Cardiac auscultation",
  thoracic_percussion: "Thoracic percussion",
  respiratory_effort: "Respiratory effort",
  body_condition: "Body condition score",
  jugular_refill: "Jugular refill",
  gait: "Gait / lameness",
  larynx: "Laryngeal / throat palpation",
  spo2: "Oxygen saturation (SpO2)",
  urine_output: "Urine output",
};

const LABEL_PHRASE_TO_PHYS_CANON: Array<{ re: RegExp; key: string }> = [
  { re: /\b(?:sinus(?:es)?|paranasal|facial\s+percuss)/i, key: "sinus_percussion" },
  { re: /\b(?:thoracic|chest|lung|pleural)\s+percuss/i, key: "thoracic_percussion" },
  { re: /\brebreath/i, key: "rebreathing" },
  { re: /\b(?:trachea|cough\s+reflex|windpipe)/i, key: "tracheal_auscultation" },
  { re: /\b(?:cardiac|heart)\s+(?:auscultat|sounds?)|\bmurmurs?\b|\barrhythmia|\bcardiovascular\b/i, key: "cardiac_auscultation" },
  { re: /\b(?:thoracic|respiratory|lung|chest|pulmonary|resting)\s+(?:auscultat|sounds?|exam)|\bauscultat\w*\s+at\s+rest\b/i, key: "thoracic_auscultation" },
  { re: /\b(?:respiratory|breathing|abdominal)\s+effort\b|\bheave\s+line\b|\bnostril\s+flare\b|\bdyspn[oe]a\b|\bbreathing\s+pattern\b/i, key: "respiratory_effort" },
  { re: /\bbody\s+condition|\bbcs\b|\bbody\s+weight\b/i, key: "body_condition" },
  { re: /\bjugular\b/i, key: "jugular_refill" },
  { re: /\bgait\b|\blameness\b|\blocomotion\b|\bhoof\s+testers?\b/i, key: "gait" },
  { re: /\blaryn|\bguttural\s+pouch\s+palpat|\bthyroid\b|\bparotid\b/i, key: "larynx" },
  { re: /\bspo2\b|\boxygen\s+saturation\b|\bpulse\s+ox/i, key: "spo2" },
  { re: /\burine\s+output\b|\burination\b/i, key: "urine_output" },
  { re: /\b(?:respiratory|resp|breathing)\s+rate\b|\brr\b/i, key: "respiratory_rate" },
  { re: /\b(?:heart|cardiac)\s+rate\b|\bhr\b/i, key: "heart_rate" },
  { re: /\b(?:rectal\s+)?temp(?:erature)?\b/i, key: "temperature" },
  { re: /\bdigital\s+pulses?\b|\bhoof\s+pulses?\b/i, key: "digital_pulse" },
  { re: /\b(?:peripheral\s+|arterial\s+|facial\s+)?pulse(?:\s+quality|s)?\b/i, key: "pulse" },
  { re: /\b(?:blood\s+pressure|mean\s+arterial\s+pressure|\bmap\b|\bbp\b)\b/i, key: "blood_pressure" },
  { re: /\bmucous\s+membranes?\b|\bmm\b/i, key: "mucous_membranes" },
  { re: /\bcapillary\s+refill|\bcrt\b/i, key: "capillary_refill_time" },
  { re: /\bhydration\b|\bskin\s+(?:tent|turgor)\b/i, key: "hydration" },
  { re: /\bnasal\s+(?:discharge|airflow)|nostrils?|nares\b/i, key: "nasal_discharge" },
  { re: LYMPH_NODE_PHRASE, key: "lymph_nodes" },
  { re: /\bdemeanou?r\b|\bmentation\b|\battitude\b/i, key: "demeanour" },
  { re: /\b(?:gut|abdominal|intestinal|bowel|gi|gastrointestinal|rumen)\s+(?:sounds?|motility|turnover|auscultation)\b|\b(?:borborygmi|peristalsis)\b/i, key: "gut_sounds" },
  { re: /\babdom(?:en|inal)\b/i, key: "abdomen" },
  { re: /\bmusculoskeletal\b|\bmuscle\s+(?:palpation|tone)\b/i, key: "musculoskeletal" },
  { re: /\brectal\b/i, key: "rectal_palpation" },
  { re: /\bneurolog/i, key: "neurological" },
  { re: /\b(?:ophthalmic|ocular|eyes?)\b/i, key: "eyes" },
  { re: /\b(?:skin|coat|integument)\b/i, key: "skin" },
  { re: /\b(?:oral|dental|teeth|mouth)\b/i, key: "oral" },
];

function getQualitativePhysicalNormal(canonKey: string, speciesKey?: string | null): string | null {
  const sp = normalizeKey(speciesKey ?? "");
  const isEquine = sp === "equine" || sp === "horse";
  const isBovine = sp === "bovine" || sp === "cattle" || sp === "ruminant";

  switch (canonKey) {
    case "sinus_percussion":
      return isEquine || isBovine
        ? "Resonant bilaterally on frontal and maxillary sinus percussion; non-painful, no dullness"
        : "No facial asymmetry, dullness, or pain on sinus percussion";
    case "thoracic_auscultation":
      return "Normal bronchovesicular lung sounds bilaterally; no crackles, wheezes, or pleural friction rubs";
    case "tracheal_auscultation":
      return "Clear airflow over the length of the trachea; no rattle, stridor, or adventitious sounds; negative cough reflex on gentle palpation";
    case "rebreathing":
      return isEquine || isBovine
        ? "Increased depth of breathing with clear, evenly distributed lung sounds bilaterally; no wheezes, crackles, or induced coughing; prompt recovery"
        : "Evenly increased breath sounds with no adventitious sounds or coughing induced";
    case "nasal_discharge":
      return "No nasal discharge; equal bilateral airflow at the nares; normal nasal mucosa";
    case "lymph_nodes":
      return isEquine
        ? "Submandibular and retropharyngeal lymph nodes normal in size, symmetrical, mobile, soft, and non-painful"
        : "Peripheral lymph nodes normal in size, symmetrical, mobile, and non-painful";
    case "demeanour":
      return "Bright, alert, and responsive (BAR)";
    case "mucous_membranes":
      return "Pink and moist";
    case "capillary_refill_time":
      return "< 2 seconds";
    case "hydration":
      return "Normal skin turgor (< 2 s skin tent); moist mucous membranes; eyes bright, not sunken";
    case "pulse":
      return isEquine
        ? "Strong, regular, synchronous with heartbeat (facial / transverse facial artery)"
        : "Strong, regular, synchronous peripheral pulses bilaterally";
    case "digital_pulse":
      return isEquine || isBovine
        ? "Normal (faint, equal in all 4 feet, no bounding or increased pulsation)"
        : "Normal peripheral pulses, no bounding pulsation";
    case "gut_sounds":
      return isBovine
        ? "Normal rumen motility (1–2 strong contractions per minute)"
        : "Present in all 4 quadrants (normal borborygmi every 10–20 seconds)";
    case "abdomen":
      if (isEquine) {
        return "Normal abdominal contour, non-painful";
      }
      if (isBovine) {
        return "No pings on percussion/auscultation";
      }
      return "Soft, comfortable, non-painful on abdominal palpation; no palpable masses or distension";
    case "musculoskeletal":
      return "Normal muscle tone throughout, soft and non-painful on palpation, no swelling, heat, or fasciculations";
    case "rectal_palpation":
      return isEquine || isBovine
        ? "No palpable abnormalities on transrectal examination; normal faecal consistency, no distended bowel loops or masses"
        : "Unremarkable on digital rectal examination; normal stool";
    case "neurological":
      return "Alert mentation, intact cranial nerves, normal posture and gait, no ataxia or proprioceptive deficits";
    case "eyes":
      return "Clear corneas bilaterally, symmetrical pupils with normal PLR and menace response, no ocular discharge";
    case "skin":
      return "Healthy coat and intact skin; no alopecia, crusting, oedema, or ectoparasites";
    case "oral":
      return "Normal oral mucosa, no ulceration or abnormal odour, dentition unremarkable";
    case "cardiac_auscultation":
      return "Regular rhythm, clear S1/S2 heart sounds bilaterally; no murmurs or arrhythmias detected";
    case "thoracic_percussion":
      return "Normal resonant lung fields bilaterally; no ventral dullness or pleural fluid line";
    case "respiratory_effort":
      return isEquine
        ? "Eupneic at rest with minimal thoracic excursion; no nostril flare, abdominal lift, or heave line"
        : "Eupneic at rest with normal, unlaboured respiratory effort";
    case "body_condition":
      return isEquine
        ? "5/9 (ideal; within normal limits)"
        : "Ideal body condition (within normal limits)";
    case "jugular_refill":
      return "< 1 second; bilateral jugular veins distend and empty smoothly with no thrombosis";
    case "gait":
      return "Sound at the walk, symmetrical stride; no lameness, stiffness, or hoof tester sensitivity";
    case "larynx":
      return isEquine
        ? "Symmetrical laryngeal cartilages on palpation; no palpable guttural pouch distension, swelling, or pain"
        : "Normal laryngeal and ventral neck palpation; no swelling, pain, or mass";
    case "spo2":
      return "98% (ref > 95%)";
    case "urine_output":
      return "Normal urination pattern and volume (within normal limits)";
    default:
      return null;
  }
}

/** Specialised/imaging/invasive diagnostics that should NEVER be misclassified as physical exam parameters. */
const NON_SIMULATABLE_DIAGNOSTIC_RE =
  /\b(?:x\s*-?\s*rays?|radiograph\w*|ultrasound\w*|echocardiogra\w*|sonogra\w*|scintigraph\w*|bone\s+scan|fluoroscop\w*|myelogram\w*|angiogra\w*|ct(?:\s+scan)?|computed\s+tomograph\w*|mri|magnetic\s+resonance|endoscop\w*|bronchoscop\w*|tracheoscop\w*|rhinoscop\w*|laryngoscop\w*|laparoscop\w*|arthroscop\w*|cystoscop\w*|gastroscop\w*|guttural\s+pouch\s+(?:endoscop\w*|wash|lavage|sampling)|ecg|ekg|baermann|bairmann?|bearmann?|fa?ecal\s+(?:worm\s+)?egg\w*|fwec|fec|tracheal\s+(?:wash|aspirate)|bronchoalveolar\s+lavage|bal|balf|pcr|cultures?|sensitivit(?:y|ies)|antibiogram\w*|biops(?:y|ies)|histopath\w*|cytolog\w*|serolog\w*|elisa|coggins|necrops\w*|abdominocentesis|peritoneal\s+(?:fluid|tap)|thoracocentesis|pleural\s+(?:fluid|tap)|arthrocentesis|synovial\s+(?:fluid|tap)|joint\s+(?:fluid|tap)|pericardiocentesis|centesis|csf|cerebrospinal|nasogastric|nasopharyngeal\s+swab|nasal\s+swab|allergy\s+test\w*|skin\s+scrap\w*|fungal|bacterial|viral|microbiolog\w*|bacteriolog\w*|parasitolog\w*)\b/i;

export type LabCompartment =
  | "blood"
  | "tracheal_wash"
  | "balf"
  | "peritoneal_fluid"
  | "pleural_fluid"
  | "synovial_fluid"
  | "csf"
  | "urinalysis"
  | "abg"
  | "vbg"
  | "coagulation"
  | "electrophoresis"
  | "reproduction_female"
  | "reproduction_male"
  | "fwec"
  | "baermann"
  | "imaging"
  | "microbiology";

export const NON_BLOOD_FLUID_COMPARTMENTS = new Set<LabCompartment>([
  "tracheal_wash",
  "balf",
  "peritoneal_fluid",
  "pleural_fluid",
  "synovial_fluid",
  "csf",
  "urinalysis",
  "fwec",
  "baermann",
  "imaging",
  "microbiology",
  "reproduction_female",
  "reproduction_male",
  "electrophoresis",
]);

function detectCompartmentFromNormalized(norm: string): LabCompartment | null {
  if (!norm) return null;
  if (/\b(?:tracheal\s+(?:wash|aspirate)|trach\s+wash|transtracheal|ttw|tta)\b/.test(norm)) {
    return "tracheal_wash";
  }
  if (/\b(?:broncho\s*alveolar|balf|bal)\b/.test(norm)) {
    return "balf";
  }
  if (/\b(?:peritoneal|abdominocentesis)\b/.test(norm)) {
    return "peritoneal_fluid";
  }
  if (/\b(?:pleural|thoracocentesis)\b/.test(norm)) {
    return "pleural_fluid";
  }
  if (/\b(?:synovial|joint\s+fluid|arthrocentesis)\b/.test(norm)) {
    return "synovial_fluid";
  }
  if (/\b(?:cerebrospinal|csf)\b/.test(norm)) {
    return "csf";
  }
  if (
    /\b(?:urinalysis|urine|usg|specific\s+gravity|fractional\s+excretion|creatinine\s+clearance|corticoid\s+creatinine|ggt\s+creatinine)\b/.test(
      norm,
    )
  ) {
    return "urinalysis";
  }
  if (
    /\b(?:fwec|fec|fecal\s+(?:worm\s+|warm\s+(?:up\s+)?)?egg|worm\s+egg|mcmaster|fecal\s+(?:flotation|parasitology|count|sample|analysis)|strongyle\s+egg)\b/.test(
      norm,
    )
  ) {
    return "fwec";
  }
  if (/\b(?:baermann|baerman|lungworm\s+larv|dictyocaulus\s+larv)\b/.test(norm)) {
    return "baermann";
  }
  if (
    /\b(?:radiograph\w*|x\s*ray\w*|ultrasound\w*|echocardiogra\w*|sonogra\w*|endoscop\w*|bronchoscop\w*|tracheoscop\w*|gastroscop\w*|rhinoscop\w*|laryngoscop\w*|arthroscop\w*|laparoscop\w*|cystoscop\w*|scintigraph\w*|bone\s+scan|mri|magnetic\s+resonance|ct\s+scan|computed\s+tomograph\w*|ct|fluoroscop\w*|myelogram\w*|angiogra\w*|ecg|ekg)\b/.test(
      norm,
    )
  ) {
    return "imaging";
  }
  if (/\b(?:culture|microbiolog\w*|bacteriolog\w*|bacterial\s+c\s*s|antibiogram|pcr|serolog\w*|elisa|coggins|nasopharyngeal\s+swab|nasal\s+swab|biops\w*|histopath\w*)\b/.test(norm)) {
    return "microbiology";
  }
  if (/\b(?:reproduction\s+female|progesterone|estrus|diestrus|estradiol|estrone\s+sulphate\s+(?:non\s+)?pregnant)\b/.test(norm)) {
    return "reproduction_female";
  }
  if (/\b(?:reproduction\s+male|stallion|cryptorchid|castrate|hcg)\b/.test(norm)) {
    return "reproduction_male";
  }
  if (/\b(?:electrophoresis|alpha\s+[12]\s+globulin|beta\s+[12]\s+globulin|gamma\s+globulin)\b/.test(norm)) {
    return "electrophoresis";
  }
  if (/\b(?:abg|arterial\s+blood\s+gas|arterial\s+ph|pao2|paco2)\b/.test(norm)) {
    return "abg";
  }
  if (/\b(?:vbg|venous\s+blood\s+gas|venous\s+ph|ph\s+venous|pco2\s+venous|po2\s+venous|pvo2|pvco2)\b/.test(norm)) {
    return "vbg";
  }
  if (/\b(?:coagulation|coag|aptt|pt|prothrombin|thromboplastin|activated\s+clotting|act|factor\s+(?:vii|viii|ix|x))\b/.test(norm)) {
    return "coagulation";
  }
  return null;
}

/**
 * Classifies a diagnostic finding or reference-range key into its biological
 * compartment (blood vs tracheal wash vs BALF vs peritoneal/pleural/CSF/synovial/
 * urinalysis/parasitology/imaging) so blood analytes never collide with fluid cytology.
 */
export function detectLabCompartment(label: string, category?: string): LabCompartment {
  const catComp = category ? detectCompartmentFromNormalized(normalizeKey(category)) : null;
  if (catComp) return catComp;
  const lblComp = detectCompartmentFromNormalized(normalizeKey(label));
  if (lblComp) return lblComp;
  return "blood";
}

function stripCompartmentPrefix(label: string): string {
  return String(label || "")
    .replace(
      /^(?:tracheal\s+wash(?:\s+cytology)?|broncho[\s-]*alveolar(?:\s+lavage)?(?:\s+fluid)?(?:\s+cytology)?|balf|bal|peritoneal\s+fluid|pleural\s+fluid|synovial\s+fluid(?:\s+analysis)?|cerebrospinal\s+fluid|csf|urinalysis|abg|vbg|coagulation|serum\s+electrophoresis|reproduction\s*\((?:female|male)\))\s*[-–—:]\s*/i,
      "",
    )
    .trim();
}

const LAB_ALIAS_GROUPS: string[][] = [
  ["bun", "urea", "blood urea nitrogen", "urea bun"],
  ["pcv", "hct", "hematocrit", "haematocrit", "hematocrit hct", "haematocrit hct", "packed cell volume"],
  ["total protein", "tp", "tpp", "total plasma protein", "total plasma protein tpp", "serum total protein", "protein"],
  ["serum amyloid a", "saa", "amyloid a"],
  ["bhb", "beta hydroxybutyrate", "betahydroxybutyrate"],
  ["hemoglobin", "haemoglobin", "hb", "hgb"],
  ["wbc", "white blood cell", "white blood cells", "white blood cells wbc", "white cell count", "leukocytes", "leucocytes"],
  ["rbc", "red blood cell", "red blood cells", "red blood cells rbc", "red cell count", "red blood cell count", "red blood cell count rbc", "total rbc count", "total red blood cell count", "total red blood cell count rbc", "erythrocytes"],
  ["platelets", "platelets plt", "plt", "thrombocytes"],
  ["creatinine", "creat"],
  ["glucose", "blood glucose"],
  ["albumin", "alb"],
  ["globulin", "glob"],
  ["a g ratio", "albumin globulin ratio", "albumin to globulin ratio", "ag ratio"],
  ["fibrinogen", "fib"],
  ["sodium", "na"],
  ["potassium", "k"],
  ["chloride", "cl"],
  ["calcium", "ca", "total calcium"],
  ["phosphorus", "phosphate", "phos", "p"],
  ["magnesium", "mg", "total magnesium", "total magnesium mg"],
  ["ast", "aspartate aminotransferase", "aspartate aminostransferase", "aspartate aminotransferase ast", "aspartate aminostransferase ast"],
  ["ck", "cpk", "creatine kinase", "creatine kinase ck"],
  ["ggt", "gamma glutamyl transferase", "gamma glutamyltransferase", "gamma glutamyltransferase ggt"],
  ["gldh", "glutamate dehydrogenase", "glutamate dehydrogenase gldh"],
  ["alp", "alkp", "alkaline phosphatase", "alkaline phosphatase alp"],
  ["alt", "alanine aminotransferase"],
  ["sdh", "sorbitol dehydrogenase", "sorbitol dehydrogenase sdh"],
  ["ldh", "lactate dehydrogenase", "lactate dehydrogenase ldh"],
  ["total bilirubin", "bilirubin", "tbil"],
  ["direct bilirubin", "conjugated bilirubin", "conjugated bilirubin direct"],
  ["indirect bilirubin", "unconjugated bilirubin", "unconjugated bilirubin indirect"],
  ["bile acids", "total bile acids", "bile acids ba"],
  ["triglycerides", "trig"],
  ["nefa", "non esterified fatty acids"],
  ["lactate", "blood lactate"],
  ["sdma"],
  ["troponin i", "cardiac troponin i", "cardiac troponin i ctni", "ctni", "troponin"],
  ["aptt", "partial thromboplastin time", "partial thromboplastin time aptt", "ptt"],
  ["pt", "prothrombin time", "prothrombin time pt"],
  ["act", "activated clotting time", "activated clotting time act"],
  ["base excess", "base excess be", "be"],
  ["ph venous", "venous ph", "vbg ph", "ph"],
  ["pco2 venous", "venous pco2", "pvco2", "vbg pvco2", "pco2"],
  ["po2 venous", "venous po2", "pvo2", "vbg pvo2", "po2"],
  ["bicarbonate", "hco3"],
  ["neutrophils", "neutrophil", "neutrophil percent", "neutrophils percent", "neutrophil count", "segmented neutrophils", "neut"],
  ["lymphocytes", "lymphocyte", "lymphocyte percent", "lymphocytes percent", "lymphocyte count", "lymph"],
  ["monocytes", "monocyte", "monocyte count", "mononuclear cells", "mononuclear cells percent", "large mononuclear cell", "large mononuclear cell count", "large mononuclear cell percent", "mono"],
  ["macrophages", "macrophage", "macrophage percent", "macrophages percent"],
  ["eosinophils", "eosinophil", "eosinophil percent", "eosinophils percent", "eosinophil count", "eos"],
  ["basophils", "basophil", "basophil percent", "basophils percent", "baso"],
  ["mast cells", "mast cell", "mast cell percent", "mast cells percent"],
  ["epithelial cells", "epithelial cell", "epithelial cell percent", "epithelial cells percent"],
  ["total nucleated cell count", "total nucleated cell count tncc", "tncc", "ncc", "nucleated cell count"],
  ["mcv"],
  ["mch"],
  ["mchc"],
  ["rdw"],
  ["usg", "urine specific gravity", "specific gravity"],
  ["urine ph"],
];

const LAB_ALIAS_TO_GROUP = new Map<string, Set<string>>();
for (const group of LAB_ALIAS_GROUPS) {
  const normSet = new Set(group.map(normalizeKey));
  for (const term of normSet) {
    LAB_ALIAS_TO_GROUP.set(term, normSet);
  }
}

function getLabAliases(label: string): Set<string> {
  const stripped = stripCompartmentPrefix(label);
  const norm = normalizeKey(stripped || label);
  const found = LAB_ALIAS_TO_GROUP.get(norm);
  if (found) return found;
  return new Set(norm ? [norm] : []);
}

export function findMatchingReferenceEntry(
  targetLabel: string,
  ranges: Record<string, string> | null | undefined,
  extraCandidates: string[] = [],
  contextCategory?: string,
  valueHint?: string,
): { label: string; range: string } | null {
  if (!ranges || typeof ranges !== "object") return null;

  const targetCompartment = detectLabCompartment(targetLabel, contextCategory);
  // Imaging, parasitology, and microbiology never take numeric lab reference ranges
  if (
    targetCompartment === "fwec" ||
    targetCompartment === "baermann" ||
    targetCompartment === "imaging" ||
    targetCompartment === "microbiology"
  ) {
    return null;
  }

  const exactNorms = new Set<string>();
  const candidateAliases = new Set<string>();
  for (const raw of [targetLabel, ...extraCandidates]) {
    const rawNorm = normalizeKey(raw);
    const strippedNorm = normalizeKey(stripCompartmentPrefix(raw));
    if (rawNorm) exactNorms.add(rawNorm);
    if (strippedNorm) exactNorms.add(strippedNorm);
    for (const a of getLabAliases(raw)) {
      if (a) candidateAliases.add(a);
    }
  }
  if (candidateAliases.size === 0) return null;

  const entries = Object.entries(ranges).filter(
    ([k, v]) => typeof k === "string" && k.trim() && typeof v === "string" && v.trim(),
  );

  const wantsPercent = /%|\bpercent\b/i.test(`${targetLabel} ${valueHint ?? ""}`);
  const wantsCount = /\bcount\b|10\s*(?:\^|⁹|⁶|¹²)|cells\s*\/\s*l/i.test(`${targetLabel} ${valueHint ?? ""}`);

  let bestMatch: { label: string; range: string; score: number } | null = null;

  for (const [label, range] of entries) {
    const entryFullNorm = normalizeKey(label);
    if (/\bvariation\b/.test(entryFullNorm)) continue;

    const entryCompartment = detectLabCompartment(label);
    if (targetCompartment === "blood") {
      // Blood lookups MUST NEVER pick up fluid, cytology, urinalysis, ABG/VBG, or reproduction ranges
      if (entryCompartment !== "blood") continue;
    } else {
      // Non-blood compartments (Tracheal Wash, BALF, Peritoneal, Pleural, CSF, Synovial, Urinalysis,
      // ABG, VBG, Coagulation, etc.) MUST ONLY match reference ranges from that EXACT compartment —
      // NEVER falling back to blood serum/haematology reference ranges!
      if (entryCompartment !== targetCompartment) continue;
    }

    const entryStrippedNorm = normalizeKey(stripCompartmentPrefix(label));
    const entryAliases = getLabAliases(label);

    let score = 0;
    if (exactNorms.has(entryFullNorm)) {
      score = 100;
    } else if (exactNorms.has(entryStrippedNorm)) {
      score = 90;
    } else {
      let aliasHit = false;
      for (const ca of candidateAliases) {
        if (entryStrippedNorm === ca || entryFullNorm === ca || entryAliases.has(ca)) {
          aliasHit = true;
          break;
        }
      }
      if (!aliasHit) continue;
      score = 50;
    }

    // Disambiguate fluid % vs absolute count entries (e.g. Pleural Fluid Neutrophil % vs Neutrophil count)
    const entryIsPercent = /%|\bpercent\b/i.test(`${label} ${range}`);
    const entryIsCount = /\bcount\b|10\s*(?:\^|⁹|⁶|¹²)|cells\s*\/\s*l/i.test(`${label} ${range}`);
    if (wantsPercent && entryIsPercent) score += 20;
    else if (wantsPercent && entryIsCount && !entryIsPercent) score -= 25;
    if (wantsCount && entryIsCount) score += 20;
    else if (wantsCount && entryIsPercent && !entryIsCount) score -= 25;

    if (!bestMatch || score > bestMatch.score) {
      bestMatch = { label, range, score };
    }
  }

  return bestMatch ? { label: bestMatch.label, range: bestMatch.range } : null;
}

export function inferPhysicalCanonicalKey(label: string): string | null {
  if (NON_SIMULATABLE_DIAGNOSTIC_RE.test(label)) return null;
  for (const { re, key } of LABEL_PHRASE_TO_PHYS_CANON) {
    if (re.test(label)) return key;
  }
  return null;
}

export function simulatePhysicalNormalFinding(params: {
  canonKey?: string;
  requestedLabel?: string;
  caseId: string;
  speciesKey?: string | null;
  vitalReferenceRanges?: Record<string, string> | null;
}): { label: string; value: string; referenceRange?: string } | null {
  const { caseId, speciesKey, vitalReferenceRanges } = params;
  const rawLabel = (params.requestedLabel ?? "").trim();
  if (rawLabel && NON_SIMULATABLE_DIAGNOSTIC_RE.test(rawLabel)) return null;

  const canonKey = params.canonKey || (rawLabel ? inferPhysicalCanonicalKey(rawLabel) ?? undefined : undefined);

  // 1. Check species nurse's vitalReferenceRanges first (authoritative species limits!)
  const extraKeys = canonKey ? VITAL_CANONICAL_TO_NURSE_KEYS[canonKey] ?? [] : [];
  const nurseVital = findMatchingReferenceEntry(
    rawLabel || (canonKey ? PHYSICAL_DISPLAY_LABELS[canonKey] ?? canonKey : ""),
    vitalReferenceRanges,
    extraKeys,
  );
  if (nurseVital) {
    const seed = `${caseId}:phys:${canonKey ?? normalizeKey(nurseVital.label)}`;
    const value = simulateValueFromReferenceRange(nurseVital.range, seed);
    if (value) {
      return {
        label: (canonKey && PHYSICAL_DISPLAY_LABELS[canonKey]) || nurseVital.label,
        value,
        referenceRange: nurseVital.range,
      };
    }
  }

  // 2. Qualitative physical examination normal defaults (never fabricate species-specific
  //    numeric HR/RR/Temp/BP when no species vital reference range was provided!)
  if (canonKey) {
    const qualitative = getQualitativePhysicalNormal(canonKey, speciesKey);
    if (qualitative) {
      return {
        label: PHYSICAL_DISPLAY_LABELS[canonKey] ?? (rawLabel || canonKey),
        value: qualitative,
      };
    }
  }

  return null;
}

export function simulateLabNormalFinding(params: {
  requestedLabel: string;
  caseId: string;
  labReferenceRanges?: Record<string, string> | null;
  contextCategory?: string;
}): { label: string; value: string; referenceRange?: string } | null {
  const { requestedLabel, caseId, labReferenceRanges, contextCategory } = params;
  const clean = requestedLabel.trim();
  const isDedicatedFluidCategory =
    Boolean(contextCategory) &&
    /^(?:tracheal\s+wash|broncho[\s-]*alveolar\s+lavage(?:\s*\(bal\))?|bal|balf|peritoneal\s+fluid|pleural\s+fluid|synovial\s+fluid|csf)$/i.test(
      contextCategory!.trim(),
    );
  if (!clean || (!isDedicatedFluidCategory && NON_SIMULATABLE_DIAGNOSTIC_RE.test(clean))) return null;

  const lookupLabel = isDedicatedFluidCategory ? stripCompartmentPrefix(clean) || clean : clean;
  const match = findMatchingReferenceEntry(lookupLabel, labReferenceRanges, [], contextCategory);
  if (!match) return null;

  const seed = `${caseId}:diag:${normalizeKey(match.label)}`;
  const value = simulateValueFromReferenceRange(match.range, seed);
  if (!value) return null;

  const cleanLabel = isDedicatedFluidCategory
    ? stripCompartmentPrefix(match.label) || match.label
    : match.label;

  return { label: cleanLabel, value, referenceRange: match.range };
}

function isFindingAlreadyCovered(
  candidateLabel: string,
  source: "physical" | "diagnostic",
  existingItems: ExistingFindingRef[],
  canonKey?: string,
  targetCategory?: string,
): boolean {
  const candNorm = normalizeKey(candidateLabel);
  const candAliases = source === "diagnostic" ? getLabAliases(candidateLabel) : new Set([candNorm]);
  const candComp = source === "diagnostic" ? detectLabCompartment(candidateLabel, targetCategory) : "blood";

  for (const item of existingItems) {
    if (item.source !== source) continue;
    const itemNorm = normalizeKey(item.label);

    if (source === "physical") {
      if (itemNorm === candNorm) return true;
      if (canonKey) {
        const existingCanon = inferPhysicalCanonicalKey(item.label);
        if (existingCanon === canonKey) return true;
        const combined = normalizeKey(`${item.label} ${item.value}`);
        if (canonKey === "rebreathing" && combined.includes("rebreath")) return true;
        if (canonKey === "tracheal_auscultation" && combined.includes("trachea")) return true;
        if (canonKey === "sinus_percussion" && combined.includes("sinus")) return true;
        if (
          canonKey === "thoracic_auscultation" &&
          !itemNorm.includes("rebreath") &&
          (itemNorm.includes("respiratory auscultat") ||
            itemNorm.includes("thoracic auscultat") ||
            itemNorm.includes("auscultation at rest") ||
            itemNorm.includes("resting auscultat") ||
            itemNorm.includes("lung sounds") ||
            itemNorm === "respiratory")
        ) {
          return true;
        }
        if (canonKey === "capillary_refill_time" && /\bcrt\b|capillary refill/.test(combined)) {
          return true;
        }
      }
      continue;
    }

    // Diagnostic: enforce strict compartment isolation so Tracheal Wash / BALF / Peritoneal /
    // Pleural / CSF / Synovial / Urinalysis cytology rows (e.g. "Neutrophils", "Lymphocytes",
    // "Eosinophils") NEVER suppress blood Haematology/Biochemistry analytes!
    const itemComp = detectLabCompartment(item.label, item.category);
    if (itemComp !== candComp) continue;

    if (itemNorm === candNorm) return true;

    const itemAliases = getLabAliases(item.label);
    for (const a of candAliases) {
      if (itemAliases.has(a)) return true;
    }
    // Only scan inline `item.value` on compound blood-panel summary rows (e.g.
    // "Haematology: Mild eosinophilia (1.4 x 10^9/L); PCV 38%; WBC 8.9 x 10^9/L"),
    // NEVER on fluid/cytology rows or unrelated single-analyte notes.
    const isCompoundBloodPanelRow =
      candComp === "blood" &&
      /\b(?:hematology|cbc|complete\s+blood\s+count|biochemistry|chemistry|bloodwork|blood\s+work|differential|electrolytes|blood\s+gas)\b/.test(
        itemNorm,
      );
    if (isCompoundBloodPanelRow) {
      const normVal = normalizeKey(item.value);
      for (const a of candAliases) {
        if (a.length >= 2 && new RegExp(`(?:^| )${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$| )`).test(normVal)) {
          if (a.length <= 2) {
            if (new RegExp(`(?:^| )${a} \\d`).test(normVal)) return true;
          } else {
            return true;
          }
        }
      }
    }
  }
  return false;
}

const DIAG_KEY_TO_BUNDLE_NAME: Record<string, string> = {
  cbc: "haematology",
  chem: "biochemistry",
  coagulation: "coagulation",
  urinalysis: "urinalysis",
  electrolytes: "electrolytes",
  blood_gas: "blood_gas",
  tracheal_wash: "tracheal_wash",
  bal: "bronchoalveolar_lavage",
  peritoneal_fluid: "peritoneal_fluid",
  pleural_fluid: "pleural_fluid",
  synovial_fluid: "synovial_fluid",
  csf: "cerebrospinal_fluid",
};

const FALLBACK_AIRWAY_CYTOLOGY_RANGES: Record<"tracheal_wash" | "bronchoalveolar_lavage", Record<string, string>> = {
  tracheal_wash: {
    "Tracheal Wash - Total nucleated cell count": "0.1–0.4 × 10⁹/L",
    "Tracheal Wash - Neutrophil %": "0–20%",
    "Tracheal Wash - Lymphocyte %": "10–40%",
    "Tracheal Wash - Macrophage %": "10–60%",
    "Tracheal Wash - Mast cell %": "0–2%",
    "Tracheal Wash - Eosinophil %": "0–4%",
    "Tracheal Wash - Epithelial cell %": "0–20%",
  },
  bronchoalveolar_lavage: {
    "BALF - Total nucleated cell count": "0.2–0.8 × 10⁹/L",
    "BALF - Neutrophil %": "0–10%",
    "BALF - Lymphocyte %": "20–40%",
    "BALF - Macrophage %": "30–60%",
    "BALF - Mast cell %": "0–1%",
    "BALF - Eosinophil %": "0–2%",
    "BALF - Epithelial cell %": "0–2%",
  },
};

export type SpecialisedModalityKey =
  | "bacteriology"
  | "pcr_serology"
  | "fwec"
  | "baermann"
  | "biopsy"
  | "xray"
  | "ultrasound"
  | "endoscopy"
  | "scintigraphy"
  | "mri"
  | "ct"
  | "ecg"
  | "advanced_imaging";

/**
 * Classifies an unauthored specialised diagnostic request or existing finding
 * into its fine-grained modality so e.g. an authored Radiography card never
 * suppresses an unauthored Ultrasound or Endoscopy default, and Bacteriology
 * stays cleanly separate from PCR / Serology.
 */
export function detectSpecialisedModalityKey(
  label: string,
  category?: string,
): SpecialisedModalityKey | null {
  const combined = normalizeKey(`${category ?? ""} ${label}`);
  if (!combined) return null;

  if (
    /\b(?:fwec|fec|fecal\s+(?:worm\s+|warm\s+(?:up\s+)?)?egg|worm\s+egg|mcmaster|fecal\s+(?:flotation|parasitology|count|sample|analysis)|strongyle\s+egg)\b/.test(
      combined,
    )
  ) {
    return "fwec";
  }
  if (/\b(?:baermann|baerman|bairmann?|bearmann?|bermann?|barmann?|lungworm\s+(?:test|larv\w*)|dictyocaulus\s+larv)\b/.test(combined)) {
    return "baermann";
  }
  if (/\b(?:biops\w*|histopath\w*|histolog\w*)\b/.test(combined)) {
    return "biopsy";
  }
  if (
    /\b(?:bacterial\s+culture|bacterial\s+c\s*(?:and\s*)?s|bacteriolog\w*|culture\s+and\s+sensitivity|aerobic\s+culture|anaerobic\s+culture|microbiolog\w*|antibiogram|culture)\b/.test(
      combined,
    ) &&
    !/\b(?:pcr|serolog\w*|elisa|coggins)\b/.test(combined)
  ) {
    return "bacteriology";
  }
  if (/\b(?:pcr|serolog\w*|elisa|coggins|nasopharyngeal\s+swab|nasal\s+swab|virus\s+isolation)\b/.test(combined)) {
    return "pcr_serology";
  }
  if (/\b(?:endoscop\w*|bronchoscop\w*|tracheoscop\w*|rhinoscop\w*|laryngoscop\w*|gastroscop\w*|arthroscop\w*|laparoscop\w*|cystoscop\w*|guttural\s+pouch\s+(?:scope|endoscop\w*))\b/.test(combined)) {
    return "endoscopy";
  }
  if (/\b(?:radiograph\w*|x\s*ray\w*|rads)\b/.test(combined)) {
    return "xray";
  }
  if (/\b(?:ultrasound\w*|echocardiogra\w*|sonogra\w*|echo)\b/.test(combined)) {
    return "ultrasound";
  }
  if (/\b(?:scintigraph\w*|bone\s+scan)\b/.test(combined)) {
    return "scintigraphy";
  }
  if (/\b(?:mri|magnetic\s+resonance)\b/.test(combined)) {
    return "mri";
  }
  if (/\b(?:ct\s+scan|computed\s+tomograph\w*|cat\s+scan|ct)\b/.test(combined)) {
    return "ct";
  }
  if (/\b(?:ecg|ekg|electrocardiogra\w*)\b/.test(combined)) {
    return "ecg";
  }
  if (/\b(?:fluoroscop\w*|myelogram\w*|angiogra\w*)\b/.test(combined)) {
    return "advanced_imaging";
  }
  return null;
}

function extractSpecificPcrOrSerologyLabel(requestedLabel?: string, userText?: string): string {
  const cleanReq = String(requestedLabel || "").trim();
  if (cleanReq && !/^(?:pcr\s*\/\s*serology|pcr\s*\/\s*microbiology\s+culture|pcr|serology)$/i.test(cleanReq)) {
    return cleanReq;
  }
  const src = `${cleanReq} ${userText ?? ""}`.trim();
  const specificMatch = src.match(
    /\b((?:strangles|streptococcus\s+equi|s\.?\s*equi|ehv(?:\s*-?\s*[145](?:\/[145])?)?|equine\s+(?:herpes\s*virus|influenza|viral\s+arteritis)|influenza|rhodococcus|lawsonia|salmonella|coronavirus|rotavirus|west\s+nile|lyme|borrelia|anaplasma|leptospira|coggins|eia)\s+(?:pcr|serology|elisa|test|swab|assay)|nasopharyngeal\s+swab|nasal\s+swab)\b/i,
  );
  if (specificMatch?.[1]) {
    const phrase = specificMatch[1].trim();
    return phrase.charAt(0).toUpperCase() + phrase.slice(1);
  }
  if (/\bserolog\w*\b/i.test(src) && !/\bpcr\b/i.test(src)) return "Serology";
  if (/\belisa\b/i.test(src)) return "ELISA";
  if (/\bcoggins\b/i.test(src)) return "Coggins test";
  return "PCR";
}

/**
 * Generates clean, educator-agreed default normal findings when a student
 * explicitly requests an unauthored specialised diagnostic test:
 * - Bacteriology / Culture: "No bacteria grown"
 * - Endoscopy / Radiography / Ultrasound / Scintigraphy / MRI / CT / ECG / other advanced modalities: "WNL / no abnormality present"
 * - Biopsy / Histopathology: "WNL / no abnormality present"
 * - FWEC: "50 epg" (ref "< 200 epg")
 * - PCR / Serology: "Negative"
 * - Baermann: "Negative (no larvae detected)"
 */
export function simulateSpecialisedNormalFinding(params: {
  diagKey?: string;
  requestedLabel?: string;
  userText?: string;
}): {
  modality: SpecialisedModalityKey;
  label: string;
  value: string;
  category: string;
  referenceRange?: string;
} | null {
  const { diagKey, requestedLabel, userText } = params;
  let modality: SpecialisedModalityKey | null = null;
  if (diagKey) {
    if (
      diagKey === "bacteriology" ||
      diagKey === "pcr_serology" ||
      diagKey === "fwec" ||
      diagKey === "baermann" ||
      diagKey === "biopsy" ||
      diagKey === "xray" ||
      diagKey === "ultrasound" ||
      diagKey === "endoscopy" ||
      diagKey === "scintigraphy" ||
      diagKey === "mri" ||
      diagKey === "ct" ||
      diagKey === "ecg"
    ) {
      modality = diagKey;
    } else if (diagKey === "pcr_culture") {
      modality = detectSpecialisedModalityKey(requestedLabel || userText || "") ?? "bacteriology";
    }
  }
  if (!modality && requestedLabel) {
    modality = detectSpecialisedModalityKey(requestedLabel);
  }
  if (!modality) return null;

  switch (modality) {
    case "bacteriology":
      return {
        modality,
        label: "Bacteriology",
        value: "No bacteria grown",
        category: "Bacteriology",
      };
    case "pcr_serology":
      return {
        modality,
        label: extractSpecificPcrOrSerologyLabel(requestedLabel, userText),
        value: "Negative",
        category: "PCR / Serology",
      };
    case "fwec":
      return {
        modality,
        label: "Faecal worm egg count",
        value: "50 epg",
        referenceRange: "< 200 epg",
        category: "Faecal Worm Egg Count (FWEC)",
      };
    case "baermann":
      return {
        modality,
        label: "Baermann test",
        value: "Negative (no larvae detected)",
        category: "Baermann Test",
      };
    case "biopsy":
      return {
        modality,
        label: "Biopsy / Histopathology",
        value: "WNL / no abnormality present",
        category: "Biopsy / Histopathology",
      };
    case "xray":
      return {
        modality,
        label: "Radiography",
        value: "WNL / no abnormality present",
        category: "Radiography",
      };
    case "ultrasound":
      return {
        modality,
        label: "Ultrasound",
        value: "WNL / no abnormality present",
        category: "Ultrasound",
      };
    case "endoscopy":
      return {
        modality,
        label: "Endoscopy",
        value: "WNL / no abnormality present",
        category: "Endoscopy",
      };
    case "scintigraphy":
      return {
        modality,
        label: "Scintigraphy",
        value: "WNL / no abnormality present",
        category: "Scintigraphy",
      };
    case "mri":
      return {
        modality,
        label: "MRI",
        value: "WNL / no abnormality present",
        category: "MRI",
      };
    case "ct":
      return {
        modality,
        label: "CT",
        value: "WNL / no abnormality present",
        category: "CT",
      };
    case "ecg":
      return {
        modality,
        label: "ECG",
        value: "WNL / no abnormality present",
        category: "ECG",
      };
    case "advanced_imaging": {
      const cleanTitle = (requestedLabel || "Advanced Imaging").trim();
      const pretty = cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1);
      return {
        modality,
        label: pretty,
        value: "WNL / no abnormality present",
        category: pretty,
      };
    }
  }
}

const FLUID_DIFFERENTIAL_COMPARTMENTS = new Set<LabCompartment>([
  "tracheal_wash",
  "balf",
  "peritoneal_fluid",
  "pleural_fluid",
  "synovial_fluid",
]);

const FLUID_DIFFERENTIAL_CELL_LABEL_RE =
  /\b(?:neutrophils?|lymphocytes?|monocytes?|mononuclear\s+cells?|large\s+mononuclear\s+cells?|macrophages?|mast\s+cells?|eosinophils?|basophils?|epithelial\s+cells?)\b/i;

function parseBoundedPercentRange(rangeText?: string): { min: number; max: number; primary: string } | null {
  if (!rangeText) return null;
  const primary = extractPrimaryRangeClause(rangeText);
  const m = primary.match(/^(\d+(?:\.\d+)?)\s*(?:[–—-]|\bto\b)\s*(\d+(?:\.\d+)?)\s*%$/i);
  if (!m) return null;
  const min = Math.ceil(Number(m[1]));
  const max = Math.floor(Number(m[2]));
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return null;
  return { min, max, primary };
}

/**
 * Ensures simulated cytology differential cell percentages within any fluid
 * compartment (Tracheal Wash, BALF, Peritoneal, Pleural, Synovial) each stay
 * strictly inside their species reference range while summing to exactly 100%.
 * Never modifies authored (non-simulated) rows.
 */
export function reconcileFluidDifferentialPercentagesTo100<
  T extends {
    label: string;
    value: string;
    source: "physical" | "diagnostic";
    category?: string;
    referenceRange?: string;
    simulated?: boolean;
  },
>(items: T[]): void {
  const byCompartment = new Map<LabCompartment, T[]>();
  for (const item of items) {
    if (item.source !== "diagnostic") continue;
    const comp = detectLabCompartment(item.label, item.category);
    if (!FLUID_DIFFERENTIAL_COMPARTMENTS.has(comp)) continue;
    const list = byCompartment.get(comp) ?? [];
    list.push(item);
    byCompartment.set(comp, list);
  }

  for (const compItems of byCompartment.values()) {
    type DiffEntry = { item: T; min: number; max: number; primary: string; value: number };
    const entries: DiffEntry[] = [];
    let hasAuthoredDiff = false;

    for (const item of compItems) {
      if (!FLUID_DIFFERENTIAL_CELL_LABEL_RE.test(item.label)) continue;
      if (!/%/.test(`${item.label} ${item.value} ${item.referenceRange ?? ""}`)) continue;
      if (item.simulated !== true) {
        hasAuthoredDiff = true;
        continue;
      }
      const bounds = parseBoundedPercentRange(item.referenceRange);
      if (!bounds) continue;
      const numMatch = String(item.value || "").match(/^(\d+(?:\.\d+)?)\s*%/);
      const initial = numMatch ? Math.round(Number(numMatch[1])) : Math.round((bounds.min + bounds.max) / 2);
      const clamped = Math.min(bounds.max, Math.max(bounds.min, initial));
      entries.push({ item, min: bounds.min, max: bounds.max, primary: bounds.primary, value: clamped });
    }

    if (hasAuthoredDiff || entries.length < 2) continue;

    const minSum = entries.reduce((acc, e) => acc + e.min, 0);
    const maxSum = entries.reduce((acc, e) => acc + e.max, 0);
    if (minSum > 100 || maxSum < 100) continue;

    let total = entries.reduce((acc, e) => acc + e.value, 0);
    let safety = 0;
    while (total !== 100 && safety < 500) {
      safety += 1;
      if (total < 100) {
        let bestIdx = -1;
        let bestScore = -1;
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          const headroom = e.max - e.value;
          if (headroom <= 0) continue;
          const span = Math.max(1, e.max - e.min);
          const score = headroom / span + headroom * 0.001;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        if (bestIdx === -1) break;
        entries[bestIdx].value += 1;
        total += 1;
      } else {
        let bestIdx = -1;
        let bestScore = -1;
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          const room = e.value - e.min;
          if (room <= 0) continue;
          const span = Math.max(1, e.max - e.min);
          const score = room / span + room * 0.001;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        if (bestIdx === -1) break;
        entries[bestIdx].value -= 1;
        total -= 1;
      }
    }

    for (const e of entries) {
      e.item.value = `${e.value}% (ref ${e.primary})`;
    }
  }
}

const CORE_ELECTROLYTE_ANALYTES = ["Sodium", "Potassium", "Chloride", "Calcium", "Phosphorus", "Magnesium"];
const CORE_BLOOD_GAS_ANALYTES = ["pH (venous)", "pCO2 (venous)", "Lactate", "Bicarbonate"];

const SINGLE_DIAG_KEY_TO_LABELS: Record<string, string[]> = {
  bhb: ["BHB"],
  glucose: ["Glucose"],
  ck: ["CK"],
  ast: ["AST"],
  lactate: ["Lactate"],
  pcv_tpp: ["PCV", "Total Protein"],
  calcium: ["Calcium"],
  creatinine: ["Creatinine"],
  urea: ["BUN"],
  total_protein: ["Total Protein"],
  albumin: ["Albumin"],
  globulin: ["Globulin"],
  fibrinogen: ["Fibrinogen"],
  platelets: ["Platelets"],
  liver_enzymes: ["AST", "GGT", "GLDH", "ALP", "ALT"],
  bilirubin: ["Total Bilirubin"],
  bile_acids: ["Bile Acids"],
  sdma: ["SDMA"],
  saa: ["Serum Amyloid A"],
  troponin: ["Cardiac Troponin I (cTnI)"],
};

/**
 * Resolves explicitly requested findings that were NOT authored in the case record
 * by generating deterministic, clinically realistic normal values within the species
 * nurse's configured reference limits (per `speciesKnowledgeFormatter.ts` rules).
 *
 * Strictly preserves:
 * - Every authored finding verbatim (never overwrites or contradicts case data).
 * - Explicit request boundaries (never introduces unrequested systems or panels).
 * - `remainingNotRecorded` for specialised/imaging/invasive diagnostics without reference ranges.
 */
export function resolveUnrecordedWithNormalSimulation(params: {
  caseId: string;
  speciesKey?: string | null;
  nurse?: NurseReferenceProfile | null;
  userText: string;
  existingItems: ExistingFindingRef[];
  unrecordedLabels: string[];
  requestedPhysKeys: string[];
  requestedDiagKeys: string[];
  isGeneralBloodwork: boolean;
  physAllowed: boolean;
  diagAllowed: boolean;
}): {
  simulatedItems: SimulatedFindingItem[];
  remainingNotRecorded: string[];
} {
  const {
    caseId,
    speciesKey,
    nurse,
    userText,
    existingItems,
    unrecordedLabels,
    requestedPhysKeys,
    requestedDiagKeys,
    isGeneralBloodwork,
    physAllowed,
    diagAllowed,
  } = params;

  const effectiveSpecies = nurse?.speciesKey ?? speciesKey ?? null;
  const vitalRanges = nurse?.vitalReferenceRanges ?? null;
  const labRanges = nurse?.labReferenceRanges ?? null;
  const hasLabRanges = Boolean(labRanges && Object.keys(labRanges).length > 0);

  const simulatedItems: SimulatedFindingItem[] = [];
  const allItems: ExistingFindingRef[] = [...existingItems];
  const remainingNotRecorded: string[] = [];
  const seenNotRecorded = new Set<string>();

  const pushSimulated = (
    label: string,
    value: string,
    source: "physical" | "diagnostic",
    canonKey?: string,
    referenceRange?: string,
    category?: string,
  ) => {
    if (isFindingAlreadyCovered(label, source, allItems, canonKey, category)) return;
    const comp = source === "diagnostic" ? detectLabCompartment(label, category) : "blood";
    const key =
      source === "physical"
        ? `phys:${normalizeKey(label)}`
        : comp !== "blood"
          ? `diag:${comp}:${normalizeKey(stripCompartmentPrefix(label) || label)}`
          : `diag:${normalizeKey(label)}`;
    if (allItems.some((it) => it.key === key)) return;
    const item: SimulatedFindingItem = {
      key,
      label,
      value,
      source,
      ...(category ? { category } : {}),
      ...(referenceRange ? { referenceRange } : {}),
      simulated: true,
    };
    simulatedItems.push(item);
    allItems.push(item);
  };

  const pushUnrecorded = (label: string) => {
    const clean = label.trim();
    const norm = normalizeKey(clean);
    if (!clean || !norm || seenNotRecorded.has(norm)) return;
    seenNotRecorded.add(norm);
    remainingNotRecorded.push(clean);
  };

  const isSpecialisedModalityCovered = (modality: SpecialisedModalityKey): boolean =>
    allItems.some(
      (it) =>
        it.source === "diagnostic" &&
        detectSpecialisedModalityKey(it.label, it.category) === modality,
    );

  const extraDiagKeysFromUnrecorded = new Set<string>();

  // 1. Resolve explicit unrecorded labels (from Layer 2 semantic matcher OR Layer 1 deterministic)
  for (const rawLabel of unrecordedLabels) {
    const clean = String(rawLabel || "").trim();
    if (!clean) continue;

    // Specialised diagnostic modalities (imaging, endoscopy, biopsy, bacteriology, PCR,
    // FWEC, Baermann, TW, BAL) deliver clean normal defaults when diagnostics are unlocked
    // and no authored result (including Deferred) already exists for that modality.
    if (NON_SIMULATABLE_DIAGNOSTIC_RE.test(clean)) {
      if (diagAllowed) {
        const comp = detectLabCompartment(clean);
        if (comp === "tracheal_wash") {
          extraDiagKeysFromUnrecorded.add("tracheal_wash");
          continue;
        }
        if (comp === "balf") {
          extraDiagKeysFromUnrecorded.add("bal");
          continue;
        }
        if (comp === "peritoneal_fluid") {
          extraDiagKeysFromUnrecorded.add("peritoneal_fluid");
          continue;
        }
        if (comp === "pleural_fluid") {
          extraDiagKeysFromUnrecorded.add("pleural_fluid");
          continue;
        }
        if (comp === "synovial_fluid") {
          extraDiagKeysFromUnrecorded.add("synovial_fluid");
          continue;
        }
        if (comp === "csf") {
          extraDiagKeysFromUnrecorded.add("csf");
          continue;
        }
        const spec = simulateSpecialisedNormalFinding({ requestedLabel: clean, userText });
        if (spec) {
          if (!isSpecialisedModalityCovered(spec.modality)) {
            pushSimulated(spec.label, spec.value, "diagnostic", undefined, spec.referenceRange, spec.category);
          }
          continue;
        }
      }
      pushUnrecorded(clean);
      continue;
    }

    const physCanon = inferPhysicalCanonicalKey(clean);
    if (physAllowed && (physCanon || findMatchingReferenceEntry(clean, vitalRanges))) {
      if (isFindingAlreadyCovered(clean, "physical", allItems, physCanon ?? undefined)) {
        continue;
      }
      const sim = simulatePhysicalNormalFinding({
        canonKey: physCanon ?? undefined,
        requestedLabel: clean,
        caseId,
        speciesKey: effectiveSpecies,
        vitalReferenceRanges: vitalRanges,
      });
      if (sim) {
        pushSimulated(sim.label, sim.value, "physical", physCanon ?? undefined, sim.referenceRange);
        continue;
      }
    }

    if (diagAllowed && hasLabRanges) {
      if (isFindingAlreadyCovered(clean, "diagnostic", allItems)) {
        continue;
      }
      const simLab = simulateLabNormalFinding({
        requestedLabel: clean,
        caseId,
        labReferenceRanges: labRanges,
      });
      if (simLab) {
        pushSimulated(simLab.label, simLab.value, "diagnostic", undefined, simLab.referenceRange);
        continue;
      }
    }

    // Universal within-normal-limits fallback for any other explicitly requested
    // routine physical examination maneuver (never invent species-specific numeric
    // HR/RR/Temp/BP when no species range exists, and keep genuinely unrecognized
    // custom diagnostic IDs transparently in notRecorded).
    const isCoreNumericVital =
      physCanon === "heart_rate" ||
      physCanon === "respiratory_rate" ||
      physCanon === "temperature" ||
      physCanon === "blood_pressure";
    const looksLikePhysicalCheck =
      Boolean(physCanon) ||
      /\b(?:palpat\w*|auscultat\w*|percuss\w*|reflex\w*|score\w*|turgor|tone|colou?r|refill|sounds?|effort|discharge|gait|lameness|hoof|hooves|eyes?|ears?|aural|mouth|oral|coat|skin|nodes?|glands?|throat|laryn\w*|neck|joints?|limbs?|udder|tail|posture|appetite|attitude|weight|mucosa\w*|pupils?|cornea\w*|sclera\w*|conjunctiv\w*|teeth|tooth|swallow\w*|withers|back\s+exam\w*|spine|mammary|vulva|prepuce|scrot\w*|testic\w*)\b/i.test(
        clean,
      );

    if (physAllowed && looksLikePhysicalCheck && !isCoreNumericVital) {
      pushSimulated(clean, "Within normal limits (no abnormalities detected)", "physical", physCanon ?? undefined);
      continue;
    }

    // If neither physical baseline, species lab range, nor recognised specialised modality matched,
    // keep transparently in notRecorded.
    pushUnrecorded(clean);
  }

  // 2. Physical canonical keys check:
  //    - For TPR / vital signs requests ("TPR", "vitals", "vital signs", "basic/physical parameters"),
  //      fill missing core vitals (`temperature`, `heart_rate`, `respiratory_rate`, `pulse`).
  //    - ALWAYS ALSO simulate every other explicitly requested physical canonical key
  //      (NEVER skip via `else if` — students routinely list "TPR, mucous membranes, CRT,
  //      lymph nodes, auscultation, gut sounds" in the same request or across turns of a stage!).
  const isTprRequest = /\b(?:tpr|t\s*\.?\s*p\s*\.?\s*r\.?|tbr|tea\s+pea\s+are)\b/i.test(userText);
  const isGroupVitals =
    isTprRequest ||
    /\b(?:vitals?|vital\s+signs?|(?:physical|basic|baseline|clinical|general)\s+(?:parameters|signs|vitals|observations)|\bobs\b)\b/i.test(
      userText,
    );
  const isBareFullExam =
    /^\s*(?:(?:full|complete|entire|whole|all|general)\s+)?(?:physical\s+|clinical\s+)?exam(?:ination)?\s*[.!?]*$/i.test(
      userText,
    );
  const explicitBpRequested = /\b(?:blood\s+pressure|mean\s+arterial\s+pressure|\bmap\b|\bbp\b)\b/i.test(userText);

  if (physAllowed && isGroupVitals) {
    const coreVitalKeys = ["temperature", "heart_rate", "respiratory_rate", "pulse"];
    for (const coreKey of coreVitalKeys) {
      if (isFindingAlreadyCovered(PHYSICAL_DISPLAY_LABELS[coreKey], "physical", allItems, coreKey)) {
        continue;
      }
      const sim = simulatePhysicalNormalFinding({
        canonKey: coreKey,
        requestedLabel: PHYSICAL_DISPLAY_LABELS[coreKey],
        caseId,
        speciesKey: effectiveSpecies,
        vitalReferenceRanges: vitalRanges,
      });
      if (sim) pushSimulated(sim.label, sim.value, "physical", coreKey, sim.referenceRange);
    }
  }

  if (physAllowed && !isBareFullExam && requestedPhysKeys.length > 0) {
    const hasSpecificAuscultation = requestedPhysKeys.some(
      (k) =>
        k === "thoracic_auscultation" ||
        k === "cardiac_auscultation" ||
        k === "tracheal_auscultation" ||
        k === "rebreathing",
    );
    const expandedKeys: string[] = [];
    for (const pk of requestedPhysKeys) {
      if (pk === "blood_pressure" && !explicitBpRequested) continue;
      if (pk === "auscultation") {
        if (!hasSpecificAuscultation) {
          expandedKeys.push("thoracic_auscultation", "cardiac_auscultation");
        }
        continue;
      }
      expandedKeys.push(pk);
    }
    const seenExp = new Set<string>();
    for (const pk of expandedKeys) {
      if (seenExp.has(pk)) continue;
      seenExp.add(pk);
      const displayLabel = PHYSICAL_DISPLAY_LABELS[pk];
      if (!displayLabel) continue;
      if (isFindingAlreadyCovered(displayLabel, "physical", allItems, pk)) continue;
      const sim = simulatePhysicalNormalFinding({
        canonKey: pk,
        requestedLabel: displayLabel,
        caseId,
        speciesKey: effectiveSpecies,
        vitalReferenceRanges: vitalRanges,
      });
      if (sim) pushSimulated(sim.label, sim.value, "physical", pk, sim.referenceRange);
    }
  } else if (physAllowed && isBareFullExam) {
    // If the student only asked for a bare "full physical exam" and the case omitted
    // core baseline parameters, supply core vitals + MM + CRT so the panel is never empty.
    for (const coreKey of [
      "temperature",
      "heart_rate",
      "pulse",
      "respiratory_rate",
      "mucous_membranes",
      "capillary_refill_time",
    ]) {
      if (isFindingAlreadyCovered(PHYSICAL_DISPLAY_LABELS[coreKey], "physical", allItems, coreKey)) {
        continue;
      }
      const sim = simulatePhysicalNormalFinding({
        canonKey: coreKey,
        requestedLabel: PHYSICAL_DISPLAY_LABELS[coreKey],
        caseId,
        speciesKey: effectiveSpecies,
        vitalReferenceRanges: vitalRanges,
      });
      if (sim) pushSimulated(sim.label, sim.value, "physical", coreKey, sim.referenceRange);
    }
  }

  // 3. Explicit diagnostic analyte, panel, airway/fluid cytology, and specialised modality defaults
  if (diagAllowed) {
    const diagKeys = new Set([...requestedDiagKeys, ...extraDiagKeysFromUnrecorded]);
    if (isGeneralBloodwork) {
      diagKeys.add("cbc");
      diagKeys.add("chem");
    }

    const bundleSource =
      nurse?.bundledTests && Object.keys(nurse.bundledTests).length > 0
        ? nurse.bundledTests
        : getDefaultBundledTests();
    const bundleSets = getPanelAnalytesFromBundles(bundleSource);

    for (const dk of diagKeys) {
      // Unauthored specialised modalities (Bacteriology, PCR/Serology, FWEC, Baermann,
      // Biopsy, Radiography, Ultrasound, Endoscopy, Scintigraphy, MRI, CT, ECG)
      const specialised = simulateSpecialisedNormalFinding({ diagKey: dk, userText });
      if (specialised) {
        if (!isSpecialisedModalityCovered(specialised.modality)) {
          pushSimulated(
            specialised.label,
            specialised.value,
            "diagnostic",
            undefined,
            specialised.referenceRange,
            specialised.category,
          );
        }
        continue;
      }

      // Single-analyte diagnostic keys (e.g. fibrinogen, saa, albumin, glucose, ck, urea)
      if (hasLabRanges && dk === "pcv_tpp") {
        const wantsPcv = /\b(?:pcv|hct|ha?ematocrit|packed\s+cell\s+volume)\b/i.test(userText);
        const wantsTp = /\b(?:tpp|total\s+(?:plasma\s+)?protein|\btp\b)\b/i.test(userText);
        const targets = [
          ...(wantsPcv ? ["PCV"] : []),
          ...(wantsTp ? ["Total Protein"] : []),
        ];
        for (const sl of targets) {
          if (isFindingAlreadyCovered(sl, "diagnostic", allItems)) continue;
          const sim = simulateLabNormalFinding({ requestedLabel: sl, caseId, labReferenceRanges: labRanges });
          if (sim) pushSimulated(sim.label, sim.value, "diagnostic", undefined, sim.referenceRange);
        }
        continue;
      }

      if (hasLabRanges && dk === "liver_enzymes") {
        const wantsWholeLiver = /\b(?:liver\s+(?:enzymes?|panel|function|profile)|hepatic\s+(?:enzymes?|panel))\b/i.test(userText);
        const targets = wantsWholeLiver
          ? ["AST", "GGT", "GLDH", "ALP", "ALT", "SDH"]
          : [
              ...(/\bast\b/i.test(userText) ? ["AST"] : []),
              ...(/\bggt\b/i.test(userText) ? ["GGT"] : []),
              ...(/\bgldh\b/i.test(userText) ? ["GLDH"] : []),
              ...(/\balp\b/i.test(userText) ? ["ALP"] : []),
              ...(/\balt\b/i.test(userText) ? ["ALT"] : []),
              ...(/\bsdh\b/i.test(userText) ? ["SDH"] : []),
            ];
        for (const sl of targets) {
          if (isFindingAlreadyCovered(sl, "diagnostic", allItems)) continue;
          const sim = simulateLabNormalFinding({ requestedLabel: sl, caseId, labReferenceRanges: labRanges });
          if (sim) pushSimulated(sim.label, sim.value, "diagnostic", undefined, sim.referenceRange);
        }
        continue;
      }

      if (hasLabRanges && dk === "electrolytes") {
        const wantsWholeLytes = /\b(?:electrolytes?|lytes)\b/i.test(userText);
        const targets = wantsWholeLytes
          ? CORE_ELECTROLYTE_ANALYTES
          : [
              ...(/\b(?:sodium|na)\b/i.test(userText) ? ["Sodium"] : []),
              ...(/\b(?:potassium|k)\b/i.test(userText) ? ["Potassium"] : []),
              ...(/\b(?:chloride|cl)\b/i.test(userText) ? ["Chloride"] : []),
            ];
        for (const sl of targets) {
          if (isFindingAlreadyCovered(sl, "diagnostic", allItems)) continue;
          const sim = simulateLabNormalFinding({ requestedLabel: sl, caseId, labReferenceRanges: labRanges });
          if (sim) pushSimulated(sim.label, sim.value, "diagnostic", undefined, sim.referenceRange);
        }
        continue;
      }

      const singleLabels = SINGLE_DIAG_KEY_TO_LABELS[dk];
      if (singleLabels) {
        if (!hasLabRanges) continue;
        for (const sl of singleLabels) {
          if (isFindingAlreadyCovered(sl, "diagnostic", allItems)) continue;
          const sim = simulateLabNormalFinding({
            requestedLabel: sl,
            caseId,
            labReferenceRanges: labRanges,
          });
          if (sim) pushSimulated(sim.label, sim.value, "diagnostic", undefined, sim.referenceRange);
        }
        continue;
      }

      // Panel diagnostic keys (e.g. cbc, chem, electrolytes, blood_gas, tracheal_wash, bal, fluid panels)
      const bundleName = DIAG_KEY_TO_BUNDLE_NAME[dk];
      if (!bundleName) continue;

      const isAirwayCytologyBundle =
        bundleName === "tracheal_wash" || bundleName === "bronchoalveolar_lavage";
      if (!hasLabRanges && !isAirwayCytologyBundle) continue;

      // Never append fake normal airway cytology rows onto an already-authored TW or BAL card
      if (isAirwayCytologyBundle) {
        const targetComp: LabCompartment = bundleName === "tracheal_wash" ? "tracheal_wash" : "balf";
        const hasAuthoredInComp = existingItems.some(
          (it) =>
            it.source === "diagnostic" &&
            detectLabCompartment(it.label, it.category) === targetComp,
        );
        if (hasAuthoredInComp) continue;
      }

      // Skip expanding a panel if an authored summary line explicitly marks the entire panel WNL
      const hasWholePanelWnl = existingItems.some((it) => {
        if (it.source !== "diagnostic") return false;
        const normLbl = normalizeKey(it.label);
        const matchesPanelLabel =
          (dk === "cbc" && (normLbl === "cbc" || normLbl === "hematology" || normLbl === "complete blood count")) ||
          (dk === "chem" && (normLbl === "biochemistry" || normLbl === "chemistry" || normLbl === "serum biochemistry"));
        return matchesPanelLabel && /^(?:wnl|within normal limits|normal|unremarkable)\b/i.test(it.value.trim());
      });
      if (hasWholePanelWnl) continue;

      let candidateAnalytes: string[] = [];
      if (bundleName === "electrolytes") {
        candidateAnalytes = CORE_ELECTROLYTE_ANALYTES;
      } else if (bundleName === "blood_gas") {
        candidateAnalytes = CORE_BLOOD_GAS_ANALYTES;
      } else {
        const set = bundleSets[bundleName];
        if (set) candidateAnalytes = Array.from(set);
      }

      const bundleCategory =
        bundleName === "urinalysis"
          ? "Urinalysis"
          : bundleName === "coagulation"
            ? "Coagulation"
            : bundleName === "blood_gas"
              ? "VBG"
              : bundleName === "tracheal_wash"
                ? "Tracheal Wash"
                : bundleName === "bronchoalveolar_lavage"
                  ? "Bronchoalveolar Lavage (BAL)"
                  : bundleName === "peritoneal_fluid"
                    ? "Peritoneal Fluid"
                    : bundleName === "pleural_fluid"
                      ? "Pleural Fluid"
                      : bundleName === "synovial_fluid"
                        ? "Synovial Fluid"
                        : bundleName === "cerebrospinal_fluid"
                          ? "CSF"
                          : undefined;

      const effectiveRangesForBundle =
        isAirwayCytologyBundle &&
        (!hasLabRanges ||
          !Object.keys(labRanges ?? {}).some(
            (k) =>
              detectLabCompartment(k) ===
              (bundleName === "tracheal_wash" ? "tracheal_wash" : "balf"),
          ))
          ? FALLBACK_AIRWAY_CYTOLOGY_RANGES[bundleName]
          : labRanges;

      for (const analyte of candidateAnalytes) {
        if (isFindingAlreadyCovered(analyte, "diagnostic", allItems, undefined, bundleCategory)) continue;
        const sim = simulateLabNormalFinding({
          requestedLabel: analyte,
          caseId,
          labReferenceRanges: effectiveRangesForBundle,
          contextCategory: bundleCategory,
        });
        if (sim) {
          pushSimulated(sim.label, sim.value, "diagnostic", undefined, sim.referenceRange, bundleCategory);
        }
      }
    }
  }

  // Ensure simulated fluid/airway cytology differential percentages stay inside their
  // species reference ranges AND add up to exactly 100%.
  reconcileFluidDifferentialPercentagesTo100(simulatedItems);

  // Drop any unrecorded notice whose analyte, fluid compartment, or specialised modality
  // was resolved into `allItems`.
  const resolvedCompartments = new Set<LabCompartment>(
    allItems
      .filter((it) => it.source === "diagnostic")
      .map((it) => detectLabCompartment(it.label, it.category)),
  );
  const resolvedModalities = new Set<SpecialisedModalityKey>(
    allItems
      .filter((it) => it.source === "diagnostic")
      .map((it) => detectSpecialisedModalityKey(it.label, it.category))
      .filter((m): m is SpecialisedModalityKey => m !== null),
  );
  const filteredNotRecorded = remainingNotRecorded.filter((lbl) => {
    const mod = detectSpecialisedModalityKey(lbl);
    if (mod && resolvedModalities.has(mod)) return false;
    const comp = detectLabCompartment(lbl);
    if (comp !== "blood" && comp !== "imaging" && comp !== "microbiology" && resolvedCompartments.has(comp)) {
      return false;
    }
    if (isFindingAlreadyCovered(lbl, "diagnostic", allItems)) return false;
    return true;
  });

  return { simulatedItems, remainingNotRecorded: filteredNotRecorded };
}

export type AuthorLabOverride = {
  /** Present only when the value was generated from an author instruction. */
  direction?: Parameters<typeof simulateRelativeValueFromRange>[1];
  /** Canonical lab display label (e.g. "Neutrophils", "Monocytes"). */
  label: string;
  /** Formatted value (e.g. "9.63 × 10⁹/L" or "0.7 × 10⁹/L"). */
  value: string;
  referenceRange?: string;
  /** True only when the author explicitly asked for a normal/within-range baseline. */
  isNormalDirective: boolean;
  /** Canonical alias group key for deduplication / precedence overrides. */
  aliasKey: string;
};

const CANONICAL_ANALYTE_DISPLAY: Record<string, string> = {
  wbc: "WBC",
  rbc: "RBC",
  pcv: "PCV",
  hemoglobin: "Haemoglobin",
  mcv: "MCV",
  mch: "MCH",
  mchc: "MCHC",
  platelets: "Platelets",
  neutrophils: "Neutrophils",
  lymphocytes: "Lymphocytes",
  monocytes: "Monocytes",
  eosinophils: "Eosinophils",
  basophils: "Basophils",
  fibrinogen: "Fibrinogen",
  "total protein": "Total Protein",
  albumin: "Albumin",
  globulin: "Globulin",
  glucose: "Glucose",
  bun: "BUN",
  creatinine: "Creatinine",
  sdma: "SDMA",
  ast: "AST",
  ggt: "GGT",
  gldh: "GLDH",
  alp: "ALP",
  alt: "ALT",
  sdh: "SDH",
  ldh: "LDH",
  ck: "CK",
  "total bilirubin": "Total Bilirubin",
  "bile acids": "Bile Acids",
  calcium: "Calcium",
  phosphorus: "Phosphorus",
  magnesium: "Magnesium",
  sodium: "Sodium",
  potassium: "Potassium",
  chloride: "Chloride",
  triglycerides: "Triglycerides",
  nefa: "NEFA",
  bhb: "BHB",
  lactate: "Lactate",
  "serum amyloid a": "Serum Amyloid A",
  bicarbonate: "Bicarbonate",
  usg: "USG",
};

const EXTRA_DIRECTIVE_ALIASES: Array<{ alias: string; canonical: string; display: string }> = [
  { alias: "band neutrophils", canonical: "band neutrophils", display: "Band Neutrophils" },
  { alias: "bands", canonical: "band neutrophils", display: "Band Neutrophils" },
  { alias: "segmented neutrophils", canonical: "neutrophils", display: "Neutrophils" },
  { alias: "neutrophil count", canonical: "neutrophils", display: "Neutrophils" },
  { alias: "neutrophils", canonical: "neutrophils", display: "Neutrophils" },
  { alias: "neutrophil", canonical: "neutrophils", display: "Neutrophils" },
  { alias: "lymphocyte count", canonical: "lymphocytes", display: "Lymphocytes" },
  { alias: "lymphocytes", canonical: "lymphocytes", display: "Lymphocytes" },
  { alias: "lymphocyte", canonical: "lymphocytes", display: "Lymphocytes" },
  { alias: "monocyte count", canonical: "monocytes", display: "Monocytes" },
  { alias: "monocytes", canonical: "monocytes", display: "Monocytes" },
  { alias: "monocyte", canonical: "monocytes", display: "Monocytes" },
  { alias: "eosinophil count", canonical: "eosinophils", display: "Eosinophils" },
  { alias: "eosinophils", canonical: "eosinophils", display: "Eosinophils" },
  { alias: "eosinophil", canonical: "eosinophils", display: "Eosinophils" },
  { alias: "basophil count", canonical: "basophils", display: "Basophils" },
  { alias: "basophils", canonical: "basophils", display: "Basophils" },
  { alias: "basophil", canonical: "basophils", display: "Basophils" },
  { alias: "platelet count", canonical: "platelets", display: "Platelets" },
  { alias: "direct bilirubin", canonical: "direct bilirubin", display: "Direct Bilirubin" },
  { alias: "cholesterol", canonical: "cholesterol", display: "Cholesterol" },
  { alias: "troponin i", canonical: "troponin i", display: "Troponin I" },
  { alias: "troponin", canonical: "troponin i", display: "Troponin I" },
  { alias: "a g ratio", canonical: "a g ratio", display: "A:G Ratio" },
  { alias: "albumin globulin ratio", canonical: "a g ratio", display: "A:G Ratio" },
];

const SORTED_DIRECTIVE_ALIASES: Array<{ alias: string; canonical: string; display: string }> = (() => {
  const map = new Map<string, { alias: string; canonical: string; display: string }>();
  for (const item of EXTRA_DIRECTIVE_ALIASES) {
    map.set(item.alias, item);
  }
  for (const group of LAB_ALIAS_GROUPS) {
    const canonical = normalizeKey(group[0]);
    const display = CANONICAL_ANALYTE_DISPLAY[canonical] ?? group[0];
    for (const term of group) {
      const norm = normalizeKey(term);
      // Avoid ultra-short 1-letter symbols ("p", "k") causing false hits in prose directives
      if (norm.length < 2) continue;
      if (!map.has(norm)) {
        map.set(norm, { alias: norm, canonical, display });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => b.alias.length - a.alias.length);
})();

export function extractUnitFromRange(rangeText: string | undefined): string {
  if (!rangeText) return "";
  const primary = extractPrimaryRangeClause(rangeText);
  const m =
    primary.match(/^[+-]?\d+(?:\.\d+)?\s*(?:[–—-]|\bto\b)\s*[+-]?\d+(?:\.\d+)?\s*(.*)$/i) ??
    primary.match(/^(?:<|≤|<=|>|≥|>=)\s*\d+(?:\.\d+)?\s*(.*)$/);
  return m?.[1]?.trim() ?? "";
}

/**
 * Generates a deterministic value shifted cleanly relative to a reference range
 * for educator directives such as "monocytes just above it", "mildly elevated",
 * "markedly increased", "slightly below range", or "within the selected interval".
 */
export function simulateRelativeValueFromRange(
  rangeText: string,
  direction: "normal" | "slightly_above" | "above" | "slightly_below" | "below",
  seed: string,
): string {
  const primary = extractPrimaryRangeClause(rangeText);
  if (!primary) return "";
  if (direction === "normal") {
    return simulateValueFromReferenceRange(rangeText, seed).replace(/\s*\(ref\s+[^)]+\)\s*$/i, "").trim();
  }

  const u = deterministicUnitFloat(seed);
  const bounded = primary.match(
    /^([+-]?\d+(?:\.\d+)?)\s*(?:[–—-]|\bto\b)\s*([+-]?\d+(?:\.\d+)?)(.*)$/i,
  );
  if (bounded) {
    const minStr = bounded[1];
    const maxStr = bounded[2];
    const unitRaw = bounded[3].trim();
    const min = Number(minStr);
    const max = Number(maxStr);
    if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
      const span = max - min;
      let decimals = Math.max(countDecimals(minStr), countDecimals(maxStr));
      if (decimals === 0 && span <= 4 && max <= 12) decimals = 1;
      const step = Math.pow(10, -decimals);
      let target: number;
      if (direction === "slightly_above") {
        target = Math.max(max + step, max + span * (0.1 + 0.08 * u));
      } else if (direction === "above") {
        target = Math.max(max + 2 * step, max + span * (0.28 + 0.18 * u));
      } else if (direction === "slightly_below") {
        target = Math.max(0, Math.min(min - step, min - span * (0.1 + 0.08 * u)));
      } else {
        target = Math.max(0, Math.min(min - 2 * step, min - span * (0.28 + 0.18 * u)));
      }
      const rounded = Number(target.toFixed(decimals));
      // Guarantee strict inequality outside the reference bound after rounding
      const finalNum =
        direction === "slightly_above" || direction === "above"
          ? rounded <= max
            ? Number((max + step).toFixed(decimals))
            : rounded
          : min > 0 && rounded >= min
            ? Math.max(0, Number((min - step).toFixed(decimals)))
            : rounded;
      const formattedNum = decimals > 0 ? finalNum.toFixed(decimals) : String(Math.round(finalNum));
      const needsSpace = unitRaw.length > 0 && !unitRaw.startsWith("%") && !unitRaw.startsWith("°");
      return unitRaw ? `${formattedNum}${needsSpace ? " " : ""}${unitRaw}` : formattedNum;
    }
  }

  const upper = primary.match(/^(?:<|≤|<=)\s*(\d+(?:\.\d+)?)(.*)$/);
  if (upper && (direction === "slightly_above" || direction === "above")) {
    const maxStr = upper[1];
    const unitRaw = upper[2].trim();
    const max = Number(maxStr);
    if (Number.isFinite(max) && max > 0) {
      let decimals = countDecimals(maxStr);
      if (decimals === 0 && max <= 5) decimals = 1;
      const step = Math.pow(10, -decimals);
      const mult = direction === "slightly_above" ? 1.15 + 0.1 * u : 1.5 + 0.35 * u;
      const rounded = Math.max(max + step, Number((max * mult).toFixed(decimals)));
      const formattedNum = decimals > 0 ? rounded.toFixed(decimals) : String(Math.round(rounded));
      const needsSpace = unitRaw.length > 0 && !unitRaw.startsWith("%") && !unitRaw.startsWith("°");
      return unitRaw ? `${formattedNum}${needsSpace ? " " : ""}${unitRaw}` : formattedNum;
    }
  }

  return "";
}

/** Resolve a value relative to the lab limit before any numeric measurement parser sees the percentage. */
export function resolveBloodDirective(value: string, range: string | undefined, seed: string): string | undefined {
  const text = value.trim();
  const relative = text.match(/^(?:(?:approximately|approx\.?|about|around|roughly|~|≈)\s*)?(\d+(?:\.\d+)?)\s*(?:%|percent)\s*(?:above|higher than|over)\s+(?:the\s+)?(?:upper\s+(?:(?:limit|end)\s+of\s+(?:the\s+)?)?)?(?:reference\s*(?:range|interval|limit)?|normal(?: range| limits?)?|ri|uln|limit)\b/i);
  if (relative) {
    const bounds = extractPrimaryRangeClause(range ?? "").match(/^(?:(\d+(?:\.\d+)?)\s*(?:[–—-]|to)\s*|(?:<=?|≤)\s*)(\d+(?:\.\d+)?)/i);
    if (!bounds || (bounds[1] && Number(bounds[1]) >= Number(bounds[2]))) return "Above reference interval";
    const result = Number(bounds[2]) * (1 + Number(relative[1]) / 100);
    return [Number(result.toPrecision(12)), extractUnitFromRange(range)].filter(part => part !== "").join(" ");
  }
  if (range && /^(?:wnl|normal|within (?:the )?(?:normal|reference|selected) (?:range|interval|limits?))[.]?$/i.test(text)) {
    return simulateRelativeValueFromRange(range, "normal", seed) || undefined;
  }
  return undefined;
}

export function expandLeukogram(line: string): string[] {
  // Require a whole positive assertion. Never interpret "no", "possible",
  // history or teaching prompts as a patient finding.
  const terms = line.trim().replace(/^[-*•]\s*/, "")
    .replace(/^(?:leu[ck]ogram|differential|ha?ematology|cbc)\s*:\s*/i, "")
    .replace(/\.$/, "").split(/\s*(?:,\s*(?:and\s+)?|\band\b|&)\s*/i);
  const names: Record<string, string> = {
    neutrophilia: "Neutrophils", neutropenia: "Neutrophils",
    lymphopenia: "Lymphocytes", lymphocytopenia: "Lymphocytes", lymphocytosis: "Lymphocytes",
    leukopenia: "WBC", leukocytosis: "WBC", thrombocytopenia: "Platelets",
    thrombocytosis: "Platelets", eosinophilia: "Eosinophils", monocytosis: "Monocytes",
  };
  const expanded: string[] = [];
  let mild = false;
  for (const term of terms) {
    const match = term.toLowerCase().replace(/paenia/g, "penia").replace("leuc", "leuk")
      .match(/^(?:(mild|slight|moderate|marked|severe)\s+)?([a-z]+)$/);
    if (!match || !Object.hasOwn(names, match[2])) return [line];
    if (match[1]) mild = /mild|slight/.test(match[1]);
    expanded.push(names[match[2]] + (mild ? " slightly " : " ") +
      (match[2].endsWith("penia") ? "below" : "above") + " the reference range");
  }
  return expanded;
}

/**
 * Parses explicit no-colon and semicolon/prose laboratory overrides AND relative
 * range directives from educator instructions, stage prompts, `diagnostic_findings`,
 * or `details`, e.g.:
 *   "Haematology\nneutrophils 9.63 × 10⁹/L; lymphocytes within the selected interval;
 *    monocytes just above it; eosinophils within range. summ of these should give WBC value"
 *
 * Strictly ignores reference-range pairs (e.g. "Neutrophils 2.3–7.5 × 10⁹/L") so
 * template ranges are never mistaken for measured patient results.
 */
export function parseAuthorLabDirectives(params: {
  text: string;
  caseId: string;
  labReferenceRanges?: Record<string, string> | null;
}): AuthorLabOverride[] {
  const { text, caseId, labReferenceRanges } = params;
  if (!text || typeof text !== "string") return [];

  // Split on newlines, semicolons, sentence-ending periods (never splitting decimals
  // like "9.63"), and commas/conjunctions that introduce a new analyte clause.
  const rawClauses = text
    .replace(/\*\*/g, "")
    .split(/\r?\n|;|(?<!\d)\.(?:\s+|$)|,\s+(?=(?:and\s+)?(?:the\s+)?(?:wbc|rbc|pcv|hct|ha?emoglobin|hb|hgb|mcv|mch|mchc|rdw|platelet|plt|neutrophil|band\s+neutrophil|lymphocyte|monocyte|eosinophil|basophil|fibrinogen|total\s+protein|albumin|globulin|a\s*[:/]\s*g\s*ratio|glucose|urea|bun|creatinine|sdma|ast|ggt|gldh|alp|alt|sdh|ldh|ck|bilirubin|bile\s+acids?|calcium|phosphorus|phosphate|magnesium|sodium|potassium|chloride|cholesterol|triglyceride|lactate|saa|serum\s+amyloid|bicarbonate)\b)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const results = new Map<string, AuthorLabOverride>();
  let currentSectionCompartment: LabCompartment | "non_clinical" = "blood";

  const NON_CLINICAL_SECTION_HEADING_RE =
    /^(?:#+\s*)?(?:references?|bibliography|further\s+reading|recommended\s+reading|reading\s+list|sources?|evidence\s+(?:base|table)|guidance|clinical\s+guidance|guidelines?|teaching\s+notes?|educator\s+notes?|facilitator\s+notes?|tutor\s+notes?|learning\s+objectives?|discussion\s+questions|case\s+(?:design|metadata)|image\s+(?:provenance|notes?|validation|credits?)|specimen\s+(?:provenance|notes?)|provenance|acknowledgements?|appendix)\b/i;

  const BLOOD_SECTION_HEADING_RE =
    /^(?:#+\s*|[-*•]\s*|\d+(?:\.\d+)*[.)]?\s*)?(?:ha?ematolog\w*|cbc|complete\s+blood\s+count|hemogram|biochem\w*|serum\s+biochem\w*|serum\s+chem\w*|blood\s*work|blood\s+results?|blood\s+gas|coagulat\w*|electrolytes?)(?:\s*(?:\([^)]{1,30}\)|(?:&|and|\/)\s*(?:biochem\w*|ha?ematolog\w*|cbc|electrolytes?)|results?|panel|profile|day\s*\d+|#\d+|[—–-]\s*[^:]{1,40}))*\s*:?$/i;

  const LEUKOCYTE_ABSOLUTE_ONLY_KEYS = new Set([
    "neutrophils",
    "lymphocytes",
    "monocytes",
    "eosinophils",
    "basophils",
  ]);

  for (const rawClause of rawClauses.flatMap(expandLeukogram)) {
    if (rawClause.includes("|") || rawClause.includes("?")) continue;

    const bareHeading = rawClause.replace(/^[-*•\d.)]+\s*/, "").trim();
    if (bareHeading.length <= 90) {
      if (NON_CLINICAL_SECTION_HEADING_RE.test(bareHeading)) {
        currentSectionCompartment = "non_clinical";
        continue;
      }
      if (BLOOD_SECTION_HEADING_RE.test(bareHeading)) {
        currentSectionCompartment = "blood";
        continue;
      }
      // Track standalone non-blood section headings (e.g. "Tracheal wash cytology:", "BALF:", "Peritoneal fluid:")
      if (!bareHeading.includes(":") || /:\s*$/.test(bareHeading)) {
        const headingComp = detectLabCompartment(bareHeading);
        if (NON_BLOOD_FLUID_COMPARTMENTS.has(headingComp)) {
          currentSectionCompartment = headingComp;
          continue;
        }
      }
    }

    // Reset back to blood if an inline clause explicitly opens with "Haematology:" / "Biochemistry:"
    if (
      /^(?:[-*•\d.)]+\s*)?(?:ha?ematology|cbc|complete\s+blood\s+count|biochemistry|serum\s+biochemistry|blood\s*work)\s*[:–—-]/i.test(
        rawClause,
      )
    ) {
      currentSectionCompartment = "blood";
    }

    if (currentSectionCompartment !== "blood") continue;

    // Skip any single clause that explicitly references a non-blood fluid / parasitology compartment
    if (NON_BLOOD_FLUID_COMPARTMENTS.has(detectLabCompartment(rawClause))) {
      continue;
    }

    // Strip leading bullets, panel labels, and conversational educator lead-ins
    // (e.g. "make sure monocytes are slightly above the reference range",
    // "also keep the monocytes slightly above range", "with monocytes just above it").
    const clause = rawClause
      .replace(/^[-*•\d.)]+\s*/, "")
      .replace(/^(?:ha?ematology|cbc|complete\s+blood\s+count|biochemistry|serum\s+biochemistry|blood\s*work|differential(?:\s+count)?)\s*(?:[:–—-]\s*|\s+(?=(?:wbc|rbc|pcv|hb|hgb|neutrophil|lymphocyte|monocyte|eosinophil|basophil|platelet|fibrinogen|ast|ggt|alb|globulin|total\s+protein|glucose|urea|bun|creatinine|saa)\b))/i, "")
      .replace(/^(?:(?:and|also|but|while|with|however|note\s+that|please|make\s+sure(?:\s+that)?|ensure(?:\s+that)?|keep|set|have|i\s+(?:want|would\s+like))\s+)+/i, "")
      .replace(/^(?:the|their|patient'?s|horse'?s|its)\s+/i, "")
      .replace(/^([a-z ]+?)\s+\([A-Z]{2,6}\)(?=\s*[:=])/i, "$1")
      .trim();
    if (!clause || clause.length > 200) continue;

    // Skip reference-range definitions & instructional sum lines
    if (/^(?:ref(?:erence)?\s*(?:range|interval)|normal\s*(?:range|interval)|summ?\s+of|total\s+of)\b/i.test(clause)) {
      continue;
    }

    const normClause = clause
      .toLowerCase()
      .replace(/ae/g, "e")
      .replace(/oe/g, "e");

    let matchedSpec: { alias: string; canonical: string; display: string } | null = null;
    let remainder = "";

    const VERB_CONNECTOR =
      "(?:\\s*[:=]\\s*|\\s+(?:is|are|was|were|at|of|should\\s+be|to\\s+be|must\\s+be|needs?\\s+to\\s+be|can\\s+be|may\\s+be|set\\s+to|kept(?:\\s+at)?)\\s+|\\s+)";
    for (const spec of SORTED_DIRECTIVE_ALIASES) {
      const aliasPattern = spec.alias
        .split(" ")
        .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("[\\s:/-]+");
      const re = new RegExp(`^${aliasPattern}${VERB_CONNECTOR}(.+)$`, "i");
      const m = normClause.match(re);
      if (m) {
        // Slice remainder from original `clause` preserving superscripts / unit casing (e.g. × 10⁹/L, U/L, g/L)
        const origRe = new RegExp(
          `^${aliasPattern.replace(/e/g, "(?:ae|oe|e)")}${VERB_CONNECTOR}(.+)$`,
          "i",
        );
        const om = clause.match(origRe);
        matchedSpec = spec;
        remainder = (om?.[1] ?? m[1]).trim();
        break;
      }
    }

    if (!matchedSpec || !remainder) continue;
    // Do not treat narrative sentences mentioning a ref range definition as a value
    if (/^(?:ref(?:erence)?\s*(?:range|interval)|normal\s+range)\s*[:=]/i.test(remainder)) continue;
    // Skip short 2-letter acronyms ("na", "ca", "ck", "tp", "hb") unless followed by `:` / `=` / digit
    if (matchedSpec.alias.length <= 2 && matchedSpec.canonical !== "ck" && !/^(?:[<>≤≥~≈]?\s*\d)/i.test(remainder)) continue;

    const refHit = findMatchingReferenceEntry(matchedSpec.display, labReferenceRanges, [
      matchedSpec.alias,
      matchedSpec.canonical,
    ]);
    const refRange = refHit?.range;
    const displayLabel = refHit?.label ?? matchedSpec.display;
    const resolved = resolveBloodDirective(remainder, refRange, caseId + "::directive::" + matchedSpec.canonical);
    if (resolved) {
      results.set(matchedSpec.canonical, {
        label: displayLabel, value: resolved, referenceRange: refRange,
        direction: /percent|%/i.test(remainder) ? "above" : "normal",
        isNormalDirective: !/percent|%/i.test(remainder), aliasKey: matchedSpec.canonical,
      });
      continue;
    }

    // 1. Explicit numeric measured value (e.g. "9.63 × 10⁹/L", "9.63 x 10^9/L", "9.63", "29%", "< 0.5 mg/L")
    const numMatch = remainder.match(
      /^(?:~|≈|approx\.?\s*|around\s+|about\s+)?([<>≤≥]?\s*\d+(?:,\d{3})*(?:\.\d+)?)(.*)$/i,
    );
    if (numMatch) {
      const numPart = numMatch[1].replace(/,/g, "").replace(/\s+/g, " ").trim();
      const tailRaw = numMatch[2].trim();
      if (/^,\d/.test(tailRaw)) continue; // Ambiguous decimal comma. Never release just the integer prefix.
      // Reject range intervals like "2.3–7.5 × 10⁹/L" or "2.3 to 7.5"
      if (/^(?:[–—−-]|\bto\b)\s*\d/i.test(tailRaw)) continue;
      // Extract clinical unit if present (stop before commentary words or parenthetical ref)
      const unitMatch = tailRaw.match(
        /^((?:[×x*]\s*10(?:\^\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)\s*\/\s*[a-zµμ]+|[%°]|(?:m(?:mol|g|Eq|L|U)|µmol|umol|g|ng|pg|IU|U|K|G|fL|sec(?:onds?)?|s|epg|cells?)\s*(?:\/\s*(?:[a-zµμ]+(?:\^\d+)?|dL|L|mL|uL|µL|hpf))?))/i,
      );
      let unitStr = unitMatch?.[1]?.trim() ?? "";
      // Never treat cytology percentage counts (e.g. "Neutrophils 45%", "Eosinophils 12%")
      // as absolute blood haematology counts (which are in × 10⁹/L).
      if (unitStr === "%" && LEUKOCYTE_ABSOLUTE_ONLY_KEYS.has(matchedSpec.canonical)) {
        continue;
      }
      if (!unitStr && refRange) {
        unitStr = extractUnitFromRange(refRange);
      }
      // Reject trailing non-unit plain prose when the number wasn't followed by a unit or end-of-clause
      // (e.g. "WBC 2 days ago was...")
      if (!unitMatch && tailRaw.length > 0 && /^(?:days?|weeks?|months?|hours?|minutes?|years?|times?|percent\s+of\s+students|stages?)\b/i.test(tailRaw)) {
        continue;
      }
      const needsSpace = unitStr.length > 0 && !unitStr.startsWith("%") && !unitStr.startsWith("°");
      const formattedValue = unitStr ? `${numPart}${needsSpace ? " " : ""}${unitStr}` : numPart;
      results.set(matchedSpec.canonical, {
        label: displayLabel,
        value: formattedValue,
        ...(refRange ? { referenceRange: refRange } : {}),
        isNormalDirective: false,
        aliasKey: matchedSpec.canonical,
      });
      continue;
    }

    // 2. Qualitative relative-to-range directives (requires a known species reference range)
    if (!refRange) continue;
    const seed = `${caseId}::directive::${matchedSpec.canonical}`;
    let direction: "normal" | "slightly_above" | "above" | "slightly_below" | "below" | null = null;

    const REF_TARGET =
      "(?:it|(?:the\\s+)?(?:selected\\s+|species\\s+|normal\\s+|reference\\s+|upper\\s+|lower\\s+|top\\s+of\\s+the\\s+|bottom\\s+of\\s+the\\s+){0,3}(?:interval|range|limits?|ri|reference\\s+range|reference\\s+interval|normal\\s+range)|normal|reference|ri)";
    if (
      new RegExp(
        `^(?:just|slightly|mildly|marginally|barely|borderline)\\s+(?:(?:above|over|higher\\s+than|exceeding)(?:\\s+${REF_TARGET})?|high|elevated|increased|raised)\\b`,
        "i",
      ).test(remainder)
    ) {
      direction = "slightly_above";
    } else if (
      new RegExp(
        `^(?:(?:moderately|markedly|clearly|significantly|well|substantially)\\s+)?(?:(?:above|over|higher\\s+than|exceeding)\\s+${REF_TARGET}|(?:moderately|markedly|clearly|significantly|substantially)\\s+(?:high|elevated|increased|raised)|(?:high|elevated|increased|raised)(?:\\s*(?:$|\\(|[,;])))`,
        "i",
      ).test(remainder)
    ) {
      direction = "above";
    } else if (
      new RegExp(
        `^(?:just|slightly|mildly|marginally|barely|borderline)\\s+(?:(?:below|under|lower\\s+than)(?:\\s+${REF_TARGET})?|low|decreased|reduced)\\b`,
        "i",
      ).test(remainder)
    ) {
      direction = "slightly_below";
    } else if (
      new RegExp(
        `^(?:(?:moderately|markedly|clearly|significantly|well|substantially)\\s+)?(?:(?:below|under|lower\\s+than)\\s+${REF_TARGET}|(?:moderately|markedly|clearly|significantly|substantially)\\s+(?:low|decreased|reduced)|(?:low|decreased|reduced)(?:\\s*(?:$|\\(|[,;])))`,
        "i",
      ).test(remainder)
    ) {
      direction = "below";
    } else if (
      new RegExp(
        `^(?:within|in|inside)\\s+${REF_TARGET}\\b|^(?:normal|wnl|unremarkable)(?:\\s+(?:range|limits?))?$`,
        "i",
      ).test(remainder)
    ) {
      direction = "normal";
    }

    if (direction) {
      const computed = simulateRelativeValueFromRange(refRange, direction, seed);
      if (computed) {
        results.set(matchedSpec.canonical, {
          label: displayLabel,
          value: computed,
          referenceRange: refRange,
          direction,
          isNormalDirective: direction === "normal",
          aliasKey: matchedSpec.canonical,
        });
      }
    }
  }

  return Array.from(results.values());
}

const WBC_DIFF_CANONICAL_KEYS = new Set([
  "neutrophils",
  "band neutrophils",
  "lymphocytes",
  "monocytes",
  "eosinophils",
  "basophils",
]);

function isAbsoluteLeukocyteValue(value: string): { num: number; decimals: number; unit: string } | null {
  const clean = String(value || "").replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (!clean || /%/.test(clean)) return null;
  const m = clean.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num < 0 || num > 300) return null;
  const unit = m[2].trim();
  // Require unit compatible with × 10⁹/L (or unitless small absolute count <= 100)
  const is10e9 =
    unit === "" ||
    /(?:10\s*(?:\^\s*9|⁹)|g\s*\/\s*l|k\s*\/\s*[uµμ]l|10\s*(?:\^\s*3|³)\s*\/\s*[uµμ]l)/i.test(unit);
  if (!is10e9) return null;
  return { num, decimals: countDecimals(m[1]), unit };
}

/**
 * Ensures total WBC mathematically equals the sum of present absolute leukocyte
 * differential counts (Neutrophils + Band Neutrophils + Lymphocytes + Monocytes +
 * Eosinophils + Basophils) whenever WBC itself was NOT explicitly authored with
 * its own numeric value. Marks WBC `simulated: false` when any contributing
 * differential component was authored/abnormal so elevated WBC highlights red.
 */
export function reconcileWbcWithDifferential<
  T extends {
    key: string;
    label: string;
    value: string;
    source: "physical" | "diagnostic";
    category?: string;
    referenceRange?: string;
    simulated?: boolean;
  },
>(items: T[], labReferenceRanges?: Record<string, string> | null): void {
  // Only reconcile BLOOD haematology rows — never fold Tracheal Wash / BAL / Pleural /
  // Peritoneal / CSF cell counts into blood WBC!
  const diagItems = items.filter(
    (it) =>
      it.source === "diagnostic" &&
      detectLabCompartment(it.label, it.category) === "blood",
  );
  if (diagItems.length < 2) return;

  const wbcAliases = getLabAliases("wbc");
  const wbcItem = diagItems.find((it) => {
    const aliases = getLabAliases(it.label);
    for (const a of wbcAliases) {
      if (aliases.has(a)) return true;
    }
    return false;
  });

  // Never override an explicitly authored WBC value
  if (wbcItem && wbcItem.simulated !== true) return;

  const seenDiff = new Set<string>();
  let sum = 0;
  let maxDecimals = 1;
  let count = 0;
  let anyAuthoredDiff = false;
  let preferredUnit = "";

  for (const it of diagItems) {
    const norm = normalizeKey(it.label);
    const aliases = getLabAliases(it.label);
    let diffCanon: string | null = null;
    if (norm.includes("band neutrophil") || norm === "bands") {
      diffCanon = "band neutrophils";
    } else {
      for (const key of WBC_DIFF_CANONICAL_KEYS) {
        if (norm === key || aliases.has(key)) {
          diffCanon = key;
          break;
        }
      }
    }
    if (!diffCanon || seenDiff.has(diffCanon)) continue;

    const parsed = isAbsoluteLeukocyteValue(it.value);
    if (!parsed) continue;
    seenDiff.add(diffCanon);
    sum += parsed.num;
    maxDecimals = Math.min(2, Math.max(maxDecimals, parsed.decimals));
    count += 1;
    if (it.simulated !== true) anyAuthoredDiff = true;
    if (!preferredUnit && parsed.unit) preferredUnit = parsed.unit;
  }

  // Only reconcile when at least 2 absolute differential counts are present
  if (count < 2) return;

  const wbcRef = wbcItem?.referenceRange ?? findMatchingReferenceEntry("WBC", labReferenceRanges)?.range;
  const unit = preferredUnit || extractUnitFromRange(wbcRef) || "× 10⁹/L";
  const formattedSum = `${sum.toFixed(maxDecimals)} ${unit}`.trim();

  if (wbcItem) {
    wbcItem.value = formattedSum;
    if (anyAuthoredDiff) {
      wbcItem.simulated = false;
    }
  } else if (anyAuthoredDiff) {
    items.push({
      key: "diag:wbc",
      label: "WBC",
      value: formattedSum,
      source: "diagnostic",
      ...(wbcRef ? { referenceRange: wbcRef } : {}),
      simulated: false,
    } as T);
  }
}
