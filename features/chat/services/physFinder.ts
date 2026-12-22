// Pure helpers for parsing requested physical exam keys and matching them
// against case `physical_exam_findings` text.

export type RequestedKeys = {
  raw: string;
  tokens: string[];
  canonical: string[];
};

export type PhysMatchResult = {
  canonicalKey: string;
  aliases: string[];
  lines: string[];
};

// Use the same node terminology for requests, authored labels and missing-result checks.
export const LYMPH_NODE_PHRASE =
  /\b(?:lymph[\s-]*|(?:mandibular|submandibular|retropharyngeal|prescapular|popliteal)[\s-]+)nodes?\b/i;

const ALIAS_MAP: Record<string, string[]> = {
  heart_rate: ["hr", "heart rate", "heartbreak", "how great", "age aaron", "h r", "h.r.", "hrr", "heartrate", "cardiac rate", "heart rhythm"],
  pulse: [
    "pulse",
    "pulses",
    "peripheral pulse",
    "peripheral pulses",
    "arterial pulse",
    "arterial pulses",
    "facial pulse",
    "transverse facial pulse",
    "submandibular pulse",
    "coccygeal pulse",
    "metatarsal pulse",
    "pulse quality",
    "pulse rate",
    "quality of pulse",
    "femoral pulse",
    "femoral pulses",
  ],
  respiratory_rate: ["rr", "r r", "respiratory rate", "respiration", "respirations", "resp rate", "resp", "breathing rate"],
  temperature: ["temp", "temperature", "t", "rectal temp", "rectal temperature", "body temp", "body temperature", "fever", "pyrexia", "febrile"],
  blood_pressure: ["bp", "blood pressure", "mean arterial pressure"],
  hydration: ["hydration", "hydration status", "dehydration", "dehydrated", "hydrated", "skin tent", "skin turgor", "turgor"],
  mucous_membranes: [
    "mucous",
    "mucous membrane",
    "mucous membranes",
    "mucus",
    "mucus membrane",
    "mucus membranes",
    "mm",
    "m m",
    "mm color",
    "mm colour",
    "gums",
    "gum color",
    "gum colour",
  ],
  capillary_refill_time: ["crt", "c r t", "capillary refill", "capillary refill time", "capillary refuel", "capillary refuel time", "cap refill", "refill time"],
  abdomen: ["abdomen", "abdominal", "rumen", "rumen fill", "percussion", "ping", "ballottement"],
  gut_sounds: [
    "abdominal sounds", "abdominal auscultation", "gastrointestinal borborygmi",
    "rumen motility", "rumen turnover", "borborygmi", "gut sounds", "gut motility",
    "bowel sounds", "intestinal sounds", "intestinal motility", "bowel motility",
    "gi sounds", "gastrointestinal sounds", "peristalsis",
    "gi auscultation", "gastrointestinal auscultation", "gut auscultation", "intestinal auscultation", "bowel auscultation",
  ],
  lymph_nodes: ["lymph nodes", "lymph node", "submandibular", "prescapular", "retropharyngeal", "popliteal"],
  demeanour: ["demeanour", "demeanor", "mentation", "attitude", "mental status", "posture"],
  thoracic_auscultation: [
    "lungs",
    "lung sounds",
    "lung auscultation",
    "respiratory auscultation",
    "thoracic auscultation",
    "pulmonary",
    "pulmonary auscultation",
    "chest auscultation",
    "chest sounds",
    "airway auscultation",
  ],
  cardiac_auscultation: [
    "cardiac auscultation",
    "heart auscultation",
    "heart sounds",
    "cardiac sounds",
    "murmur",
    "murmurs",
    "arrhythmia",
    "arrhythmias",
    "cardiovascular",
  ],
  thoracic_percussion: [
    "thoracic percussion",
    "chest percussion",
    "lung percussion",
    "pleural percussion",
  ],
  respiratory_effort: [
    "respiratory effort",
    "breathing effort",
    "abdominal effort",
    "heave line",
    "nostril flare",
    "dyspnoea",
    "dyspnea",
    "breathing pattern",
  ],
  body_condition: [
    "body condition",
    "body condition score",
    "bcs",
    "body weight",
  ],
  jugular_refill: [
    "jugular refill",
    "jugular fill",
    "jugular vein",
    "jugular veins",
    "jugular pulse",
  ],
  gait: [
    "gait",
    "lameness",
    "locomotion",
    "hoof testers",
    "hoof tester",
  ],
  larynx: [
    "larynx",
    "laryngeal palpation",
    "guttural pouch palpation",
    "thyroid",
    "parotid",
  ],
  spo2: [
    "spo2",
    "oxygen saturation",
    "pulse ox",
    "pulse oximetry",
  ],
  urine_output: [
    "urine output",
    "urination",
  ],
  tracheal_auscultation: [
    "tracheal auscultation",
    "tracheal sounds",
    "tracheal pinch",
    "tracheal reflex",
    "tracheal palpation",
    "cough reflex",
    "trachea",
    "tracheal",
    "windpipe",
    "upper airway auscultation",
  ],
  rebreathing: [
    "rebreathing",
    "rebreathing bag",
    "rebreathing bag test",
    "rebreathing back",
    "rebreathing back test",
    "rebreathing exam",
    "rebreathing examination",
    "rebreathing test",
    "rebreathe",
    "bag test",
  ],
  sinus_percussion: [
    "sinus percussion",
    "sinuses",
    "sinus",
    "frontal sinus",
    "maxillary sinus",
    "paranasal sinus",
    "facial percussion",
    "paranasal",
    "percusion",
    "ensayos percusion",
  ],
  nasal_discharge: [
    "nasal discharge",
    "nasal airflow",
    "nostrils",
    "nares",
  ],
  auscultation: ["auscultation", "ausc", "stethoscope", "was quotation", "quotation"],
  rectal_palpation: ["rectal palpation", "rectal exam", "rectal palp", "rectal", "rectal examination"],
  nasogastric_intubation: ["nasogastric intubation", "nasogastric tube", "ng tube", "nasogastric", "ngt"],
  abdominocentesis: ["abdominocentesis", "abdominal centesis", "abdo centesis", "abdo-centesis"],
  musculoskeletal: [
    "musculoskeletal",
    "muscles",
    "muscle",
    "muscle palpation",
    "palpate muscles",
    "palpating muscles",
    "palpating the muscles",
    "palpate the muscles",
    "epaxial",
    "gluteal",
    "epaxial muscles",
    "gluteal muscles",
    "muscle tone",
    "muscle soreness",
    "muscle pain",
    "muscle stiffness",
    "cramping",
    "stiffness",
    "fasciculations",
    "muscle fasciculations",
    "limbs",
    "joints",
    "epaxials",
    "gluteals",
  ],
  neurological: [
    "neurological",
    "neuro",
    "cranial nerves",
    "reflexes",
    "ataxia",
    "proprioception",
    "menace",
    "pupillary",
  ],
  eyes: [
    "eyes",
    "eye",
    "ocular",
    "ophthalmic",
    "pupils",
    "sclera",
    "cornea",
    "conjunctiva",
    "vision",
  ],
  skin: [
    "skin",
    "integument",
    "coat",
    "hair",
    "dermatological",
    "lesions",
    "alopecia",
    "pruritus",
  ],
  oral: [
    "oral",
    "oral cavity",
    "oral exam",
    "oral examination",
    "dental",
    "dentition",
    "teeth",
    "mouth",
    "tongue",
    "pharynx",
  ],
  digital_pulse: [
    "digital pulse",
    "digital pulses",
    "palmar digital pulse",
    "plantar digital pulse",
    "digital arterial pulse",
    "hoof pulse",
    "hoof pulses",
    "foot pulse",
    "feet pulses",
    "bounding pulse",
    "bounding pulses",
    "bounding digital pulse",
    "bounding digital pulses",
  ],
};

