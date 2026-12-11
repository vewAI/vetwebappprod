/**
 * Structured diagnostic test chunks.
 *
 * A case stores one `StructuredFindingBlock` per requested test so the live
 * nurse / lab technician can release only the block the student asked for.
 * The array lives inside the existing `cases.settings` JSON column
 * (`settings.structured_findings`), so there is no new SQL table or RLS change.
 *
 * Backward compatibility: `cases.diagnostic_findings` keeps a readable text
 * version. When a legacy case has no structured blocks, the live lookup falls
 * back to the existing free-text parser.
 */

import {
  isInstructionOrNarrativeProseChunk,
  isNonClinicalCommentaryOrMetadata,
  stripNonClinicalMetadataSections,
} from "@/features/live/utils/resultPanelGrouping";

export interface StructuredFindingBlock {
  /** Normalized slug, e.g. "haematology", "biochemistry", "abdominal_ultrasound". */
  id: string;
  /** Human-readable heading, e.g. "Haematology (CBC)". */
  title: string;
  /** The clinical results for that test. */
  content: string;
}

export const STRUCTURED_FINDINGS_SETTINGS_KEY = "structured_findings";

const GENERIC_BLOCK_ID = "diagnostic_results";
const GENERIC_BLOCK_TITLE = "Diagnostic Results";

const KNOWN_HEADING_RE =
  /(?:ha?ematolog\w*|\bcbc\b|blood\s+(?:count|film|smear)|biochem\w*|serum\s+chem\w*|chemistr\w*|\bchem\b|electroly\w*|urinal\w*|urine(?:\s+(?:analysis|culture|sediment))?|\bculture\b|cytolog\w*|histopath\w*|microbiolog\w*|\bpcr\b|radiograph\w*|x\s*-?\s*rays?|ultrasou?n?d\w*|echocardiogra\w*|endoscop\w*|bronchoscop\w*|trach(?:eal)?\s+(?:wash|aspirate)|\bbal\b|bronchoalveolar|fa?ecal\s+(?:worm\s+)?egg|\bfwec\b|\bfec\b|baermann|coagulat\w*|\bpt\b|\baptt\b|blood\s+gas|fibrinogen|serum\s+amyloid|acth|insulin|thyroid|\bt4\b|cortisol|bile\s+acid\w*|vitamin|\bsnap\b|elisa|serolog\w*|biops\w*|aspirat\w*|fluid\s+analysis|joint\s+fluid|\bcsf\b|abdominocentesis|peritoneal|pleural|thoracocentesis|gastroscop\w*|imaging|scintigraph\w*)/i;

/** Words that never identify a test on their own. */
const MATCH_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "these",
  "those",
  "from",
  "into",
  "what",
  "which",
  "show",
  "shows",
  "give",
  "gives",
  "please",
  "could",
  "would",
  "should",
  "need",
  "want",
  "have",
  "has",
  "had",
  "does",
  "did",
  "was",
  "were",
  "are",
  "you",
  "your",
  "can",
  "may",
  "all",
  "any",
  "some",
  "result",
  "results",
  "test",
  "tests",
  "value",
  "values",
  "report",
  "reported",
  "recorded",
  "available",
  "case",
  "patient",
  "doctor",
  "nurse",
  "tech",
  "data",
  "findings",
  "finding",
  "panel",
  "run",
  "ran",
  "done",
  "check",
  "look",
  "see",
]);

/** Student wording -> block id fragments. */
const TEST_ALIASES: ReadonlyArray<{ alias: RegExp; ids: readonly string[] }> = [
  { alias: /\bcbc\b|blood\s+count|ha?ematolog/i, ids: ["haematology", "hematology", "cbc"] },
  { alias: /blood\s*work|\bbloods\b/i, ids: ["haematology", "hematology", "cbc", "biochemistry", "chemistry"] },
  { alias: /\bchem\b|chemistr|biochem|liver\s+enzymes|\blfts?\b/i, ids: ["biochemistry", "chemistry", "serum_chemistry"] },
  { alias: /electroly/i, ids: ["electrolytes"] },
  { alias: /urin(e|alysis)/i, ids: ["urinalysis", "urine"] },
  { alias: /radiograph|x\s*-?\s*ray|\brads\b/i, ids: ["radiograph", "radiography", "xray"] },
  { alias: /ultrasou?nd|sonograph|\bscan\b/i, ids: ["ultrasound", "sonography"] },
  { alias: /\bfwec\b|fa?ecal\s+(worm\s+)?egg|worm\s+egg|egg\s+count/i, ids: ["fwec", "fecal_egg_count", "faecal_egg_count"] },
  { alias: /\bbal\b|bronchoalveolar/i, ids: ["bal", "bronchoalveolar_lavage"] },
  { alias: /trach(eal)?\s+(wash|aspirate)|\btw\b/i, ids: ["tracheal_wash", "tw"] },
  { alias: /endoscop|gastroscop/i, ids: ["endoscopy"] },
  { alias: /bronchoscop/i, ids: ["bronchoscopy"] },
  { alias: /baermann/i, ids: ["baermann"] },
  { alias: /cytolog/i, ids: ["cytology"] },
  { alias: /\bpcr\b/i, ids: ["pcr"] },
  { alias: /cultur/i, ids: ["culture", "bacterial_culture"] },
  { alias: /coagul|\bpt\b|\baptt\b/i, ids: ["coagulation"] },
  { alias: /blood\s+gas/i, ids: ["blood_gas"] },
  { alias: /abdomen|abdominal/i, ids: ["abdominal"] },
];

