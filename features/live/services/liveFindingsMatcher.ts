import { getVertexAISdk } from "@/app/api/_lib/vertex";
import { parseJsonFromLlm } from "@/app/api/case-intake/_lib/llm";
import { isPlaceholderCaseFieldValue } from "@/features/cases/utils/caseFieldPlaceholders";
import {
  normalizeSpokenNumbersToDigits,
  normalizeUnicodeDigits,
} from "@/features/live/utils/normalizeSpokenNumbers";
import {
  isResourceOrUrlEntry,
  stripUrlsAndCitations,
} from "@/features/live/utils/resultPanelGrouping";

export type SemanticFindingItem = {
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  sourceExcerpt?: string;
};

export type SemanticFindingsResponse = {
  items: SemanticFindingItem[];
  notRecorded: string[];
  usedLlm: boolean;
};

type GenerateTextFn = (opts: {
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  responseMimeType?: string;
}) => Promise<string>;

export function hasLlmCredentialsForFindings(): boolean {
  if (process.env.VITEST) return false;
  return Boolean(
    process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.OPENAI_API_KEY?.startsWith("AIza"),
  );
}

function prepareNumericText(text: string): string {
  // Normalize superscripts/subscripts (e.g. "10⁹" -> "109", "10¹²" -> "1012"),
  // convert "10^9" / "10⁹" consistently into "10^9" tokens, remove thousands
  // separator commas ("12,000" -> "12000"), and convert spelled-out numbers
  // ("thirteen" -> "13") so formatting differences never falsely reject real findings!
  const withPow = String(text || "")
    .replace(/10\s*[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => {
      const exp = normalizeUnicodeDigits(m.replace(/^10\s*/, ""));
      return `10^${exp}`;
    })
    .replace(/10\s*\^\s*(\d+)/g, "10^$1");
  return normalizeSpokenNumbersToDigits(normalizeUnicodeDigits(withPow)).replace(
    /(\d),(\d{3})(?!\d)/g,
    "$1$2",
  );
}

function normalizeForGrounding(s: string): string {
  return prepareNumericText(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ae/g, "e")
    .replace(/oe/g, "e")
    .replace(/[^a-z0-9.%^]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractNumericTokens(text: string): string[] {
  // Strip unit scientific-notation exponents ("10^9", "10^12", "10^6", "10^3") after normalizing
  // superscripts so differences like "x 10⁹/L" vs "x 10^9/L" never cause spurious rejections.
  const prepared = prepareNumericText(text).replace(/\b10\^(?:3|6|9|12)\b/g, " ");
  const matches = prepared.match(/\d+(?:\.\d+)?/g);
  return matches ? Array.from(new Set(matches)) : [];
}

/**
 * Verifies that every LLM-returned finding is genuinely grounded in the case
 * source text:
 * - Respects `physAllowed` and `diagAllowed` strictly.
 * - Rejects placeholder/empty strings.
 * - Ensures every numeric value in `value` appears inside the case record
 *   (so the model can NEVER fabricate a measurement like a fake heart rate or RR).
 * - Ensures `sourceExcerpt` (or significant words from `value`) overlaps the case text.
 */
export function verifySemanticFindings(params: {
  rawItems: unknown[];
  rawNotRecorded?: unknown[];
  sourceCorpus: string;
  physAllowed: boolean;
  diagAllowed: boolean;
  sanitizeValue?: (val: string, source: "physical" | "diagnostic") => string;
}): { items: SemanticFindingItem[]; notRecorded: string[] } {
  const { rawItems, rawNotRecorded = [], sourceCorpus, physAllowed, diagAllowed, sanitizeValue } = params;
  const normCorpus = normalizeForGrounding(sourceCorpus);
  const corpusNumbers = new Set(extractNumericTokens(sourceCorpus));

  // Also index normalized integer forms (e.g. "38.0" -> "38") for minor formatting diffs
  const corpusNumericValues = new Set(
    Array.from(corpusNumbers)
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n)),
  );

  const items: SemanticFindingItem[] = [];
  const seenLabels = new Set<string>();

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const rawLabel = typeof obj.label === "string" ? obj.label.trim() : "";
    const rawValue = typeof obj.value === "string" ? obj.value.trim() : "";
    const rawSource = String(obj.source ?? "").trim().toLowerCase();
    const rawExcerpt = typeof obj.sourceExcerpt === "string" ? obj.sourceExcerpt.trim() : "";

    if (!rawLabel || !rawValue) continue;
    if (rawSource !== "physical" && rawSource !== "diagnostic") continue;
    if (rawSource === "physical" && !physAllowed) continue;
    if (rawSource === "diagnostic" && !diagAllowed) continue;
    if (isPlaceholderCaseFieldValue(rawValue)) continue;
    // Strip inline URLs / Moredun citations BEFORE checking `isResourceOrUrlEntry`
    // so genuine results like "250 epg (see Moredun https://...)" are kept cleanly
    // while pure link entries become empty and get dropped.
    if (isResourceOrUrlEntry(rawLabel, "")) continue;
    const strippedValue = stripUrlsAndCitations(rawValue);
    if (!strippedValue) continue;
    if (isResourceOrUrlEntry(rawLabel, strippedValue)) continue;

    // Never return "not recorded" prose inside `items`; those belong in `notRecorded`
    if (/^(?:not recorded|no recorded value|not available|unavailable|none recorded|not documented|not stated|not performed|n\/a)\b/i.test(strippedValue)) {
      continue;
    }

    // 1. Numeric grounding check: every number in `strippedValue` must exist in the case text
    const valueNums = extractNumericTokens(strippedValue);
    const unverifiedNums = valueNums.filter((numStr) => {
      if (corpusNumbers.has(numStr)) return false;
      const parsed = Number(numStr);
      if (Number.isFinite(parsed) && corpusNumericValues.has(parsed)) return false;
      return true;
    });
    if (unverifiedNums.length > 0) {
      console.warn(
        `[live/findings] Semantic item dropped (unverified-number): label="${rawLabel}" unverified=[${unverifiedNums.join(",")}]`,
      );
      continue;
    }

    // 2. Excerpt / lexical grounding check
    const excerptNorm = normalizeForGrounding(rawExcerpt);
    let lexicallyGrounded = false;
    if (excerptNorm.length >= 4 && normCorpus.includes(excerptNorm)) {
      lexicallyGrounded = true;
    } else {
      const checkText = excerptNorm.length >= 6 ? excerptNorm : normalizeForGrounding(rawValue);
      const sigWords = checkText
        .split(" ")
        .filter((w) => w.length >= 4 && !["with", "from", "that", "this", "were", "have", "been", "mild", "normal"].includes(w));
      if (sigWords.length === 0) {
        // Short qualitative values like "WNL" / "4/4" / "16 bpm" — verify numbers or direct match
        lexicallyGrounded =
          valueNums.length > 0 ||
          (checkText.length >= 2 && normCorpus.includes(checkText));
      } else {
        const hitCount = sigWords.filter((w) => normCorpus.includes(w)).length;
        lexicallyGrounded = hitCount >= Math.max(1, Math.ceil(sigWords.length * 0.5));
      }
    }
    if (!lexicallyGrounded) {
      console.warn(
        `[live/findings] Semantic item dropped (ungrounded-excerpt): label="${rawLabel}"`,
      );
      continue;
    }

    const sanitizedValue = sanitizeValue ? sanitizeValue(strippedValue, rawSource) : strippedValue;
    const cleanedValue = normalizeSpokenNumbersToDigits(stripUrlsAndCitations(sanitizedValue));
    if (!cleanedValue.trim() || isResourceOrUrlEntry(rawLabel, cleanedValue)) continue;

    const dedupeKey = `${rawSource}:${normalizeForGrounding(rawLabel)}`;
    if (seenLabels.has(dedupeKey)) continue;
    seenLabels.add(dedupeKey);

    items.push({
      label: rawLabel.slice(0, 120),
      value: cleanedValue.trim(),
      source: rawSource,
      sourceExcerpt: rawExcerpt || undefined,
    });
  }

  const notRecorded: string[] = [];
  const seenMissing = new Set<string>();
  for (const entry of rawNotRecorded) {
    if (typeof entry !== "string") continue;
    const clean = entry.trim().slice(0, 100);
    if (!clean) continue;
    const norm = normalizeForGrounding(clean);
    if (!norm || seenMissing.has(norm)) continue;
    // Do not list an item as notRecorded if we already returned a real value for it
    if (items.some((it) => normalizeForGrounding(it.label) === norm)) continue;
    seenMissing.add(norm);
    notRecorded.push(clean);
  }

  return { items, notRecorded };
}

