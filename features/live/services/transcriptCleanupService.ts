import { getVertexAISdk } from "@/app/api/_lib/vertex";
import { parseJsonFromLlm } from "@/app/api/case-intake/_lib/llm";
import {
  isLikelyNonEnglish,
  UNRECOGNIZED_VOICE_PLACEHOLDER,
} from "../utils/transcriptLanguage";
import { classifyFindingPanel } from "../utils/resultPanelGrouping";

export type CleanupTranscriptEntry = {
  speaker: "user" | "persona";
  text: string;
  timestamp: number;
  roleKey?: string;
  sourceIndex?: number;
  rawText?: string;
};

export type TranscriptRepairRecord = {
  /** 1-based turn number inside the normalized transcript. */
  turn: number;
  /** Original 0-based index inside the incoming `messages` / `transcript` array, when known. */
  sourceIndex?: number;
  original: string;
  cleaned: string;
  source: "deterministic" | "llm";
};

export type FeedbackRevealedFinding = {
  label: string;
  source: "physical" | "diagnostic";
  panelTitle?: string;
  stageIndex?: number;
};

type GenerateJsonFn = (opts: {
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  responseMimeType?: string;
}) => Promise<string>;

const DETERMINISTIC_VET_ASR_RULES: ReadonlyArray<{ pattern: RegExp; replace: string }> = [
  { pattern: /\b(fa?ecal)\s+warm(?:\s+up)?\s+egg\s+counts?\b/gi, replace: "faecal worm egg count" },
  { pattern: /\bwarm(?:\s+up)?\s+egg\s+counts?\b/gi, replace: "worm egg count" },
  { pattern: /\b(?:f\s*\.\s*w\s*\.\s*e\s*\.\s*c\.?|f\s+w\s+e\s+c|fweck|eff\s+weck)\b/gi, replace: "FWEC" },
  {
    pattern:
      /\bbear\s+man(?:n)?(?:'s)?(?=\s+(?:test|technique|sedimentation|method|fa?ecal|exam|analysis|result|results|now|please|as\s+well|too)\b|[.,!?;:]|\s*$)/gi,
    replace: "Baermann",
  },
  {
    pattern: /\bbar\s+man(?:n)?(?:'s)?(?=\s+(?:test|technique|sedimentation|method|fa?ecal)\b)/gi,
    replace: "Baermann",
  },
  { pattern: /\b(?:broncho[\s-]*alveoli|bronchial\s+alveolar)\s+lavage\b/gi, replace: "bronchoalveolar lavage" },
  { pattern: /\btrachea\s+(wash|aspirate)\b/gi, replace: "tracheal $1" },
  { pattern: /\bh(?:a)?ema\s+tology\b/gi, replace: "haematology" },
  { pattern: /\bbio\s+chemistry\b/gi, replace: "biochemistry" },
  { pattern: /\b(?:oscultation|osculation|auscaltation)\b/gi, replace: "auscultation" },
  { pattern: /\b(?:borbo\s*rigmi|borborigmy)\b/gi, replace: "borborygmi" },
  { pattern: /\b(?:eosino\s*fills?|eosin\s+o\s*phils?)\b/gi, replace: "eosinophils" },
  { pattern: /\b(?:fibri\s*nogen|fibrogen)\b/gi, replace: "fibrinogen" },
  { pattern: /\b(?:strong\s+iles?|strong\s*giles?)\b/gi, replace: "strongyles" },
  { pattern: /\b(?:cyatho\s*stomes?|sigh\s+atho\s*stomes?)\b/gi, replace: "cyathostomins" },
  { pattern: /\bdictyo\s*caulus\s+arn\s*field\s*(?:i|y|ee)\b/gi, replace: "Dictyocaulus arnfieldi" },
  { pattern: /\bdictyo\s*caulus\b/gi, replace: "Dictyocaulus" },
  { pattern: /\blung\s+warm(s)?\b/gi, replace: "lungworm$1" },
  { pattern: /\bround\s+warm(s)?\b/gi, replace: "roundworm$1" },
  { pattern: /\btape\s+warm(s)?\b/gi, replace: "tapeworm$1" },
  { pattern: /\bred\s+warm(s)?\b/gi, replace: "redworm$1" },
  { pattern: /\bparasite\s+warm(s)?\b/gi, replace: "parasite worm$1" },
  { pattern: /\bcapillary\s+refuel\s+time\b/gi, replace: "capillary refill time" },
  { pattern: /\bmucus\s+membrane(s)?\b/gi, replace: "mucous membrane$1" },
  { pattern: /\bpacked\s+sale\s+volume\b/gi, replace: "packed cell volume" },
  { pattern: /\babdomino\s+centesis\b/gi, replace: "abdominocentesis" },
  { pattern: /\bthoraco\s+centesis\b/gi, replace: "thoracocentesis" },
  { pattern: /\bserum\s+amyloid\s+hey\b/gi, replace: "serum amyloid A" },
  { pattern: /\burinal\s+ysis\b/gi, replace: "urinalysis" },
];

/**
 * Applies fast (<1 ms), strictly phonetic, zero-hallucination fixes for recurring
 * veterinary speech-to-text mis-transcriptions.
 */
export function applyDeterministicVetAsrFixes(rawText: string): string {
  if (!rawText || typeof rawText !== "string") return "";
  let out = rawText;
  for (const rule of DETERMINISTIC_VET_ASR_RULES) {
    out = out.replace(rule.pattern, rule.replace);
  }
  return out;
}

const KNOWN_CLINICAL_ACRONYM_RE =
  /\b(?:FWEC|FEC|BAL|TW|TTW|PCV|HCT|RBC|WBC|MCV|MCH|MCHC|RDW|PLT|AST|GGT|GLDH|ALP|ALT|LDH|SDH|CK|CPK|SAA|BUN|TP|TPP|CRT|ECG|EKG|PCR|USG|BHB|NEFA|ACTH|TRH|PPID|EMS|RAO|IAD|EIPH|EHV|EIA|ELISA|NSAID|IV|IM|PO|SQ|SC|SID|BID|TID|QID|IgE|IgG|IgA|IgM|PaO2|PaCO2|SpO2|FiO2|CSF|CT|MRI)\b/g;

const VET_DOMAIN_WORD_RE =
  /\b[A-Za-z][a-z]{3,}(?:osis|itis|aemia|emia|uria|scopy|centesis|graphy|tology|logy|mectin|bendazole|prazole|cillin|mycin|floxacin|cycline|stomin|stome|strongyle|caulus|philia|penia|megaly|pathy|lysis|plasia|rrhoea|rrhea|pnoea|pnea|cardia|brady|tachy|parasit\w*|helminth\w*|larva\w*|bronch\w*|trache\w*|auscult\w*|percuss\w*|palpat\w*|eosinophil\w*|neutrophil\w*|lymphocyte\w*|monocyte\w*|basophil\w*|fibrinogen|albumin|globulin|bilirubin|creatinine|baermann|faecal|fecal|ivermectin|moxidectin|fenbendazole|pyrantel|praziquantel|dexamethasone|prednisolone|clenbuterol|flunixin|phenylbutazone|meloxicam)\b/gi;

const BINOMIAL_RE = /\b([A-Z][a-z]{3,})\s+([a-z]{4,})\b/g;

const BINOMIAL_STOP_FIRST = new Set([
  "Stage",
  "Case",
  "Part",
  "Table",
  "Total",
  "Serum",
  "Blood",
  "Heart",
  "White",
  "Red",
  "Packed",
  "Normal",
  "Reference",
  "Clinical",
  "Physical",
  "Initial",
  "Final",
  "Chronic",
  "Acute",
  "Direct",
  "Indirect",
  "Bile",
  "Urine",
  "Faecal",
  "Fecal",
  "Equine",
  "Canine",
  "Feline",
  "Bovine",
  "Ovine",
  "Horse",
  "Donkey",
  "Pony",
  "Student",
  "Tutor",
  "Nurse",
  "Owner",
  "Doctor",
  "Discuss",
  "Explain",
  "Consider",
  "Review",
  "Summary",
  "History",
  "Learning",
  "Expected",
  "Suggested",
  "Further",
  "When",
  "What",
  "Where",
  "Which",
  "With",
  "After",
  "Before",
  "During",
  "Since",
  "Because",
  "There",
  "These",
  "Those",
  "Their",
  "This",
  "That",
  "Some",
  "Most",
  "More",
  "Mild",
  "Moderate",
  "Severe",
]);

/**
 * Extracts up to `maxTerms` high-signal veterinary vocabulary terms directly from
 * the case record and actually released Result Panel findings so transcript repair
 * knows the exact test names, analytes, drugs, and parasite/species terminology.
 */
export function extractCaseVeterinaryGlossary(
  caseRow: Record<string, unknown> | null,
  revealedFindings: ReadonlyArray<FeedbackRevealedFinding> = [],
  maxTerms = 80,
): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];

  const add = (raw: string) => {
    if (terms.length >= maxTerms) return;
    const cleaned = raw.replace(/\s+/g, " ").replace(/^[-•*:\s]+|[-•*:\s.,;]+$/g, "").trim();
    if (cleaned.length < 2 || cleaned.length > 52) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(cleaned);
  };

  // 1. Prioritize exact labels/panels actually obtained during this session
  for (const f of revealedFindings) {
    if (f.panelTitle) add(f.panelTitle);
    if (f.label) add(f.label);
  }

  if (!caseRow) return terms;

  const textParts = [
    caseRow.species,
    caseRow.category,
    caseRow.condition,
    caseRow.title,
    caseRow.description,
    caseRow.physical_exam_findings,
    caseRow.diagnostic_findings,
    caseRow.learning_objectives,
    caseRow.details,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.slice(0, 12_000));

  const corpus = textParts.join("\n");
  if (!corpus) return terms;

  // 2. Species / condition explicitly
  if (typeof caseRow.species === "string") add(caseRow.species);
  if (typeof caseRow.condition === "string") add(caseRow.condition);

  // 3. Known clinical acronyms appearing in this case
  for (const m of corpus.matchAll(KNOWN_CLINICAL_ACRONYM_RE)) {
    add(m[0]);
  }

  // 4. Italicized or Latin binomial pathogen/parasite names (e.g. *Dictyocaulus arnfieldi*)
  for (const m of corpus.matchAll(/\*([A-Z][a-z]{3,}\s+[a-z]{3,})\*/g)) {
    add(m[1]);
  }
  for (const m of corpus.matchAll(BINOMIAL_RE)) {
    const genus = m[1];
    const epithet = m[2];
    if (
      !BINOMIAL_STOP_FIRST.has(genus) &&
      /(?:us|is|a|um|es|ae|ii?)$/i.test(genus) &&
      /(?:i|is|us|um|a|ae|es|orum|ensis|alis)$/i.test(epithet)
    ) {
      add(`${genus} ${epithet}`);
    }
  }

  // 5. Clinical parameter keys from "Parameter: value" or markdown table first column
  for (const line of corpus.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|")) {
      const cells = trimmed.split("|").map((c) => c.replace(/\*\*/g, "").trim()).filter(Boolean);
      if (
        cells.length >= 2 &&
        cells[0].length >= 2 &&
        cells[0].length <= 42 &&
        !/^(?:parameter|test|analyte|stage|time|duration|[-:]+)$/i.test(cells[0]) &&
        /\d/.test(cells[1])
      ) {
        add(cells[0]);
      }
      continue;
    }
    const kv = trimmed.match(/^[-*•\s]*([A-Za-z][A-Za-z0-9 /()'-]{1,36}):\s*(.+)$/);
    if (kv && /\d/.test(kv[2]) && !/^(?:stage|part|time|duration|turn|age|date|step)\b/i.test(kv[1])) {
      add(kv[1]);
    }
  }

  // 6. Veterinary/medical domain vocabulary terms
  for (const m of corpus.matchAll(VET_DOMAIN_WORD_RE)) {
    add(m[0]);
  }

  return terms;
}

/**
 * Formats the ground-truth list of Result Panel findings released during a Live
 * session into a compact grouped summary for the feedback prompt.
 */
export function formatResultPanelAuditTrail(
  revealedFindings: ReadonlyArray<FeedbackRevealedFinding>,
): string {
  if (!Array.isArray(revealedFindings) || revealedFindings.length === 0) return "";

  const groups = new Map<string, { title: string; order: number; labels: string[]; seen: Set<string> }>();
  for (const item of revealedFindings) {
    const label = typeof item?.label === "string" ? item.label.trim() : "";
    if (!label) continue;
    const source: "physical" | "diagnostic" = item.source === "physical" ? "physical" : "diagnostic";
    const classified = classifyFindingPanel({ label, source });
    const title = (typeof item.panelTitle === "string" && item.panelTitle.trim()) || classified.title;
    const key = title.toLowerCase();
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = { title, order: classified.order, labels: [], seen: new Set() };
      groups.set(key, bucket);
    }
    const lk = label.toLowerCase();
    if (!bucket.seen.has(lk)) {
      bucket.seen.add(lk);
      bucket.labels.push(label);
    }
  }

  if (groups.size === 0) return "";

  const sorted = Array.from(groups.values()).sort((a, b) => a.order - b.order);
  const lines = sorted.map((g) => {
    const preview = g.labels.slice(0, 14).join(", ");
    const extra = g.labels.length > 14 ? `, +${g.labels.length - 14} more` : "";
    if (g.labels.length === 1 && g.labels[0].toLowerCase() === g.title.toLowerCase()) {
      return `- ${g.title}`;
    }
    return `- ${g.title} (${g.labels.length} item${g.labels.length === 1 ? "" : "s"}: ${preview}${extra})`;
  });

  return [
    "RESULT PANEL AUDIT TRAIL (GROUND TRUTH — exam parameters and diagnostic tests actually released into the student's Result Panel during this session; credit the student for obtaining these even if speech-to-text mangled the spoken test name):",
    ...lines,
  ].join("\n");
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Code-enforced anti-hallucination validator for an LLM-proposed transcript repair.
 * Prevents the model from fabricating new clinical reasoning, rewriting whole sentences,
 * outputting foreign-script noise, or prepending speaker labels.
 */
export function shouldAcceptLlmTranscriptRepair(original: string, candidate: string): boolean {
  const orig = String(original || "").trim();
  const cand = String(candidate || "").trim();
  if (!orig || !cand || cand === orig) return false;
  if (/^(?:turn\s+\d+\s*\||student\s*:|veterinarian\s*:|nurse\s*:)/i.test(cand)) return false;
  if (isLikelyNonEnglish(cand)) return false;

  const origWasBroken =
    orig === UNRECOGNIZED_VOICE_PLACEHOLDER || isLikelyNonEnglish(orig);

  if (origWasBroken) {
    // Never invent a full multi-clause student speech out of thin air for a dropped turn.
    // Only accept the neutral placeholder or a concise bracketed context cue.
    if (cand === UNRECOGNIZED_VOICE_PLACEHOLDER) return orig !== UNRECOGNIZED_VOICE_PLACEHOLDER;
    return /^\[inaudible\s*[—–-]\s*context suggests:\s*[^\[\]]{2,95}\]$/i.test(cand);
  }

  // For normal English turns, allow phonetic/terminology fixes (e.g. "warm up egg count" ->
  // "worm egg count", "dictyo..." -> "Dictyocaulus arnfieldi"), blocking major expansion or truncation.
  const maxLen = Math.ceil(orig.length * 1.45) + 25;
  const minLen = Math.max(2, Math.floor(orig.length * 0.55));
  if (cand.length > maxLen || cand.length < minLen) return false;

  const origWords = wordCount(orig);
  const candWords = wordCount(cand);
  const maxWords = Math.ceil(origWords * 1.4) + 3;
  const minWords = Math.max(1, Math.floor(origWords * 0.6));
  if (candWords > maxWords || candWords < minWords) return false;

  return true;
}

function hasFastGeminiCredentials(): boolean {
  if (process.env.VITEST) return false;
  return Boolean(
    process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.OPENAI_API_KEY?.startsWith("AIza"),
  );
}

/**
 * Single-shot low-latency Gemini 2.5 Flash JSON call (`thinkingBudget: 0`, no retries)
 * so transcript cleanup adds ~1–2 s max and falls back gracefully on timeout.
 */
async function generateFastCleanupJson(opts: {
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
    timeoutMs = 4500,
    responseMimeType = "application/json",
  } = opts;

  const aiStudioKey =
    process.env.GEMINI_API_KEY ||
    (process.env.OPENAI_API_KEY?.startsWith("AIza") ? process.env.OPENAI_API_KEY : undefined);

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
      throw new Error(`Fast cleanup Gemini failed: ${res.status}`);
    }
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts ?? [];
    return parts.map((p: { text?: string }) => p.text ?? "").join("").trim();
  }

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
      setTimeout(() => reject(new Error(`Fast cleanup timed out after ${timeoutMs}ms`)), timeoutMs),
    ),
  ]);
  return ((result as { response?: { text?: () => string } }).response?.text?.() ?? "").trim();
}