/**
 * Canonical physical-examination parameter IDs. Derived from the alias map so a
 * new parameter automatically appears in the Live `release_findings` enum.
 */
export const PHYSICAL_PARAMETER_KEYS: readonly string[] = Object.keys(ALIAS_MAP);

// Group tokens map to multiple canonical keys
const GROUP_MAP: Record<string, string[]> = {
  vitals: ["heart_rate", "respiratory_rate", "temperature", "blood_pressure", "pulse"],
  vital: ["heart_rate", "respiratory_rate", "temperature", "blood_pressure", "pulse"],
  tpr: ["temperature", "heart_rate", "pulse", "respiratory_rate"],
  tbr: ["temperature", "heart_rate", "pulse", "respiratory_rate"],
  obs: ["heart_rate", "respiratory_rate", "temperature", "pulse"],
  cardiorespiratory: [
    "heart_rate",
    "pulse",
    "respiratory_rate",
    "cardiac_auscultation",
    "thoracic_auscultation",
  ],
  cardiopulmonary: [
    "heart_rate",
    "pulse",
    "respiratory_rate",
    "cardiac_auscultation",
    "thoracic_auscultation",
  ],
  exam: [
    "heart_rate",
    "pulse",
    "respiratory_rate",
    "temperature",
    "blood_pressure",
    "mucous_membranes",
    "capillary_refill_time",
    "hydration",
    "abdomen",
    "gut_sounds",
    "musculoskeletal",
    "digital_pulse",
  ],
};

