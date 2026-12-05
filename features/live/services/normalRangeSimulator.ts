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
};

export type SimulatedFindingItem = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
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
  abdomen: ["gut sounds", "borborygmi", "rumen motility", "abdomen"],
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
  thoracic_auscultation: "Respiratory auscultation",
  tracheal_auscultation: "Tracheal auscultation",
  rebreathing: "Rebreathing bag test",
  sinus_percussion: "Sinus percussion",
  nasal_discharge: "Nasal discharge",
  lymph_nodes: "Lymph nodes",
  demeanour: "Demeanour",
  gut_sounds: "Gut sounds",
  abdomen: "Abdomen & GI",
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
  { re: /\b(?:thoracic|respiratory|lung|chest|pulmonary)\s+(?:auscultat|sounds?|exam)/i, key: "thoracic_auscultation" },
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
  { re: /\blymph\s+nodes?\b/i, key: "lymph_nodes" },
  { re: /\bdemeanou?r\b|\bmentation\b|\battitude\b/i, key: "demeanour" },
  { re: /\bgut\s+sounds?\b|\bborborygmi\b|\brumen\s+motility\b/i, key: "gut_sounds" },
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
        return "Normal abdominal contour, non-painful; borborygmi present in all 4 quadrants every 10–20 seconds";
      }
      if (isBovine) {
        return "Normal rumen motility (1–2 strong contractions per minute); no pings on percussion/auscultation";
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

/** Specialised/imaging/invasive diagnostics that should NEVER be auto-fabricated as a generic number. */
const NON_SIMULATABLE_DIAGNOSTIC_RE =
  /\b(?:x\s*-?\s*rays?|radiograph\w*|ultrasound\w*|echocardiogra\w*|sonogra\w*|scintigraph\w*|fluoroscop\w*|myelogram\w*|angiogra\w*|ct|mri|endoscop\w*|bronchoscop\w*|tracheoscop\w*|rhinoscop\w*|laparoscop\w*|arthroscop\w*|cystoscop\w*|gastroscop\w*|guttural\s+pouch\s+(?:endoscop\w*|wash|lavage|sampling)|ecg|ekg|baermann|fa?ecal\s+(?:worm\s+)?egg\w*|fwec|fec|tracheal\s+(?:wash|aspirate)|bronchoalveolar\s+lavage|bal|balf|pcr|cultures?|sensitivit(?:y|ies)|antibiogram\w*|biops(?:y|ies)|histopath\w*|cytolog\w*|serolog\w*|elisa|coggins|necrops\w*|abdominocentesis|thoracocentesis|arthrocentesis|pericardiocentesis|centesis|csf|nasogastric|allergy\s+test\w*|skin\s+scrap\w*|fungal|bacterial|viral|microbiolog\w*|parasitolog\w*)\b/i;

const LAB_ALIAS_GROUPS: string[][] = [
  ["bun", "urea", "blood urea nitrogen", "urea bun"],
  ["pcv", "hct", "hematocrit", "haematocrit", "packed cell volume"],
  ["total protein", "tp", "tpp", "total plasma protein", "serum total protein"],
  ["serum amyloid a", "saa", "amyloid a"],
  ["bhb", "beta hydroxybutyrate", "betahydroxybutyrate"],
  ["hemoglobin", "haemoglobin", "hb", "hgb"],
  ["wbc", "white blood cell", "white blood cells", "white cell count", "leukocytes", "leucocytes"],
  ["rbc", "red blood cell", "red blood cells", "red cell count", "erythrocytes"],
  ["platelets", "plt", "thrombocytes"],
  ["creatinine", "creat"],
  ["glucose", "blood glucose"],
  ["albumin", "alb"],
  ["globulin", "glob"],
  ["fibrinogen", "fib"],
  ["sodium", "na"],
  ["potassium", "k"],
  ["chloride", "cl"],
  ["calcium", "ca", "total calcium"],
  ["phosphorus", "phosphate", "phos", "p"],
  ["magnesium", "mg"],
  ["ast", "aspartate aminotransferase"],
  ["ck", "cpk", "creatine kinase"],
  ["ggt", "gamma glutamyl transferase"],
  ["gldh", "glutamate dehydrogenase"],
  ["alp", "alkp", "alkaline phosphatase"],
  ["alt", "alanine aminotransferase"],
  ["sdh", "sorbitol dehydrogenase"],
  ["total bilirubin", "bilirubin", "tbil"],
  ["bile acids", "total bile acids"],
  ["triglycerides", "trig"],
  ["nefa", "non esterified fatty acids"],
  ["lactate", "blood lactate"],
  ["sdma"],
  ["ph venous", "venous ph", "ph"],
  ["pco2 venous", "venous pco2", "pco2"],
  ["bicarbonate", "hco3"],
  ["neutrophils", "segmented neutrophils", "neut"],
  ["lymphocytes", "lymph"],
  ["monocytes", "mono"],
  ["eosinophils", "eos"],
  ["basophils", "baso"],
  ["mcv"],
  ["mch"],
  ["mchc"],
  ["usg", "urine specific gravity"],
];

const LAB_ALIAS_TO_GROUP = new Map<string, Set<string>>();
for (const group of LAB_ALIAS_GROUPS) {
  const normSet = new Set(group.map(normalizeKey));
  for (const term of normSet) {
    LAB_ALIAS_TO_GROUP.set(term, normSet);
  }
}

function getLabAliases(label: string): Set<string> {
  const norm = normalizeKey(label);
  const found = LAB_ALIAS_TO_GROUP.get(norm);
  if (found) return found;
  return new Set(norm ? [norm] : []);
}

export function findMatchingReferenceEntry(
  targetLabel: string,
  ranges: Record<string, string> | null | undefined,
  extraCandidates: string[] = [],
): { label: string; range: string } | null {
  if (!ranges || typeof ranges !== "object") return null;
  const candidateAliases = new Set<string>();
  for (const raw of [targetLabel, ...extraCandidates]) {
    for (const a of getLabAliases(raw)) {
      if (a) candidateAliases.add(a);
    }
  }
  if (candidateAliases.size === 0) return null;

  const entries = Object.entries(ranges).filter(
    ([k, v]) => typeof k === "string" && k.trim() && typeof v === "string" && v.trim(),
  );

  // Exclude fluid-specific analytes like "TP (peritoneal)" unless the caller mentions that fluid
  const targetNorm = normalizeKey(targetLabel);
  const mentionsFluid = /\b(?:peritoneal|pleural|synovial|joint|csf|cerebrospinal|urine|urinalysis|tracheal|bal)\b/.test(
    targetNorm,
  );

  for (const [label, range] of entries) {
    const entryNorm = normalizeKey(label);
    if (
      !mentionsFluid &&
      /\b(?:peritoneal|pleural|synovial|csf|variation)\b/.test(entryNorm)
    ) {
      continue;
    }
    const entryAliases = getLabAliases(label);
    for (const ca of candidateAliases) {
      if (entryNorm === ca || entryAliases.has(ca)) {
        return { label, range };
      }
    }
  }

  return null;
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
}): { label: string; value: string; referenceRange?: string } | null {
  const { requestedLabel, caseId, labReferenceRanges } = params;
  const clean = requestedLabel.trim();
  if (!clean || NON_SIMULATABLE_DIAGNOSTIC_RE.test(clean)) return null;

  const match = findMatchingReferenceEntry(clean, labReferenceRanges);
  if (!match) return null;

  const seed = `${caseId}:diag:${normalizeKey(match.label)}`;
  const value = simulateValueFromReferenceRange(match.range, seed);
  if (!value) return null;

  return { label: match.label, value, referenceRange: match.range };
}