export function slugifyFindingId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[×]/g, "x")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return slug || GENERIC_BLOCK_ID;
}

export function createEmptyFindingBlock(index = 1): StructuredFindingBlock {
  return { id: "", title: `Test ${index}`, content: "" };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function looksLikeHeading(line: string): { title: string; inline: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Markdown headings and bold labels.
  const hash = trimmed.match(/^#{1,6}\s+(.+?)\s*:?\s*$/);
  if (hash && hash[1].trim().length > 1 && hash[1].trim().length <= 80) {
    return { title: hash[1].trim().replace(/:$/, ""), inline: "" };
  }
  const bold = trimmed.match(/^\*\*(.+?)\*\*\s*:?\s*(.*)$/);
  if (bold && bold[1].trim().length > 1) {
    return { title: bold[1].trim().replace(/:$/, ""), inline: (bold[2] ?? "").trim() };
  }

  // "Heading: value" or "Heading:"
  const labelled = trimmed.match(/^([A-Za-z][A-Za-z0-9 /&()'’.\-]{1,60}?)\s*:\s*(.*)$/);
  if (labelled) {
    const title = labelled[1].trim();
    const rest = labelled[2].trim();
    const wordCount = title.split(/\s+/).length;
    const isKnown = KNOWN_HEADING_RE.test(title);
    const hasDigits = /\d/.test(title);
    if (!hasDigits && (isKnown || (wordCount >= 2 && wordCount <= 6 && /^[A-Z]/.test(title)))) {
      // Do not treat "Result: 0 epg" or "Findings: ..." as a new test heading.
      if (!/^(result|results|findings?|interpretation|comment|comments|note|notes)$/i.test(title)) {
        return { title, inline: rest };
      }
    }
    return null;
  }

  // Bare heading line (no colon).
  if (trimmed.length > 60 || /[.!?]$/.test(trimmed) || /\d/.test(trimmed)) return null;
  if (!/^[A-Z]/.test(trimmed)) return null;
  const words = trimmed.split(/\s+/);
  const isKnown = KNOWN_HEADING_RE.test(trimmed);
  if (isKnown || (words.length >= 2 && words.length <= 6)) {
    return { title: trimmed, inline: "" };
  }
  return null;
}

/**
 * Splits legacy / pasted `diagnostic_findings` text into per-test blocks.
 * Text with no detectable headings becomes one generic block so no data is
 * lost; callers can treat that single block as "legacy" and keep the free-text
 * parser in charge.
 */
export function parseDiagnosticFindingsText(text: string): StructuredFindingBlock[] {
  if (!text || typeof text !== "string" || !text.trim()) return [];

  const sanitizedText = stripNonClinicalMetadataSections(text);
  if (!sanitizedText.trim()) return [];

  const lines = sanitizedText.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Array<{ title: string; lines: string[] }> = [];
  let current: { title: string; lines: string[] } | null = null;

  const close = () => {
    if (!current) return;
    const content = current.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (content || current.title !== GENERIC_BLOCK_TITLE) {
      blocks.push({ title: current.title, lines: current.lines });
    }
    current = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (current) current.lines.push("");
      continue;
    }
    const heading = looksLikeHeading(line);
    if (heading) {
      // If we just opened a heading with no body lines yet and the immediate next
      // line is an inline "Label: value" entry (e.g. "Faecal Worm Egg Count (FWEC)\nFWEC: 0 epg"
      // or "Tracheal Wash\nCytology: 42% eosinophils"), keep it as content inside the
      // open heading instead of creating an empty orphaned block.
      if (current && current.lines.length === 0 && heading.inline.length > 0 && !/^(?:#{1,6}\s|\*\*)/.test(line)) {
        current.lines.push(line);
        continue;
      }
      close();
      current = { title: heading.title, lines: heading.inline ? [heading.inline] : [] };
      continue;
    }
    if (!current) {
      current = { title: GENERIC_BLOCK_TITLE, lines: [] };
    }
    current.lines.push(line);
  }
  close();

  const seen = new Set<string>();
  return blocks
    .map((block) => {
      const content = block.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
      const title = block.title.trim() || GENERIC_BLOCK_TITLE;
      let id = slugifyFindingId(title);
      let suffix = 2;
      while (seen.has(id)) {
        id = `${slugifyFindingId(title)}_${suffix}`;
        suffix += 1;
      }
      seen.add(id);
      return { id, title, content };
    })
    .filter((block) => {
      if (block.content.trim().length === 0) return false;
      if (isInstructionOrNarrativeProseChunk(block.title, block.content)) return false;
      if (isNonClinicalCommentaryOrMetadata(block.title, block.content)) return false;
      return true;
    });
}

/** Validates and cleans an unknown value read from JSON. */
export function normalizeStructuredFindings(value: unknown): StructuredFindingBlock[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const blocks: StructuredFindingBlock[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const rec = asRecord(entry);
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    const content = typeof rec.content === "string" ? rec.content : "";
    if (!title && !content.trim()) continue;
    const safeTitle = title || GENERIC_BLOCK_TITLE;
    const baseId = typeof rec.id === "string" && rec.id.trim() ? slugifyFindingId(rec.id) : slugifyFindingId(safeTitle);
    let id = baseId;
    let suffix = 2;
    while (seen.has(id)) {
      id = `${baseId}_${suffix}`;
      suffix += 1;
    }
    seen.add(id);
    blocks.push({ id, title: safeTitle, content });
  }

  return blocks;
}

/** Reads `settings.structured_findings`. Returns [] for legacy cases. */
export function readStructuredFindings(settings: unknown): StructuredFindingBlock[] {
  const root = asRecord(settings);
  return normalizeStructuredFindings(root[STRUCTURED_FINDINGS_SETTINGS_KEY]);
}

/** Returns `settings` with the structured blocks written (or removed when empty). */
export function withStructuredFindings(
  settings: unknown,
  blocks: readonly StructuredFindingBlock[],
): Record<string, unknown> {
  const next = { ...asRecord(settings) };
  const clean = normalizeStructuredFindings(blocks).filter((block) => block.content.trim().length > 0);
  if (clean.length > 0) {
    next[STRUCTURED_FINDINGS_SETTINGS_KEY] = clean;
  } else {
    delete next[STRUCTURED_FINDINGS_SETTINGS_KEY];
  }
  return next;
}

/** Concatenated, readable text kept in `cases.diagnostic_findings` for legacy readers. */
export function serializeStructuredFindingsToText(blocks: readonly StructuredFindingBlock[]): string {
  return normalizeStructuredFindings(blocks)
    .filter((block) => block.content.trim().length > 0)
    .map((block) => `${block.title.trim() || GENERIC_BLOCK_TITLE}\n${block.content.trim()}`)
    .join("\n\n")
    .trim();
}

/** True when the only block is the unnamed catch-all created by the parser. */
export function isGenericSingleFindingBlock(blocks: readonly StructuredFindingBlock[]): boolean {
  return blocks.length === 1 && slugifyFindingId(blocks[0].title) === GENERIC_BLOCK_ID;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token.length >= 2);
}

function meaningfulTokens(text: string): string[] {
  return tokenize(text).filter((token) => token.length >= 3 && !MATCH_STOPWORDS.has(token));
}

/**
 * Deterministic match of a student request against block ids, titles and
 * aliases. Returns the blocks to release — never every block unless the
 * student asked for a bundle (e.g. "bloodwork").
 *
 * When the request names no test, blocks whose content holds the requested
 * analyte (e.g. "potassium") are matched, but only analytes unique to one block.
 */
export function matchStructuredFindings(
  blocks: readonly StructuredFindingBlock[],
  requestText: string,
): StructuredFindingBlock[] {
  const clean = normalizeStructuredFindings(blocks);
  if (clean.length === 0) return [];
  const query = (requestText ?? "").toLowerCase();
  if (!query.trim()) return [];

  const queryTokens = meaningfulTokens(query);
  const titleScores = new Map<string, number>();

  for (const block of clean) {
    const haystack = `${block.title} ${block.id.replace(/_/g, " ")}`.toLowerCase();
    const hayTokens = new Set(tokenize(haystack));
    let score = 0;

    const spacedId = block.id.replace(/_/g, " ");
    if (spacedId && query.includes(spacedId)) score += 3;
    if (query.includes(block.title.toLowerCase())) score += 3;

    for (const token of queryTokens) {
      if (hayTokens.has(token)) score += 1;
    }
    for (const { alias, ids } of TEST_ALIASES) {
      if (!alias.test(query)) continue;
      if (ids.some((id) => block.id.includes(id) || haystack.includes(id.replace(/_/g, " ")))) {
        score += 2;
      }
    }

    if (score > 0) titleScores.set(block.id, score);
  }

  if (titleScores.size > 0) {
    const top = Math.max(...titleScores.values());
    return clean.filter((block) => (titleScores.get(block.id) ?? 0) >= Math.max(1, top - 1));
  }

  // Analyte fallback: a token that appears in exactly one block's content.
  if (queryTokens.length === 0) return [];
  const candidates = queryTokens.filter((token) => token.length >= 4);
  if (candidates.length === 0) return [];

  const hits: string[] = [];
  for (const block of clean) {
    const content = block.content.toLowerCase();
    for (const token of candidates) {
      if (!content.includes(token)) continue;
      const owners = clean.filter((other) => other.content.toLowerCase().includes(token));
      if (owners.length === 1) {
        hits.push(block.id);
        break;
      }
    }
  }

  return clean.filter((block) => hits.includes(block.id));
}

/**
 * Exact deterministic lookup of structured blocks by id (used by Gemini Live
 * tool calls such as `release_findings({ report_ids: ["fwec"] })`).
 * Preserves the case's stored block order and ignores unknown ids.
 */
export function matchStructuredFindingsByIds(
  blocks: readonly StructuredFindingBlock[],
  reportIds: readonly string[],
): StructuredFindingBlock[] {
  const clean = normalizeStructuredFindings(blocks);
  if (clean.length === 0 || !Array.isArray(reportIds) || reportIds.length === 0) return [];

  const requested = new Set(
    reportIds
      .map((id) => (typeof id === "string" ? slugifyFindingId(id.trim()) : ""))
      .filter(Boolean),
  );
  if (requested.size === 0) return [];

  return clean.filter(
    (block) => requested.has(block.id) || requested.has(slugifyFindingId(block.title)),
  );
}

export interface StructuredFindingEntry {
  label: string;
  value: string;
  category: string;
  blockId?: string;
}

/**
 * Converts one block's content into `label: value` entries so the live lookup
 * can classify analytes (panel, reference range, abnormality) with the same
 * code it already uses for free-text findings.
 */
export function structuredFindingEntries(
  blocks: readonly StructuredFindingBlock[],
): StructuredFindingEntry[] {
  const entries: StructuredFindingEntry[] = [];

  for (const block of normalizeStructuredFindings(blocks)) {
    const title = block.title.trim() || GENERIC_BLOCK_TITLE;
    const narrative: string[] = [];

    for (const rawLine of block.content.replace(/\r\n?/g, "\n").split("\n")) {
      const line = rawLine.trim().replace(/^[-*•]\s*/, "");
      if (!line) continue;

      const colon = line.match(/^([^:]{1,50}):\s*(.+)$/);
      if (colon) {
        entries.push({ label: colon[1].trim(), value: colon[2].trim(), category: title, blockId: block.id });
        continue;
      }

      // "Creatinine 210 umol/L (60-180)" -> label "Creatinine", value "210 umol/L (60-180)"
      const spaced = line.match(/^([A-Za-z][A-Za-z0-9 ()/%\-.]{1,48}?)\s+([<>≤≥~≈]?\s*-?\d.*)$/);
      if (spaced) {
        entries.push({ label: spaced[1].trim(), value: spaced[2].trim(), category: title, blockId: block.id });
        continue;
      }

      // Range-only lines ("5.5-12.5") attach to the previous analyte as its range.
      if (/^[<>≤≥]?\s*-?\d+(?:\.\d+)?\s*[-–—]\s*-?\d+(?:\.\d+)?/.test(line) && entries.length > 0) {
        const last = entries[entries.length - 1];
        if (!last.value.includes(line)) last.value = `${last.value} (${line})`;
        continue;
      }

      narrative.push(line);
    }

    if (narrative.length > 0) {
      entries.push({ label: title, value: narrative.join(" "), category: title, blockId: block.id });
    }
  }

  return entries;
}

/** Titles only — used for the live prompt index (never the values). */
export function structuredFindingTitles(blocks: readonly StructuredFindingBlock[]): string[] {
  return normalizeStructuredFindings(blocks).map((block) => block.title.trim()).filter(Boolean);
}