const TOKEN_TO_CANONICAL: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const [canon, aliases] of Object.entries(ALIAS_MAP)) {
    for (const a of aliases) {
      out[a] = canon;
    }
  }
  // also add single-letter and key clinical shortcuts
  out["hr"] = "heart_rate";
  out["rr"] = "respiratory_rate";
  out["t"] = "temperature";
  out["bp"] = "blood_pressure";
  out["pulse"] = "pulse";
  out["pulses"] = "pulse";
  out["trachea"] = "tracheal_auscultation";
  out["tracheal"] = "tracheal_auscultation";
  out["rebreathing"] = "rebreathing";
  out["rebreathe"] = "rebreathing";
  out["sinus"] = "sinus_percussion";
  out["sinuses"] = "sinus_percussion";
  out["paranasal"] = "sinus_percussion";
  out["nostrils"] = "nasal_discharge";
  out["nares"] = "nasal_discharge";
  out["muscles"] = "musculoskeletal";
  out["muscle"] = "musculoskeletal";
  out["musculoskeletal"] = "musculoskeletal";
  out["epaxial"] = "musculoskeletal";
  out["gluteal"] = "musculoskeletal";
  out["stiffness"] = "musculoskeletal";
  out["cramping"] = "musculoskeletal";
  out["neuro"] = "neurological";
  out["neurological"] = "neurological";
  out["eyes"] = "eyes";
  out["eye"] = "eyes";
  out["ocular"] = "eyes";
  out["skin"] = "skin";
  out["integument"] = "skin";
  out["teeth"] = "oral";
  out["mouth"] = "oral";
  out["digital"] = "digital_pulse";
  out["hoof"] = "digital_pulse";
  out["hooves"] = "digital_pulse";
  return out;
})();