function isFindingAlreadyCovered(
  candidateLabel: string,
  source: "physical" | "diagnostic",
  existingItems: ExistingFindingRef[],
  canonKey?: string,
): boolean {
  const candNorm = normalizeKey(candidateLabel);
  const candAliases = source === "diagnostic" ? getLabAliases(candidateLabel) : new Set([candNorm]);

  for (const item of existingItems) {
    if (item.source !== source) continue;
    const itemNorm = normalizeKey(item.label);
    if (itemNorm === candNorm) return true;

    if (source === "physical" && canonKey) {
      const existingCanon = inferPhysicalCanonicalKey(item.label);
      if (existingCanon === canonKey) return true;
      const combined = normalizeKey(`${item.label} ${item.value}`);
      if (canonKey === "rebreathing" && combined.includes("rebreath")) return true;
      if (canonKey === "tracheal_auscultation" && combined.includes("trachea")) return true;
      if (canonKey === "sinus_percussion" && combined.includes("sinus")) return true;
      if (
        canonKey === "thoracic_auscultation" &&
        (itemNorm.includes("respiratory auscultat") ||
          itemNorm.includes("thoracic auscultat") ||
          itemNorm.includes("lung sounds") ||
          itemNorm === "respiratory")
      ) {
        return true;
      }
      if (canonKey === "capillary_refill_time" && /\bcrt\b|capillary refill/.test(combined)) {
        return true;
      }
    }

    if (source === "diagnostic") {
      const itemAliases = getLabAliases(item.label);
      for (const a of candAliases) {
        if (itemAliases.has(a)) return true;
      }
      // Also avoid duplicating/contradicting an analyte already embedded inline inside a compound line
      // e.g. "Haematology: Mild eosinophilia (1.4 x 10^9/L); PCV 38%; WBC 8.9 x 10^9/L"
      const normVal = normalizeKey(item.value);
      for (const a of candAliases) {
        if (a.length >= 2 && new RegExp(`(?:^| )${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$| )`).test(normVal)) {
          // Only treat single-letter/2-letter short abbreviations like "na"/"k"/"p" as covered if adjacent to a digit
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
};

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
  ) => {
    if (isFindingAlreadyCovered(label, source, allItems, canonKey)) return;
    const key = `${source === "physical" ? "phys" : "diag"}:${normalizeKey(label)}`;
    if (allItems.some((it) => it.key === key)) return;
    const item: SimulatedFindingItem = {
      key,
      label,
      value,
      source,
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

  // 1. Resolve explicit unrecorded labels (from Layer 2 semantic matcher OR Layer 1 deterministic)
  for (const rawLabel of unrecordedLabels) {
    const clean = String(rawLabel || "").trim();
    if (!clean) continue;

    // Never fabricate imaging / invasive / parasitology / PCR reports
    if (NON_SIMULATABLE_DIAGNOSTIC_RE.test(clean)) {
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
    // routine physical examination maneuver or non-specialised routine lab analyte
    // (never invent species-specific numeric HR/RR/Temp/BP when no species range exists,
    // and never fabricate specialised imaging/endoscopy/invasive/PCR reports caught above).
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

    if (diagAllowed && !isCoreNumericVital && !looksLikePhysicalCheck) {
      pushSimulated(clean, "Within normal limits", "diagnostic");
      continue;
    }

    // If neither physical baseline nor species lab range exists, keep transparently in notRecorded
    pushUnrecorded(clean);
  }

  // 2. Physical canonical keys check:
  //    - For group vital signs requests ("physical parameters" / "vitals"), fill missing core vitals
  //      when species vitalReferenceRanges exist.
  //    - For explicit physical parameter requests (even if a semantic matcher omitted them from
  //      unrecordedLabels), simulate each requested canonical key that isn't already covered.
  const isGroupVitals = /\b(?:vitals?|vital\s+signs?|physical\s+parameters)\b/i.test(userText);
  const isGroupExam = /^\s*exam\s*$/i.test(userText) || /\b(?:full|complete|entire|whole|all)\s+(?:physical\s+)?exam\b/i.test(userText);
  if (physAllowed && isGroupVitals && vitalRanges && Object.keys(vitalRanges).length > 0) {
    for (const coreKey of ["temperature", "heart_rate", "respiratory_rate", "pulse"]) {
      if (!requestedPhysKeys.includes(coreKey)) continue;
      if (isFindingAlreadyCovered(PHYSICAL_DISPLAY_LABELS[coreKey], "physical", allItems, coreKey)) {
        continue;
      }
      const sim = simulatePhysicalNormalFinding({
        canonKey: coreKey,
        caseId,
        speciesKey: effectiveSpecies,
        vitalReferenceRanges: vitalRanges,
      });
      if (sim) pushSimulated(sim.label, sim.value, "physical", coreKey, sim.referenceRange);
    }
  } else if (physAllowed && !isGroupExam && requestedPhysKeys.length > 0) {
    const hasSpecificAuscultation = requestedPhysKeys.some(
      (k) =>
        k === "thoracic_auscultation" ||
        k === "cardiac_auscultation" ||
        k === "tracheal_auscultation" ||
        k === "rebreathing",
    );
    for (const pk of requestedPhysKeys) {
      if (pk === "auscultation" && hasSpecificAuscultation) continue;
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
  }

  // 3. Explicit diagnostic analyte & panel simulation from species nurse's `labReferenceRanges`
  if (diagAllowed && hasLabRanges) {
    const diagKeys = new Set(requestedDiagKeys);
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
      // Single-analyte diagnostic keys (e.g. fibrinogen, saa, albumin, glucose, ck, urea)
      if (dk === "pcv_tpp") {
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

      if (dk === "liver_enzymes") {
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

      if (dk === "electrolytes") {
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

      // Panel diagnostic keys (e.g. cbc / haematology, chem / biochemistry, electrolytes, blood_gas)
      const bundleName = DIAG_KEY_TO_BUNDLE_NAME[dk];
      if (!bundleName) continue;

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

      for (const analyte of candidateAnalytes) {
        if (isFindingAlreadyCovered(analyte, "diagnostic", allItems)) continue;
        const sim = simulateLabNormalFinding({
          requestedLabel: analyte,
          caseId,
          labReferenceRanges: labRanges,
        });
        if (sim) pushSimulated(sim.label, sim.value, "diagnostic", undefined, sim.referenceRange);
      }
    }
  }

  return { simulatedItems, remainingNotRecorded };
}