/**
 * Low-latency single-shot JSON call tailored for Live Result Panel lookups.
 * Avoids the multi-model retry + thinking cascade in `generateGeminiText`
 * (which could stall ~20 s when `gemini-flash-latest` thought without a
 * `thinkingBudget: 0` cap or retried 2x with backoff). Always enforces a hard
 * 3 s budget so the Result Panel stays snappy even on garbled voice ASR.
 */
async function generateFastFindingsJson(opts: {
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  responseMimeType?: string;
}): Promise<string> {
  const {
    prompt,
    temperature = 0,
    maxOutputTokens = 2048,
    timeoutMs = 3000,
    responseMimeType = "application/json",
  } = opts;

  const aiStudioKey =
    process.env.GEMINI_API_KEY ||
    (process.env.OPENAI_API_KEY?.startsWith("AIza") ? process.env.OPENAI_API_KEY : undefined);

  // Fast direct AI Studio call first when key is present (single shot, no thinking tokens, no 2s backoff)
  if (aiStudioKey) {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": aiStudioKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature,
            maxOutputTokens,
            responseMimeType,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Fast Gemini 2.5 Flash failed: ${res.status} ${detail.slice(0, 200)}`);
    }
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts ?? [];
    const text = parts.map((p: { text?: string }) => p.text ?? "").join("").trim();
    if (!text) throw new Error("Fast Gemini 2.5 Flash returned empty text");
    return text;
  }

  // Otherwise single-shot Vertex AI call with thinkingBudget: 0 and hard timeout
  const ai = await getVertexAISdk();
  const model = ai.getGenerativeModel({
    model: "gemini-2.5-flash",
    generationConfig: {
      temperature,
      maxOutputTokens,
      responseMimeType,
      thinkingConfig: { thinkingBudget: 0 },
    } as never,
  });
  const result = await Promise.race([
    model.generateContent(prompt),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Fast Vertex timed out after ${timeoutMs}ms`)), timeoutMs),
    ),
  ]);
  const text = (result as { response?: { text?: () => string } }).response?.text?.()?.trim() ?? "";
  if (!text) throw new Error("Fast Vertex returned empty text");
  return text;
}