function splitTokens(input: string): string[] {
  if (!input) return [];
  // Remove filler words and punctuation then split on comma/and/whitespace
  const cleaned = input
    .toLowerCase()
    // Strip common filler/request phrases so tokens focus on parameters
    .replace(/\b(please|please\s+tell|give|give\s+me|show|show\s+me|what is|what's|tell|tell\s+me|ok|okay|could you|can you|would you|um|uh|er|ah|me)\b/g, " ")
    .replace(/[()]/g, " ")
    .replace(/[^a-z0-9,\s/\-]/g, " ")
    .replace(/\band\b/g, ",");

  // Split by comma or whitespace (including newlines and carriage returns)
  const parts = cleaned
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return parts;
}

export function parseRequestedKeys(text: string): RequestedKeys {
  const asciiText = (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Exclude diagnostic airway/lab sampling phrases so asking for lab tests never
    // leaks physical examination findings (tracheal auscultation, lung sounds, musculoskeletal).
    .replace(
      /\btrachea(?:l)?\s+(?:wash(?:es)?|aspirat\w*|lavage|fluid|cytolog\w*|cultur\w*|swab\w*|endoscop\w*)\b/gi,
      " ",
    )
    .replace(/\blung\s+(?:wash|lavage|biops\w*|worms?)\b|\blungworms?\b/gi, " ")
    .replace(/\bmuscle\s+enzymes?\b|\bjoint\s+fluid\b/gi, " ");
  const normText = asciiText.toLowerCase().replace(/[^a-z0-9 ]+/g, " ");
  const tokens = splitTokens(asciiText);
  const canonical: string[] = [];
  const pushUnique = (key: string) => {
    if (!canonical.includes(key)) canonical.push(key);
  };
  if (
    /\b(?:physical|vital|basic|baseline|clinical|general)\s+(?:parameters|signs|vitals|observations)\b/i.test(
      normText,
    )
  ) {
    for (const g of GROUP_MAP.vitals) pushUnique(g);
  }

  const isTprPhrase =
    /\b(?:tpr|t\s+p\s+r|tbr|tea\s+pea\s+are|cardiorespiratory|cardiopulmonary)\b/i.test(normText);
  if (isTprPhrase) {
    for (const g of GROUP_MAP.tpr) pushUnique(g);
  }

  const hasRectalTempPhrase = /\brectal\s+temp(?:erature)?\b/i.test(normText);
  if (
    hasRectalTempPhrase ||
    /\b(?:body\s+temp(?:erature)?|fever|pyrexia|febrile)\b/i.test(normText)
  ) {
    pushUnique("temperature");
  }

  if (/\bage\s+aaron\b/i.test(normText)) {
    if (!canonical.includes("heart_rate")) canonical.push("heart_rate");
  }

  if (/\b(?:rebreath\w*(?:\s+(?:bag|back|exam\w*|test))?|bag\s+test)\b/i.test(normText)) {
    if (!canonical.includes("rebreathing")) canonical.push("rebreathing");
  }

  if (/\b(?:trachea(?:l)?(?:\s+(?:auscultat\w*|sounds?|exam\w*|pinch|reflex|palpat\w*))?|cough\s+reflex|windpipe)\b/i.test(normText)) {
    if (!canonical.includes("tracheal_auscultation")) canonical.push("tracheal_auscultation");
  }

  const hasSinusPercussionPhrase =
    /\b(?:sinus(?:es)?(?:\s+percuss\w*)?|(?:frontal|maxillary|paranasal|facial)\s+(?:sinus(?:es)?|percuss\w*)|(?:ensayos|silence|science|signs?)\s+percusi?on)\b/i.test(
      normText,
    );
  if (hasSinusPercussionPhrase) {
    if (!canonical.includes("sinus_percussion")) canonical.push("sinus_percussion");
  }

  const hasNostrilFlarePhrase = /\bnostril\s+flar\w*\b/i.test(normText);
  if (
    /\b(?:nasal\s+(?:discharge|airflow|secretions?)|nares)\b/i.test(normText) ||
    (/\bnostrils?\b/i.test(normText) && !hasNostrilFlarePhrase)
  ) {
    if (!canonical.includes("nasal_discharge")) canonical.push("nasal_discharge");
  }

  if (
    /\b(?:respiratory|thoracic|lung|pulmonary|chest|airway)\s+(?:auscultat\w*|sounds?)\b|\b(?:listen(?:ing)?\s+to|auscultat\w*)\s+(?:the\s+|both\s+|her\s+|his\s+|its\s+)?(?:chest|lungs?|thorax|breathing|airways?)\b/i.test(
      normText,
    )
  ) {
    if (!canonical.includes("thoracic_auscultation")) canonical.push("thoracic_auscultation");
  }

  if (
    /\b(?:cardiac|heart)\s+(?:auscultat\w*|sounds?)|\b(?:listen(?:ing)?\s+to|auscultat\w*)\s+(?:the\s+|her\s+|his\s+|its\s+)?heart\b|\bmurmurs?\b|\barrhythmias?\b|\bcardiovascular(?:\s+exam\w*)?\b/i.test(
      normText,
    )
  ) {
    if (!canonical.includes("cardiac_auscultation")) canonical.push("cardiac_auscultation");
  }

  if (/\b(?:thoracic|chest|lung|pleural)\s+percuss\w*\b/i.test(normText)) {
    if (!canonical.includes("thoracic_percussion")) canonical.push("thoracic_percussion");
  }

  const hasAbdominalEffortPhrase = /\babdominal\s+effort\b/i.test(normText);
  if (/\b(?:respiratory|breathing|abdominal)\s+effort\b|\bheave\s+line\b|\bnostril\s+flar\w*\b|\bdyspno?ea\b|\bbreathing\s+pattern\b/i.test(normText)) {
    if (!canonical.includes("respiratory_effort")) canonical.push("respiratory_effort");
  }

  if (
    /\bbody\s+condition(?:\s+score)?\b|\bbcs\b|\bb\s+c\s+s\b|\bbody\s+weight\b|\bweight\b(?!\s+(?:loss|gain|bearing|shift\w*))/i.test(
      normText,
    )
  ) {
    if (!canonical.includes("body_condition")) canonical.push("body_condition");
  }

  const hasJugularPulsePhrase = /\bjugular\s+(?:refill|fill|veins?|pulse|distension)\b/i.test(normText);
  if (hasJugularPulsePhrase) {
    if (!canonical.includes("jugular_refill")) canonical.push("jugular_refill");
  }

  const hasHoofTestersPhrase = /\bhoof\s+testers?\b/i.test(normText);
  if (/\b(?:gait|lameness|locomotion|hoof\s+testers?)\b/i.test(normText)) {
    if (!canonical.includes("gait")) canonical.push("gait");
  }

  if (/\b(?:larynx|laryngeal\s+palpat\w*|guttural\s+pouch\s+palpat\w*|thyroid|parotid)\b/i.test(normText)) {
    if (!canonical.includes("larynx")) canonical.push("larynx");
  }

  const hasPulseOxPhrase = /\b(?:spo2|oxygen\s+saturation|pulse\s+ox(?:imetr\w*)?)\b/i.test(normText);
  if (hasPulseOxPhrase) {
    if (!canonical.includes("spo2")) canonical.push("spo2");
  }

  if (/\b(?:urine\s+output|urination)\b/i.test(normText)) {
    if (!canonical.includes("urine_output")) canonical.push("urine_output");
  }

  if (/\b(?:blood\s+pressure)\b/i.test(normText)) {
    if (!canonical.includes("blood_pressure")) canonical.push("blood_pressure");
  }

  if (
    /\b(?:capillary\s+refill(?:\s+time)?|capillary\s+refuel(?:\s+time)?|cap\s+refill(?:\s+time)?|refill\s+time|c\s+r\s+t|see\s+r\s+t)\b/i.test(
      normText,
    )
  ) {
    if (!canonical.includes("capillary_refill_time")) canonical.push("capillary_refill_time");
  }

  if (/\b(?:mucou?s\s+membranes?|gum\s+colou?r|mm\s+colou?r|m\s+m)\b/i.test(normText)) {
    if (!canonical.includes("mucous_membranes")) canonical.push("mucous_membranes");
  }

  if (LYMPH_NODE_PHRASE.test(normText)) pushUnique("lymph_nodes");

  if (
    /\b(?:gut|bowel|intestinal|gi|gastrointestinal|abdominal)\s+(?:sounds?|motility)\b|\bborborygmi\b|\b(?:listen(?:ing)?\s+to|auscultat\w*)\s+(?:the\s+|her\s+|his\s+|its\s+)?(?:gut|abdomen|belly|bowels?|flanks?)\b|\bskin\s+(?:tent|turgor)\b/i.test(
      normText,
    )
  ) {
    if (
      /\b(?:gut|bowel|intestinal|gi|gastrointestinal|abdominal)\s+(?:sounds?|motility)\b|\bborborygmi\b|\b(?:listen(?:ing)?\s+to|auscultat\w*)\s+(?:the\s+|her\s+|his\s+|its\s+)?(?:gut|abdomen|belly|bowels?|flanks?)\b/i.test(
        normText,
      ) &&
      !canonical.includes("gut_sounds")
    ) {
      canonical.push("gut_sounds");
    }
    if (/\bskin\s+(?:tent|turgor)\b/i.test(normText) && !canonical.includes("hydration")) canonical.push("hydration");
  }

  const hasSkinTentPhrase = /\bskin\s+(?:tent|turgor)\b/i.test(normText);
  const hasSubmandibularPulsePhrase = /\bsubmandibular\s+pulses?\b/i.test(normText);

  // Multi-word phrase matching directly on text
  const hasDigitalPulsePhrase = /\b(?:digital|palmar|plantar|hoof|foot)\s+pulses?\b|\bbounding\s+(?:digital\s+)?pulses?\b/i.test(normText);
  if (hasDigitalPulsePhrase) {
    if (!canonical.includes("digital_pulse")) canonical.push("digital_pulse");
  }

  const hasPeripheralPulsePhrase = /\b(?:peripheral|arterial|facial|transverse\s+facial|submandibular|coccygeal|metatarsal|femoral)\s+pulses?\b|\bpulse\s+quality\b/i.test(normText);
  if (hasPeripheralPulsePhrase) {
    if (!canonical.includes("pulse")) canonical.push("pulse");
  }

  if (
    /\b(?:muscle|muscles|epaxial|gluteal)\b.*\b(?:palpation|pa;pation|tone|pain|soreness|stiffness|hard|firm|cramp|tender)\b|\b(?:palpate|palpating)\b.*\b(?:muscles?|epaxial|gluteals?)\b/i.test(
      (text || "").toLowerCase()
    )
  ) {
    if (!canonical.includes("musculoskeletal")) canonical.push("musculoskeletal");
  }

  for (const tok of tokens) {
    // Trim unit-like suffixes such as mmhg or /min
    const plain = tok.replace(/mmhg$/i, "").replace(/\/.*/g, "");
    // Expand group tokens (e.g., 'vitals'). Never expand bare "exam" inside specific
    // phrases like "rebreathing bag exam" or "rectal exam" — only for explicit full-exam requests.
    if (GROUP_MAP[plain]) {
      const allowExamExpansion =
        plain !== "exam" ||
        tokens.length === 1 ||
        /\b(?:full|complete|entire|whole|all)\s+(?:physical\s+)?exam\b/i.test(normText);
      if (allowExamExpansion) {
        for (const g of GROUP_MAP[plain]) {
          if (!canonical.includes(g)) canonical.push(g);
        }
      }
      continue;
    }
    if (TOKEN_TO_CANONICAL[plain]) {
      const c = TOKEN_TO_CANONICAL[plain];
      // If user said "digital pulse", "jugular pulse", or "pulse ox(imetry)", do not map bare "pulse" to peripheral pulse
      if (
        c === "pulse" &&
        (hasDigitalPulsePhrase || hasJugularPulsePhrase || hasPulseOxPhrase) &&
        !hasPeripheralPulsePhrase
      ) {
        continue;
      }
      // Asking for "rectal temperature" should not also trigger rectal palpation.
      if (
        c === "rectal_palpation" &&
        plain === "rectal" &&
        hasRectalTempPhrase &&
        !/\brectal\s+(?:palp\w*|exam\w*)\b/i.test(normText)
      ) {
        continue;
      }
      // Asking for "skin tent" / "skin turgor" checks hydration, not dermatologic skin/coat exam.
      if (
        c === "skin" &&
        plain === "skin" &&
        hasSkinTentPhrase &&
        !/\b(?:coat|hair|integument|dermatolog\w*|lesions?|alopecia|pruritus|skin\s+(?:exam|check|condition))\b/i.test(
          normText,
        )
      ) {
        continue;
      }
      // Asking for "submandibular pulse" checks peripheral pulse, not submandibular lymph nodes.
      if (
        c === "lymph_nodes" &&
        plain === "submandibular" &&
        hasSubmandibularPulsePhrase &&
        !/\b(?:lymph|nodes?)\b/i.test(normText)
      ) {
        continue;
      }
      // Asking for "nostril flare" checks respiratory effort, not nasal discharge.
      if (
        c === "nasal_discharge" &&
        (plain === "nostril" || plain === "nostrils") &&
        hasNostrilFlarePhrase &&
        !/\b(?:nasal\s+(?:discharge|airflow|secretions?)|nares)\b/i.test(normText)
      ) {
        continue;
      }
      // Asking for "hoof testers" checks gait/lameness, not digital pulses.
      if (
        c === "digital_pulse" &&
        (plain === "hoof" || plain === "hooves") &&
        hasHoofTestersPhrase &&
        !hasDigitalPulsePhrase
      ) {
        continue;
      }
      // Asking for "abdominal effort" checks respiratory effort, not abdominal/GI exam.
      if (
        c === "abdomen" &&
        plain === "abdominal" &&
        hasAbdominalEffortPhrase &&
        !/\b(?:abdomen|gut|bowel|borborygmi|abdominal\s+(?:sounds?|auscultat\w*|exam\w*|palpat\w*|distension))\b/i.test(
          normText,
        )
      ) {
        continue;
      }
      // Asking for a specific organ auscultation ("respiratory auscultation", "thoracic auscultation",
      // "cardiac auscultation", "tracheal auscultation") must NOT also add bare "auscultation"
      // (which expands to both lungs AND heart!).
      if (
        c === "auscultation" &&
        (canonical.includes("thoracic_auscultation") ||
          canonical.includes("cardiac_auscultation") ||
          canonical.includes("tracheal_auscultation") ||
          canonical.includes("rebreathing"))
      ) {
        continue;
      }
      // Asking for "respiratory auscultation" or "respiratory effort" must NOT also pull in
      // respiratory rate unless the student actually asked for rate / RR / breaths.
      if (
        c === "respiratory_rate" &&
        (plain === "respiratory" || plain === "resp") &&
        (canonical.includes("thoracic_auscultation") || canonical.includes("respiratory_effort")) &&
        !/\b(?:rate|rr|breaths?|frequency|bpm|per\s+min)\b/i.test(normText)
      ) {
        continue;
      }
      // If user said "sinus percussion" / "thoracic percussion", do not leak abdominal percussion
      if (
        c === "abdomen" &&
        plain.startsWith("percus") &&
        (hasSinusPercussionPhrase ||
          /\b(?:thoracic|chest|lung|sinus|frontal|maxillary|facial|ensayos)\b/i.test(normText))
      ) {
        continue;
      }
      if (!canonical.includes(c)) canonical.push(c);
    } else {
      // Single-word alias matching only: never match a bare token against the first word
      // of a multi-word alias (e.g. "blood" must not trigger "blood pressure", and "heart"
      // must not trigger "heart sounds" / thoracic_auscultation).
      for (const [canon, aliases] of Object.entries(ALIAS_MAP)) {
        const hit = aliases.some((a) => {
          if (a.includes(" ")) {
            // Preserve legacy phrasing like "about respiratory and heart rate" where the
            // student says "respiratory ... rate" or "heart ... rate" across a conjunction.
            if (canon === "respiratory_rate" && (plain === "respiratory" || plain === "breathing") && /\brate\b/i.test(normText)) {
              return true;
            }
            if (canon === "heart_rate" && (plain === "heart" || plain === "cardiac") && /\b(?:rate|rhythm)\b/i.test(normText)) {
              return true;
            }
            return false;
          }
          if (a.length <= 2) {
            return plain === a;
          }
          return plain === a || (a.length >= 4 && plain.startsWith(a));
        });
        if (hit) {
          if (canon === "pulse" && hasDigitalPulsePhrase && !hasPeripheralPulsePhrase) {
            continue;
          }
          if (!canonical.includes(canon)) canonical.push(canon);
          break;
        }
      }
    }
  }

  const gutAuscultation = /\b(?:(?:gi|gastrointestinal|abdominal|bowel|gut|intestinal) auscultation|auscultation (?:of )?(?:the )?(?:gi|gastrointestinal|abdomen|bowel|gut|intestines))\b/.test(normText);
  if ((gutAuscultation || /\b(?:rumen (?:motility|turnover)|peristalsis)\b/.test(normText)) &&
      !canonical.includes("gut_sounds")) canonical.push("gut_sounds");
  if (canonical.includes("gut_sounds") && !/\b(?:palpat\w*|contour|distension|ballottement|ping|percussion|rumen fill)\b/.test(normText)
      && !/\b(?:full|complete|entire|whole|all)\s+(?:physical\s+)?exam\b/.test(normText)) {
    const idx = canonical.indexOf("abdomen");
    if (idx !== -1) canonical.splice(idx, 1);
  }

  // Disambiguate digital_pulse vs heart_rate: if digital pulses was asked, don't leak heart rate unless asked
  if (
    canonical.includes("digital_pulse") &&
    !isTprPhrase &&
    !/\b(?:heart|hr|cardiac|bpm)\b/i.test(normText)
  ) {
    const hrIdx = canonical.indexOf("heart_rate");
    if (hrIdx !== -1) canonical.splice(hrIdx, 1);
  }
  // Disambiguate specific organ auscultation vs bare "auscultation" and vs "respiratory_rate"
  if (
    canonical.includes("auscultation") &&
    (canonical.includes("thoracic_auscultation") ||
      canonical.includes("cardiac_auscultation") ||
      canonical.includes("tracheal_auscultation") ||
      canonical.includes("rebreathing") ||
      gutAuscultation)
  ) {
    const idx = canonical.indexOf("auscultation");
    if (idx !== -1) canonical.splice(idx, 1);
  }
  if (
    canonical.includes("respiratory_rate") &&
    (canonical.includes("thoracic_auscultation") || canonical.includes("respiratory_effort")) &&
    !isTprPhrase &&
    !/\b(?:rate|rr|r\s+r|breaths?|frequency|bpm|per\s+min|vitals?|obs|exam)\b/i.test(normText)
  ) {
    const idx = canonical.indexOf("respiratory_rate");
    if (idx !== -1) canonical.splice(idx, 1);
  }

  // Disambiguate digital_pulse vs peripheral pulse:
  if (canonical.includes("digital_pulse") && !hasPeripheralPulsePhrase && !isTprPhrase) {
    // If text only mentions digital pulse, do not leak peripheral pulse
    const stripped = normText.replace(/\b(?:digital|palmar|plantar|hoof|foot)\s+pulses?\b/g, "").trim();
    if (!/\bpulses?\b/i.test(stripped)) {
      const pIdx = canonical.indexOf("pulse");
      if (pIdx !== -1) canonical.splice(pIdx, 1);
    }
  }

  // Disambiguate heart_rate vs pulse: if heart rate was asked without pulses, don't leak pulse
  // (keep pulse for explicit TPR / cardiorespiratory / obs group shorthand).
  if (
    canonical.includes("heart_rate") &&
    !isTprPhrase &&
    !/\bobs\b/i.test(normText) &&
    !/\bpulses?\b/i.test(normText)
  ) {
    const pIdx = canonical.indexOf("pulse");
    if (pIdx !== -1) canonical.splice(pIdx, 1);
    const dpIdx = canonical.indexOf("digital_pulse");
    if (dpIdx !== -1) canonical.splice(dpIdx, 1);
  }

  return { raw: text, tokens, canonical };
}

export function matchPhysicalFindings(requested: RequestedKeys, findingsText: string): PhysMatchResult[] {
  const lines = (findingsText || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results: PhysMatchResult[] = [];

  for (const canon of requested.canonical) {
    const aliases = ALIAS_MAP[canon] ?? [];
    const matched: string[] = [];
    const loweredAliases = aliases.map((a) => a.toLowerCase());

    for (const line of lines) {
      const low = line.toLowerCase();
      // match if any alias appears as a whole phrase or as a substring to be tolerant
      // of ASR mis-transcriptions (e.g., 'was quotation' -> auscultation)
      if (
        loweredAliases.some((alias) => low.includes(alias)) ||
        loweredAliases.some((alias) => low.includes(alias.split(" ")[0]))
      ) {
        // Equine pulse distinction: digital pulse vs peripheral pulse isolation
        if (
          canon === "pulse" &&
          (low.includes("digit") || low.includes("hoof") || low.includes("palmar") || low.includes("plantar"))
        ) {
          continue;
        }
        if (
          canon === "digital_pulse" &&
          !low.includes("digit") &&
          !low.includes("hoof") &&
          !low.includes("palmar") &&
          !low.includes("plantar") &&
          !low.includes("foot") &&
          !low.includes("feet")
        ) {
          continue;
        }
        matched.push(line);
      }
    }

    results.push({ canonicalKey: canon, aliases, lines: matched });
  }

  return results;
}

export const PHYS_SYNONYMS: Record<string, string[]> = {
  rumen_turnover: ["rumen turnover", "rumen_turnover"],
  rumen_turnover_alt: [
    "rumen-turnover",
    "rumen turnover",
    "rumen_turnover",
  ],
  ballottement: ["ballottement", "ballottement was", "ballott"],
  temperature: ["temp", "temperature"],
  heart_rate: ["heart rate", "age aaron", "hr", "heartrate", "cardiac rate", "heart rhythm"],
  pulse: [
    "pulse",
    "pulses",
    "peripheral pulse",
    "peripheral pulses",
    "arterial pulse",
    "arterial pulses",
    "facial pulse",
    "transverse facial pulse",
    "submandibular pulse",
    "pulse quality",
    "pulse rate",
  ],
  respiratory_rate: ["respiratory rate", "respiration", "respirations", "resp rate", "resp", "rr", "r r"],
  blood_pressure: ["bp", "blood pressure", "mean arterial pressure"],
  mucous_membranes: [
    "mucous",
    "mucous membrane",
    "mucous membranes",
    "mucus",
    "mucus membrane",
    "mucus membranes",
    "mm",
    "m m",
    "mm color",
    "mm colour",
    "gums",
    "gum color",
    "gum colour",
  ],
  capillary_refill_time: ["crt", "c r t", "capillary refill", "capillary refill time", "capillary refuel", "cap refill", "refill time"],
  hydration: ["hydration", "hydration status", "dehydration", "dehydrated", "hydrated", "skin tent", "skin turgor", "turgor"],
  abdomen: ALIAS_MAP.abdomen,
  gut_sounds: ALIAS_MAP.gut_sounds,
  lymph_nodes: ["lymph nodes", "lymph node", "submandibular", "prescapular", "retropharyngeal"],
  demeanour: ["demeanour", "demeanor", "mentation", "attitude", "mental status"],
  thoracic_auscultation: [
    "lungs",
    "lung sounds",
    "lung auscultation",
    "respiratory auscultation",
    "thoracic auscultation",
    "pulmonary",
    "pulmonary auscultation",
    "chest auscultation",
    "chest sounds",
    "airway auscultation",
  ],
  cardiac_auscultation: [
    "cardiac auscultation",
    "heart auscultation",
    "heart sounds",
    "cardiac sounds",
    "murmur",
    "murmurs",
    "arrhythmia",
    "arrhythmias",
    "cardiovascular",
  ],
  thoracic_percussion: [
    "thoracic percussion",
    "chest percussion",
    "lung percussion",
    "pleural percussion",
  ],
  respiratory_effort: [
    "respiratory effort",
    "breathing effort",
    "abdominal effort",
    "heave line",
    "nostril flare",
    "dyspnoea",
    "dyspnea",
    "breathing pattern",
  ],
  body_condition: [
    "body condition",
    "body condition score",
    "bcs",
    "body weight",
  ],
  jugular_refill: [
    "jugular refill",
    "jugular fill",
    "jugular vein",
    "jugular veins",
    "jugular pulse",
  ],
  gait: [
    "gait",
    "lameness",
    "locomotion",
    "hoof testers",
    "hoof tester",
  ],
  larynx: [
    "larynx",
    "laryngeal palpation",
    "guttural pouch palpation",
    "thyroid",
    "parotid",
  ],
  spo2: [
    "spo2",
    "oxygen saturation",
    "pulse ox",
    "pulse oximetry",
  ],
  urine_output: [
    "urine output",
    "urination",
  ],
  tracheal_auscultation: [
    "tracheal auscultation",
    "tracheal sounds",
    "tracheal pinch",
    "tracheal reflex",
    "tracheal palpation",
    "cough reflex",
    "trachea",
    "tracheal",
    "windpipe",
    "upper airway auscultation",
  ],
  rebreathing: [
    "rebreathing",
    "rebreathing bag",
    "rebreathing bag test",
    "rebreathing back",
    "rebreathing back test",
    "rebreathing exam",
    "rebreathing examination",
    "rebreathing test",
    "rebreathe",
    "bag test",
  ],
  sinus_percussion: [
    "sinus percussion",
    "sinuses",
    "sinus",
    "frontal sinus",
    "maxillary sinus",
    "paranasal sinus",
    "facial percussion",
    "paranasal",
  ],
  nasal_discharge: [
    "nasal discharge",
    "nasal airflow",
    "nostrils",
    "nares",
  ],
  rectal_palpation: ["rectal palpation", "rectal exam", "rectal palp", "rectal", "feces", "faeces", "manure"],
  nasogastric_intubation: ["nasogastric intubation", "nasogastric tube", "ng tube", "ngt", "nasogastric"],
  abdominocentesis: ["abdominocentesis", "abdominal centesis", "abdo centesis"],
  musculoskeletal: [
    "musculoskeletal",
    "muscles",
    "muscle",
    "muscle palpation",
    "palpating muscles",
    "palpate muscles",
    "palpating the muscles",
    "palpate the muscles",
    "epaxial",
    "gluteal",
    "epaxial muscles",
    "gluteal muscles",
    "muscle tone",
    "muscle soreness",
    "muscle pain",
    "muscle stiffness",
    "cramping",
    "stiffness",
    "fasciculations",
    "muscle fasciculations",
    "limbs",
    "joints",
    "epaxials",
    "gluteals",
  ],
  neurological: [
    "neurological",
    "neuro",
    "cranial nerves",
    "reflexes",
    "ataxia",
    "proprioception",
    "menace",
    "pupillary",
  ],
  eyes: [
    "eyes",
    "eye",
    "ocular",
    "ophthalmic",
    "pupils",
    "sclera",
    "cornea",
    "conjunctiva",
    "vision",
  ],
  skin: [
    "skin",
    "integument",
    "coat",
    "hair",
    "dermatological",
    "lesions",
    "alopecia",
    "pruritus",
  ],
  oral: [
    "oral",
    "oral cavity",
    "oral exam",
    "oral examination",
    "dental",
    "dentition",
    "teeth",
    "mouth",
    "tongue",
    "pharynx",
  ],
  digital_pulse: [
    "digital pulse",
    "digital pulses",
    "palmar digital pulse",
    "plantar digital pulse",
    "digital arterial pulse",
    "hoof pulse",
    "hoof pulses",
    "foot pulse",
    "feet pulses",
    "bounding pulse",
    "bounding pulses",
    "bounding digital pulse",
    "bounding digital pulses",
    "hooves",
    "hoof",
  ],
};

export default { parseRequestedKeys, matchPhysicalFindings };