const MAX_LLM_CLEANUP_TURNS = 200;

/**
 * Non-destructively repairs phonetic veterinary ASR errors and wrong-language glitches
 * in `speaker === "user"` turns before Live feedback generation.
 *
 * Step 1: Instant deterministic phonetic fixes (<1 ms).
 * Step 2: Fast, hard-capped single-shot Gemini Flash pass seeded with the case's own
 *         veterinary glossary and the simulated Tutor/Nurse replies (who heard raw audio).
 *         Strictly bounded by `shouldAcceptLlmTranscriptRepair` so no reasoning is invented.
 *
 * Original raw ASR text is preserved in `entry.rawText` whenever a turn changes.
 */
export async function cleanupLiveTranscriptForFeedback(params: {
  entries: ReadonlyArray<CleanupTranscriptEntry>;
  caseRow: Record<string, unknown> | null;
  revealedFindings?: ReadonlyArray<FeedbackRevealedFinding>;
  generateJson?: GenerateJsonFn;
  timeoutMs?: number;
}): Promise<{
  entries: CleanupTranscriptEntry[];
  repairs: TranscriptRepairRecord[];
  usedLlm: boolean;
}> {
  const { caseRow, revealedFindings = [], generateJson, timeoutMs = 4500 } = params;

  const working: CleanupTranscriptEntry[] = params.entries.map((e) => ({ ...e }));
  const repairsByIdx = new Map<number, TranscriptRepairRecord>();

  // Step 1: Deterministic phonetic veterinary fixes on Student turns
  let userTurnCount = 0;
  for (let i = 0; i < working.length; i++) {
    const entry = working[i];
    if (entry.speaker !== "user") continue;
    userTurnCount += 1;
    const rawOriginal = entry.text;
    const fixed = applyDeterministicVetAsrFixes(rawOriginal);
    if (fixed !== rawOriginal) {
      entry.rawText = rawOriginal;
      entry.text = fixed;
      repairsByIdx.set(i, {
        turn: i + 1,
        ...(typeof entry.sourceIndex === "number" ? { sourceIndex: entry.sourceIndex } : {}),
        original: rawOriginal,
        cleaned: fixed,
        source: "deterministic",
      });
    }
  }

  // Step 2: Optional fast single-shot case-aware Flash JSON cleanup pass
  let usedLlm = false;
  const caller = generateJson ?? (hasFastGeminiCredentials() ? generateFastCleanupJson : null);

  if (caller && userTurnCount > 0) {
    try {
      const glossary = extractCaseVeterinaryGlossary(caseRow, revealedFindings);
      const windowCount = Math.min(working.length, MAX_LLM_CLEANUP_TURNS);
      const formattedLines: string[] = [];
      for (let i = 0; i < windowCount; i++) {
        const e = working[i];
        const tag = e.speaker === "user" ? "STUDENT" : (e.roleKey ? `PERSONA(${e.roleKey})` : "PERSONA");
        const snippet = e.text.replace(/\s+/g, " ").trim().slice(0, 500);
        formattedLines.push(`T${i + 1} [${tag}]: ${snippet}`);
      }

      const glossaryBlock =
        glossary.length > 0
          ? `CASE VETERINARY GLOSSARY (prefer these exact terms when phonetically matching a garbled student word):\n${glossary.join(", ")}\n\n`
          : "";

      const prompt = [
        "You are a conservative speech-to-text (ASR) proofreader for a veterinary voice simulation transcript.",
        "IMPORTANT: The simulated PERSONA (Tutor, Nurse, Owner) heard the student's RAW AUDIO directly, whereas STUDENT text came from a noisy side-channel transcriber.",
        "",
        "RULES (STRICT — DO NOT INVENT CONTENT):",
        "1. Inspect ONLY STUDENT turns. NEVER edit PERSONA turns.",
        "2. Return ONLY STUDENT turns that contain an obvious phonetic ASR error, misspelled veterinary/Latin/drug/test term, or wrong-language hallucination (e.g. Swedish/Korean/nonsense).",
        "3. Fix ONLY the garbled word(s) so they match the intended English veterinary term using sound similarity, the case glossary, and the immediately following PERSONA reply.",
        "4. NEVER rephrase fluent student prose, NEVER fix minor grammar, NEVER add extra clinical reasoning, differentials, or justifications the student did not say, and NEVER shorten or summarize.",
        `5. If a STUDENT turn is "${UNRECOGNIZED_VOICE_PLACEHOLDER}" or an unrelated foreign-language hallucination with NO phonetic English match: ONLY if the immediately following PERSONA reply explicitly echoes a specific brief term/request, output "[inaudible — context suggests: <short term/topic>]"; otherwise output "${UNRECOGNIZED_VOICE_PLACEHOLDER}" (or omit if already placeholder).`,
        '6. Output valid JSON ONLY as an array: [{"turn": 3, "cleaned": "..."}]. If no STUDENT turns need repair, output [].',
        "",
        glossaryBlock + "TRANSCRIPT:",
        formattedLines.join("\n"),
      ].join("\n");

      const rawJson = await caller({
        prompt,
        temperature: 0,
        maxOutputTokens: 2048,
        timeoutMs,
        responseMimeType: "application/json",
      });

      const parsed = parseJsonFromLlm(rawJson);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { repairs?: unknown }).repairs)
          ? (parsed as { repairs: unknown[] }).repairs
          : [];

      usedLlm = true;

      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const turnNum = Number((item as { turn?: unknown }).turn);
        const cleanedRaw = (item as { cleaned?: unknown }).cleaned;
        if (!Number.isInteger(turnNum) || turnNum < 1 || turnNum > windowCount) continue;
        if (typeof cleanedRaw !== "string") continue;
        const idx = turnNum - 1;
        const target = working[idx];
        if (!target || target.speaker !== "user") continue;

        // Avoid overwriting very long truncated user turns (>500 chars) with truncated output
        if (target.text.length > 500) continue;

        const cleaned = cleanedRaw.replace(/\s+/g, " ").trim();
        if (!shouldAcceptLlmTranscriptRepair(target.text, cleaned)) continue;

        const trueOriginal = target.rawText ?? target.text;
        target.rawText = trueOriginal;
        target.text = cleaned;
        repairsByIdx.set(idx, {
          turn: turnNum,
          ...(typeof target.sourceIndex === "number" ? { sourceIndex: target.sourceIndex } : {}),
          original: trueOriginal,
          cleaned,
          source: "llm",
        });
      }
    } catch (err) {
      // Never block or fail feedback generation if cleanup times out or fails
      console.warn(
        "[live/feedback] Transcript cleanup pass skipped:",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // Fallback for any remaining untranslated Latin/non-Latin hallucination when LLM was unavailable
  for (let i = 0; i < working.length; i++) {
    const entry = working[i];
    if (entry.speaker !== "user") continue;
    if (entry.text !== UNRECOGNIZED_VOICE_PLACEHOLDER && isLikelyNonEnglish(entry.text)) {
      const trueOriginal = entry.rawText ?? entry.text;
      entry.rawText = trueOriginal;
      entry.text = UNRECOGNIZED_VOICE_PLACEHOLDER;
      repairsByIdx.set(i, {
        turn: i + 1,
        ...(typeof entry.sourceIndex === "number" ? { sourceIndex: entry.sourceIndex } : {}),
        original: trueOriginal,
        cleaned: UNRECOGNIZED_VOICE_PLACEHOLDER,
        source: "deterministic",
      });
    }
  }

  const repairs = Array.from(repairsByIdx.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, r]) => r);

  return { entries: working, repairs, usedLlm };
}