/**
 * Fast, strictly-grounded semantic finding matcher for Live sessions.
 * Handles arbitrary educator case document structures AND voice-to-text ASR errors
 * (e.g. "rebreathing back test" -> rebreathing bag test, "Ensayos percusión" -> sinus percussion)
 * while enforcing strict selectivity, stage permissions, and zero hallucination.
 */
export async function matchFindingsSemantically(params: {
  studentRequestText: string;
  physicalExamText: string;
  diagnosticText: string;
  detailsText: string;
  descriptionText?: string;
  conditionText?: string;
  physAllowed: boolean;
  diagAllowed: boolean;
  sanitizeValue?: (val: string, source: "physical" | "diagnostic") => string;
  generateFn?: GenerateTextFn;
}): Promise<SemanticFindingsResponse> {
  const {
    studentRequestText,
    physicalExamText,
    diagnosticText,
    detailsText,
    descriptionText = "",
    conditionText = "",
    physAllowed,
    diagAllowed,
    sanitizeValue,
    generateFn,
  } = params;

  const requestClean = studentRequestText.trim();
  if (!requestClean || (!physAllowed && !diagAllowed)) {
    return { items: [], notRecorded: [], usedLlm: false };
  }

  if (!generateFn && !hasLlmCredentialsForFindings()) {
    return { items: [], notRecorded: [], usedLlm: false };
  }

  const validPhys = !isPlaceholderCaseFieldValue(physicalExamText) ? physicalExamText.trim() : "";
  const validDiag = !isPlaceholderCaseFieldValue(diagnosticText) ? diagnosticText.trim() : "";
  const validDetails = detailsText.trim().slice(0, 32_000);

  const sections: string[] = [];
  if (physAllowed && validPhys) {
    sections.push(`=== PHYSICAL EXAMINATION FINDINGS ===\n${validPhys}`);
  }
  if (diagAllowed && validDiag) {
    sections.push(`=== DIAGNOSTIC & LABORATORY RESULTS ===\n${validDiag}`);
  }
  if (validDetails) {
    sections.push(`=== FULL CLINICAL CASE RECORD ===\n${validDetails}`);
  }
  if (descriptionText.trim()) {
    sections.push(`=== CASE SUMMARY ===\n${descriptionText.trim()}`);
  }
  if (conditionText.trim()) {
    sections.push(`=== PRESENTING COMPLAINT ===\n${conditionText.trim()}`);
  }

  const sourceCorpus = sections.join("\n\n").trim();
  if (!sourceCorpus) {
    return { items: [], notRecorded: [], usedLlm: false };
  }

  const allowedScope =
    physAllowed && diagAllowed
      ? "BOTH physical examination findings (source: 'physical') AND laboratory/diagnostic/imaging/cytology results (source: 'diagnostic') are unlocked in this stage."
      : physAllowed
        ? "ONLY physical examination findings (source: 'physical') are unlocked in this stage. DO NOT return any laboratory, bloodwork, imaging, faecal, tracheal wash, BAL, or diagnostic test results."
        : "ONLY laboratory/diagnostic/imaging/cytology results (source: 'diagnostic') are unlocked in this stage. DO NOT return any physical examination findings or vital signs.";

  const prompt = [
    "You are a strict veterinary clinical results lookup engine powering a student's Result Panel.",
    "Return STRICT JSON ONLY with shape:",
    '{ "items": [{ "label": string, "value": string, "source": "physical" | "diagnostic", "sourceExcerpt": string }], "notRecorded": string[] }',
    "",
    "RULES (FOLLOW EVERY SINGLE ONE STRICTLY):",
    "1. VOICE ASR TOLERANCE: The student's message comes from live speech-to-text and may contain phonetic errors, shorthand, or accidental non-English/Spanish words that sound like English veterinary terms (e.g. 'rebreathing back test' = rebreathing bag test; 'Ensayos percusión' = and sinus percussion; 'age Aaron' = heart rate / HR; 'was quotation' = auscultation; 'respirate' = respiratory; 'trach wash' / 'TTA' / 'TTW' = tracheal wash / aspirate; 'BAL' / 'BALF' = bronchoalveolar lavage; 'FWEC' / 'FEC' = faecal worm egg count; 'Berman' / 'Bearman' / 'Baerman' = Baermann test). Reconstruct the student's actual clinical intent phonetically.",
    "2. EXPLICIT REQUESTS ONLY (ZERO UNREQUESTED LEAKS): Return ONLY the exact vital signs, physical exam findings, or diagnostic tests/panels the student explicitly asked for. Never volunteer adjacent or unrelated findings! For example:",
    "   - 'rebreathing back test' is a respiratory rebreathing bag test — NEVER return musculoskeletal/back exam!",
    "   - 'tracheal auscultation' is a physical exam finding — NEVER return tracheal wash cytology, Total Protein, Urea, or bloodwork!",
    "   - Asking for 'heart rate' alone must NOT return peripheral pulse or digital pulse.",
    "   - Asking for 'digital pulses' alone must NOT return heart rate or peripheral pulse.",
    "   - Asking for 'blood work' / 'bloods' / 'routine blood tests' returns haematology + biochemistry.",
    "   - Asking for a specific analyte (e.g. 'CK' or 'calcium') returns ONLY that analyte.",
    "   - Asking for 'vitals' / 'vital signs' / 'physical parameters' returns temperature, heart rate, respiratory rate, pulse/MM/CRT if recorded (NOT musculoskeletal or lab tests).",
    "   - Greetings ('hello', 'hi Sarah'), filler ('I want to know', 'thanks'), or availability questions ('what labs do we have?') MUST return { \"items\": [], \"notRecorded\": [] }.",
    `3. STAGE PERMISSIONS: ${allowedScope}`,
    "4. EXACT RECORDED PATIENT VALUES ONLY (ZERO HALLUCINATION & ZERO COMMENTARY): Copy the patient's exact recorded measurement/observation with units from the case record. Always write numeric values using Arabic numerals/digits (e.g. '13', '16 breaths/min', '37.9 °C', '150 epg'), NEVER spelled-out words ('thirteen', 'sixteen'). Prefer the patient's concrete measured value (e.g. '16 breaths/min') over generic reference ranges (e.g. '8-16 breaths/min'). You may include the reference interval in parentheses ONLY alongside the measured patient value if present in the record. NEVER invent or assume normal values if a finding is not written in the case record. NEVER extract clinical guidance notes (e.g. CANTER/Moredun guidance on egg shedding or test limitations), bibliography citations, teaching-case descriptions, or image/specimen provenance notes as patient results.",
    "5. VERBATIM `sourceExcerpt`: For each item in `items`, copy a short exact verbatim phrase from the case record containing that finding.",
    "6. `notRecorded`: If the student explicitly asked for a specific exam parameter or diagnostic test that IS allowed in this stage, EXCEPT it is genuinely NOT documented anywhere in the case record (e.g. sinus percussion was never performed/recorded), add its clean English name (e.g. 'Sinus percussion') to `notRecorded` and DO NOT put a made-up value in `items`.",
    "7. NO DIAGNOSIS SPOILERS: Strip final diagnosis conclusions (e.g. 'consistent with lungworm', 'diagnostic of RAO') so the student sees raw findings/observations only.",
    "8. GRANULAR ITEMS: Return one separate item per requested parameter/test with a clean, concise label (e.g. 'Respiratory rate', 'Respiratory auscultation', 'Tracheal auscultation', 'Rebreathing bag examination', 'Sinus percussion').",
    "",
    "STUDENT VOICE TRANSCRIPT TO NURSE/LAB:",
    requestClean,
    "",
    "CASE RECORD:",
    sourceCorpus,
  ].join("\n");

  try {
    const runner = generateFn ?? generateFastFindingsJson;
    const rawText = await runner({
      prompt,
      temperature: 0,
      maxOutputTokens: 2048,
      timeoutMs: 3000,
      responseMimeType: "application/json",
    });

    const parsed = parseJsonFromLlm<{
      items?: unknown[];
      notRecorded?: unknown[];
    }>(rawText);

    const verified = verifySemanticFindings({
      rawItems: Array.isArray(parsed?.items) ? parsed.items : [],
      rawNotRecorded: Array.isArray(parsed?.notRecorded) ? parsed.notRecorded : [],
      sourceCorpus,
      physAllowed,
      diagAllowed,
      sanitizeValue,
    });

    return {
      items: verified.items,
      notRecorded: verified.notRecorded,
      usedLlm: true,
    };
  } catch (err) {
    console.warn(
      "[live/findings] Semantic matcher unavailable, falling back to deterministic parser:",
      err instanceof Error ? err.message : err,
    );
    return { items: [], notRecorded: [], usedLlm: false };
  }
}
