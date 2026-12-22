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
  classifyFindingPanel,
  extractRepeatQualifier,
  isInstructionOrNarrativeProseChunk,
  isNonClinicalCommentaryOrMetadata,
  stripInitialQualifierForStudent,
  stripNonClinicalMetadataSections,
} from "@/features/live/utils/resultPanelGrouping";

/** How one stored value compares with its reference range. */
export type StructuredFindingStatus = "normal" | "abnormal" | "unknown";

/** One analyte row of a structured test block. */
export interface StructuredFindingRow {
  /** Analyte name, e.g. "Creatinine". */
  label: string;
  /** Value with units, e.g. "210 umol/L". */
  value: string;
  /** Reference range as authored, e.g. "60-180". */
  referenceRange?: string;
  /** Abnormal flag for this row. */
  status?: StructuredFindingStatus;
  /** Explicit boolean flag when the case states it directly. */
  abnormalFlag?: boolean;
}

export interface StructuredFindingBlock {
  /** Normalized slug, e.g. "haematology", "biochemistry", "abdominal_ultrasound". */
  id: string;
  /** Human-readable heading, e.g. "Haematology (CBC)". */
  title: string;
  /**
   * The clinical results for that test as authored text. Kept for legacy cases
   * and as the fallback when `rows` is empty.
   */
  content: string;
  /** References to this occurrence's files in cases.media, never inferred from the title. */
  mediaIds?: string[];
  /**
   * Structured analyte rows. When present the readers use these first and fall
   * back to `content` only when the array is empty.
   */
  rows?: StructuredFindingRow[];
  /** The author reviewed this specimen. Never complete it with simulated analytes. */
  reviewed?: boolean;
  /** Lab compartment, e.g. "blood", "tracheal_wash", "urinalysis". */
  compartment?: string;
  /** Summary status for the whole block. */
  status?: StructuredFindingStatus;
  /**
   * Optional 0-based stage index from which this test card unlocks for the student.
   * When omitted, the card is available in any diagnostic-enabled stage.
   */
  availableFromStage?: number;
}

/**
 * Returns true when a structured test card is unlocked at the given 0-based
 * `stageIndex`. Cards without `availableFromStage` are always available.
 */
export function isStructuredBlockAvailableAtStage(
  block: Pick<StructuredFindingBlock, "availableFromStage">,
  stageIndex?: number,
): boolean {
  if (typeof block.availableFromStage !== "number" || !Number.isFinite(block.availableFromStage)) {
    return true;
  }
  if (typeof stageIndex !== "number" || !Number.isFinite(stageIndex)) {
    return true;
  }
  return Math.floor(stageIndex) >= Math.max(0, Math.floor(block.availableFromStage));
}

export const STRUCTURED_FINDINGS_SETTINGS_KEY = "structured_findings";

const GENERIC_BLOCK_ID = "diagnostic_results";
const GENERIC_BLOCK_TITLE = "Diagnostic Results";

const KNOWN_HEADING_RE =
  /(?:ha?ematolog\w*|\bcbc\b|blood\s+(?:count|film|smear)|biochem\w*|serum\s+chem\w*|chemistr\w*|\bchem\b|electroly\w*|urinal\w*|urine(?:\s+(?:analysis|culture|sediment))?|\bculture\b|cytolog\w*|histopath\w*|microbiolog\w*|\bpcr\b|radiograph\w*|x\s*-?\s*rays?|ultrasou?n?d\w*|echocardiogra\w*|endoscop\w*|bronchoscop\w*|trach(?:eal)?\s+(?:wash|aspirate)|\bbal\b|\bbalf\b|broncho[\s-]*alveolar|fa?ecal\s+(?:worm\s+)?egg|\bfwec\b|\bfec\b|baermann|coagulat\w*|\bpt\b|\baptt\b|blood\s+gas|fibrinogen|serum\s+amyloid|acth|insulin|thyroid|\bt4\b|cortisol|bile\s+acid\w*|vitamin|\bsnap\b|elisa|serolog\w*|biops\w*|aspirat\w*|fluid\s+analysis|joint\s+fluid|\bcsf\b|abdominocentesis|peritoneal|pleural|thoracocentesis|gastroscop\w*|imaging|scintigraph\w*)/i;

/**
 * Labels that belong to the block they sit inside: imported boilerplate and
 * report sub-sections. They never open a new test block, so their lines stay in
 * the active test content instead of becoming orphaned cards.
 */
const SUB_SECTION_LABEL_RE =
  /^(?:key\s+structured\s+highlights?|structured\s+highlights?|interpretive\s+note(?:\s+only\s+if\s+asked)?|microscopic\s+description|gross\s+(?:appearance|description)|histology\s+report|histological\s+(?:diagnosis|report|findings?)|comment|comments|note|notes|result|results|findings?|interpretation|trigger\s+phrases|availability|reference\s+range)$/i;

function isSubSectionLabel(title: string): boolean {
  return SUB_SECTION_LABEL_RE.test(title.trim().replace(/:$/, ""));
}

/**
 * Imported boilerplate lines that carry no result, dropped from the content.
 * Includes the authoring instructions that case importers leave next to the
 * results (`Interpretive note only if asked`, `Trigger phrases: …`,
 * `Availability: …`), which must never reach the student's Result Panel.
 */
const BOILERPLATE_LINE_RE =
  /^(?:(?:key\s+)?structured\s+highlights?:?|interpretive\s+notes?(?:\s*[-–—:]?\s*only\s+if\s+asked)?:?|trigger\s+phrases?\s*:.*|availability\s*:.*|[⸻—]{1,}|-{3,}|\*{3,})$/i;

/** Tab- or pipe-separated table row pasted from a spreadsheet or a report. */
function isTableRow(line: string): boolean {
  if (line.includes("\t")) return true;
  return (line.match(/\|/g) ?? []).length >= 2;
}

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
  "import",
  "console",
  "consult",
  "consultation",
  "deferred",
  "defer",
  "deferring",
  "indicated",
  "performed",
  "pending",
  "optional",
  "later",
  "normal",
  "abnormal",
  "high",
  "low",
  "mild",
  "moderate",
  "marked",
  "severe",
  "present",
  "absent",
  "seen",
  "none",
  "negative",
  "positive",
  "doing",
  "hello",
  "thanks",
  "thank",
]);

/** Anatomical and boilerplate title modifiers that never identify a test on their own. */
const GENERIC_BLOCK_TITLE_TOKENS = new Set([
  "thoracic",
  "chest",
  "respiratory",
  "pulmonary",
  "lung",
  "abdominal",
  "abdomen",
  "cardiac",
  "heart",
  "equine",
  "canine",
  "feline",
  "bovine",
  "horse",
  "initial",
  "baseline",
  "admission",
  "stage",
  "diagnostic",
  "diagnostics",
  "investigation",
  "investigations",
  "profile",
  "serum",
  "plasma",
  "fluid",
  "analysis",
  "sample",
  "count",
  "routine",
  "basic",
  "general",
  "clinical",
  "workup",
  "exam",
  "examination",
  "day",
  "repeat",
  "recheck",
  "follow",
  "first",
  "second",
  "third",
  "summary",
  "overview",
  "notes",
  "note",
  "additional",
  "other",
  "standard",
  "complete",
  "full",
  "total",
  "blood",
]);

/** Student wording -> block id fragments. */
const TEST_ALIASES: ReadonlyArray<{ alias: RegExp; ids: readonly string[] }> = [
  { alias: /\b(?:cbc|wbc)\b|white\s+(?:blood\s+)?cell\s+count|blood\s+count|ha?ematolog/i, ids: ["haematology", "hematology", "cbc"] },
  { alias: /blood\s*work|\bbloods\b/i, ids: ["haematology", "hematology", "cbc", "biochemistry", "chemistry"] },
  { alias: /\bchem\b|chemistr|biochem|liver\s+enzymes|\blfts?\b/i, ids: ["biochemistry", "chemistry", "serum_chemistry"] },
  { alias: /electroly/i, ids: ["electrolytes"] },
  { alias: /urin(e|alysis)/i, ids: ["urinalysis", "urine"] },
  { alias: /radiograph|x\s*-?\s*ray|\brads\b/i, ids: ["radiograph", "radiography", "xray"] },
  { alias: /ultrasou?nd|sonograph|\bscan\b/i, ids: ["ultrasound", "sonography"] },
  { alias: /\bfwec\b|fa?ecal\s+(worm\s+)?egg|worm\s+egg|egg\s+count/i, ids: ["fwec", "fecal_egg_count", "faecal_egg_count"] },
  { alias: /\bbal\b|\bbalf\b|broncho[\s-]*alveolar/i, ids: ["bal", "balf", "bronchoalveolar", "broncho_alveolar"] },
  { alias: /trach(eal)?\s+(wash|aspirate)|\btw\b/i, ids: ["tracheal_wash", "tw"] },
  { alias: /endoscop|gastroscop/i, ids: ["endoscopy"] },
  { alias: /bronchoscop/i, ids: ["bronchoscopy"] },
  {
    alias: /\b(?:ba?erm?ann?|bairm?ann?|bearm?ann?|berm?ann?|barm?ann?)\b|lungworm\s+(?:test|larv\w*|sedimentation)/i,
    ids: ["baermann", "baerman", "lungworm"],
  },
  { alias: /cytolog/i, ids: ["cytology"] },
  { alias: /\bpcr\b/i, ids: ["pcr"] },
  { alias: /serolog|\belisa\b|coggins/i, ids: ["serology", "elisa", "coggins"] },
  { alias: /nasopharyngeal\s+swab|nasal\s+swab|\bswab\b/i, ids: ["nasopharyngeal_swab", "nasal_swab", "swab"] },
  {
    alias: /cultur|bacteriolog|bacterial\s+c\s*(?:&|and)\s*s\b/i,
    ids: ["culture", "bacterial_culture", "bacteriology"],
  },
  { alias: /\bmri\b|magnetic\s+resonance/i, ids: ["mri", "magnetic_resonance"] },
  { alias: /\bct\b(?:\s+scan)?|computed\s+tomograph/i, ids: ["ct", "ct_scan", "computed_tomography"] },
  { alias: /scintigraph|bone\s+scan/i, ids: ["scintigraphy", "bone_scan"] },
  { alias: /biops|histopath/i, ids: ["biopsy", "histopathology"] },
  { alias: /coagul|\bpt\b|\baptt\b/i, ids: ["coagulation"] },
  { alias: /blood\s+gas/i, ids: ["blood_gas"] },
  { alias: /\bsaa\b|serum\s+amyloid\s+a|amyloid\s+a/i, ids: ["saa", "serum_amyloid_a", "amyloid_a"] },
  { alias: /\bfibrinogen\b/i, ids: ["fibrinogen"] },
  { alias: /\btroponin\b|\bctni\b/i, ids: ["troponin", "ctni", "cardiac_troponin"] },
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

const STATUS_VALUES: readonly StructuredFindingStatus[] = ["normal", "abnormal", "unknown"];

function normalizeStatus(value: unknown): StructuredFindingStatus | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim().toLowerCase();
  return (STATUS_VALUES as readonly string[]).includes(clean)
    ? (clean as StructuredFindingStatus)
    : undefined;
}

/** Compartment label kept as a short lowercase slug, e.g. "tracheal_wash". */
function normalizeCompartment(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = slugifyFindingId(value);
  return clean && clean !== GENERIC_BLOCK_ID ? clean : undefined;
}

/** Validates the `rows` array of one stored block. */
export function normalizeFindingRows(value: unknown): StructuredFindingRow[] {
  if (!Array.isArray(value)) return [];
  const rows: StructuredFindingRow[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const rec = asRecord(entry);
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    const rawValue = typeof rec.value === "string" ? rec.value.trim() : "";
    if (!label && !rawValue) continue;
    const referenceRange =
      typeof rec.referenceRange === "string" && rec.referenceRange.trim()
        ? rec.referenceRange.trim()
        : undefined;
    const status = normalizeStatus(rec.status);
    const abnormalFlag = typeof rec.abnormalFlag === "boolean" ? rec.abnormalFlag : undefined;
    rows.push({
      label,
      value: rawValue,
      ...(referenceRange ? { referenceRange } : {}),
      ...(status ? { status } : {}),
      ...(abnormalFlag !== undefined ? { abnormalFlag } : {}),
    });
  }
  return rows;
}

/** Keep independent prose when editing imported tables and their individual rows. */
export function findingNarrative(block: StructuredFindingBlock): string {
  const previous = block.rows ?? [];
  const formatted = new Set(previous.map(formatFindingRow));
  const labels = new Set(previous.map(row => row.label.trim().toLowerCase()));
  return block.content.split(/\r?\n/).filter(line => {
    const clean = line.trim().replace(/^[•·*-]\s*/, "");
    if (formatted.has(clean)) return false;
    if (/^[|\s:-]+$/.test(clean) && clean.includes("|")) return false;
    const [first, second] = clean.replace(/^\|\s*/, "").split(/[:\t|]/);
    if (second === undefined) return true;
    const name = first.trim().toLowerCase();
    if (labels.has(name) || labels.has(name + " min")) return false;
    return !/^(?:parameters?|analytes?|tests?|items?|measurements?|time|duration)$/i.test(name)
      || !/[\t|]/.test(line);
  }).join("\n").trim();
}

/** One row as readable text: "Creatinine: 210 umol/L (60-180)". */
export function formatFindingRow(row: StructuredFindingRow): string {
  const label = row.label.trim();
  const value = row.value.trim();
  const ref = row.referenceRange?.trim();
  const refPart = ref ? ` (${ref})` : "";
  if (label && value) return `${label}: ${value}${refPart}`;
  return label || `${value}${refPart}`.trim();
}

/**
 * Text of one block: the structured rows when present, otherwise the authored
 * `content`. This is the single reader every consumer should use so `rows`
 * always wins over stale text.
 */
export function structuredFindingText(
  block: Pick<StructuredFindingBlock, "content" | "rows">,
): string {
  const rows = normalizeFindingRows(block.rows);
  if (rows.length > 0) {
    return rows.map(formatFindingRow).filter(Boolean).join("\n").trim();
  }
  return typeof block.content === "string" ? block.content.trim() : "";
}

/** Sub-sections of a fluid / cytology / biopsy report, never a new test. */
const NESTED_SECTION_TITLES_RE =
  /^(?:gross\s+appearance|total\s+protein|protein|cell\s+count|nucleated\s+cell\s+count|cytology|microscopic\s+description|histology\s+report|histological\s+diagnosis|comment|comments|interpretation|additional\s+findings)$/i;

/** Block titles that hold such sub-sections ("PERITONEAL FLUID ANALYSIS"). */
const FLUID_REPORT_BLOCK_RE = /\b(?:fluid|analysis|cytology|biopsy|histolog\w*|aspirat\w*|wash|lavage)\b/i;

/** Lab compartment named by an unambiguous test title. */
function compartmentForTitle(title: string): string | undefined {
  if (/\b(?:cbc|ha?ematolog\w*|biochem\w*|blood\s*gas|coagulation)\b/i.test(title)) return "blood";
  if (/\bperitoneal\s+fluid\b/i.test(title)) return "peritoneal_fluid";
  if (/\b(?:tracheal\s+wash|tracheal\s+aspirate)\b/i.test(title)) return "tracheal_wash";
  if (/\b(?:bronchoalveolar|balf|bal)\b/i.test(title)) return "bal";
  if (/\b(?:csf|cerebrospinal)\b/i.test(title)) return "csf";
  if (/\burinalys\w*|\burine\b/i.test(title)) return "urinalysis";
  return undefined;
}

function leadingNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = raw.trim().replace(/(\d),(\d{3})(?!\d)/g, "$1$2").match(/^[<>≤≥]?\s*(-?\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

/** Compares a value with its authored range; returns nothing when it cannot. */
export function computeFindingStatus(
  value: string,
  referenceRange?: string,
): StructuredFindingStatus | undefined {
  const range = (referenceRange ?? "").trim();
  if (!range) return undefined;
  const v = leadingNumber(value);
  if (v === null) return undefined;
  const nums = (range.replace(/(\d)\s*-\s*(?=\d)/, "$1 ").match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (nums.length === 0) return undefined;
  if (nums.length === 1) {
    if (/^\s*[<≤]/.test(range)) return v <= nums[0] ? "normal" : "abnormal";
    if (/^\s*[>≥]/.test(range)) return v >= nums[0] ? "normal" : "abnormal";
    return undefined;
  }
  const low = Math.min(nums[0], nums[1]);
  const high = Math.max(nums[0], nums[1]);
  return v >= low && v <= high ? "normal" : "abnormal";
}

/**
 * Block status from its rows: `abnormal` if any value is outside its range,
 * `normal` only when every row has a status, otherwise nothing.
 */
export function statusFromFindingRows(
  rows: StructuredFindingRow[] | undefined,
): StructuredFindingStatus | undefined {
  if (!rows || rows.length === 0) return undefined;
  if (rows.some((row) => row.status === "abnormal")) return "abnormal";
  return rows.every((row) => row.status === "normal" || row.status === "unknown")
    ? "normal"
    : undefined;
}

/**
 * Turns a tab-separated table pasted from a spreadsheet ("Parameter\tResult\t
 * Reference range") into structured rows. Returns [] for any other content.
 */
export function rowsFromTabTable(content: string): StructuredFindingRow[] {
  const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0].split("\t").map((cell) => cell.trim());
  const isTimeColumn = /^(?:time|duration)\b/i.test(header[0]);
  if (header.length < 2) return [];
  if (!isTimeColumn && !/^(?:parameter|analyte|test|item|measurement)s?$/i.test(header[0])) return [];
  const headerUnit = header[1]?.match(/\(([^)]+)\)/)?.[1]?.trim() ?? "";
  const rows: StructuredFindingRow[] = [];

  for (const line of lines.slice(1)) {
    const cells = line.split("\t").map((cell) => cell.trim());
    if (cells.length < 2 || !cells[0] || !cells[1]) continue;
    if (/^(?:parameter|analyte|test|item|measurement)s?$/i.test(cells[0])) continue;

    if (isTimeColumn && /^\d+(?:\.\d+)?$/.test(cells[0])) {
      rows.push({
        label: `${cells[0]} min`,
        value: headerUnit ? `${cells[1]} ${headerUnit}` : cells[1],
      });
      continue;
    }

    const referenceRange = cells[2] && !/^[-–—]+$/.test(cells[2]) ? cells[2] : undefined;
    const status = computeFindingStatus(cells[1], referenceRange);
    rows.push({
      label: cells[0],
      value: cells[1],
      ...(referenceRange ? { referenceRange } : {}),
      ...(status ? { status } : {}),
    });
  }

  return rows;
}

/** "(ref 89–115)", "(reference: 5.5-12.5)", "(normal 32–52%)". */
const RANGE_HINT_RE = /^(?:ref(?:erence)?\.?|norm(?:al)?|range|expected)\b[:\s]*/i;

function isReferenceHint(inner: string): boolean {
  return RANGE_HINT_RE.test(inner.trim());
}

/** A bare numeric range in brackets, e.g. "(32–52%)" or "(<30 U/L)". */
function isBareRange(inner: string): boolean {
  return /^(?:[<>≤≥]\s*)?\d+(?:\.\d+)?(?:\s*[–—-]\s*\d+(?:\.\d+)?)?\s*[A-Za-zµ%/×^0-9⁰¹²³⁴⁵⁶⁷⁸⁹ .]*$/.test(
    inner.trim(),
  );
}

/** Splits "72 mmHg (ref 89–115)" into the value and its reference range. */
function splitValueAndRange(raw: string): { value: string; referenceRange?: string } {
  const trimmed = raw.trim();
  const bracketed = trimmed.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (!bracketed) return { value: trimmed };
  const value = bracketed[1].trim();
  const inner = bracketed[2].trim();
  if (!value) return { value: trimmed };
  if (isReferenceHint(inner)) {
    const range = inner.replace(RANGE_HINT_RE, "").trim();
    if (range) return { value, referenceRange: range };
  }
  if (isBareRange(inner)) return { value, referenceRange: inner };
  return { value: trimmed };
}

/**
 * Builds rows from bullet or plain lines like "• PaO2: 72 mmHg (ref 89–115)",
 * so cases typed as notes also reach the editor as a table. Only lines that
 * carry a reference range become rows; prose stays in `content`.
 */
export function rowsFromLabelledLines(content: string): StructuredFindingRow[] {
  const rows: StructuredFindingRow[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine
      .replace(/^[\s•·*]+/, "")
      .replace(/\t+/g, " ")
      .trim();
    if (!line) continue;

    const match = line.match(/^([A-Za-z][A-Za-z0-9 /%().'’+\-–]{1,60}?)\s*:\s*(.+)$/);
    if (!match) continue;
    const label = match[1].trim();
    const rawValue = match[2].trim();
    if (!label || !rawValue) continue;
    if (label.split(/\s+/).length > 6) continue;
    if (isSubSectionLabel(label)) continue;

    const { value, referenceRange } = splitValueAndRange(rawValue);
    if (!referenceRange || !value || value.length > 80) continue;
    const status = computeFindingStatus(value, referenceRange);
    rows.push({
      label,
      value,
      referenceRange,
      ...(status ? { status } : {}),
    });
  }

  return rows;
}

function looksLikeHeading(
  line: string,
  insideNestedReport = false,
): { title: string; inline: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  // "Total protein", "Cell count" and "Cytology" belong to the fluid report above them.
  if (insideNestedReport && NESTED_SECTION_TITLES_RE.test(trimmed.replace(/:$/, ""))) return null;
  // A value row of a pasted table ("Parameter\tResult\tReference range",
  // "PCV\t38%\t32–52%") is data, never a heading.
  if (isTableRow(trimmed)) return null;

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
    if (isSubSectionLabel(title)) return null;
    const wordCount = title.split(/\s+/).length;
    const isKnown = KNOWN_HEADING_RE.test(title);
    const hasDigits = /\d/.test(title);
    // Multi-word analyte/sub-field rows inside a test block (e.g. "Mast cells: 2%",
    // "Total Protein: 74 g/L", "Total nucleated cell count: 0.5 × 10⁹/L",
    // "Differential count: ...") must stay inside the active test block instead of
    // splitting into rogue standalone test cards.
    const isMeasuredSubRow =
      !isKnown &&
      rest.length > 0 &&
      (/^[<>≤≥~≈]?\s*-?\d/.test(rest) ||
        /^(?:mast\s+cells?|epithelial\s+cells?|giant\s+cells?|nucleated\s+cells?|total\s+(?:nucleated\s+)?cell\s+count|cell\s+count|differential(?:\s+count)?|total\s+protein|alkaline\s+phosphatase|creatine\s+kinase|total\s+bilirubin|direct\s+bilirubin|indirect\s+bilirubin|bile\s+acids?|serum\s+amyloid\s+a|red\s+blood\s+cells?|white\s+blood\s+cells?|packed\s+cell\s+volume|band\s+neutrophils?|segmented\s+neutrophils?|specific\s+gravity|gross\s+appearance|mucus|cellularity|background|microscopic|bacteria|larvae|parasites?)$/i.test(
          title,
        ));
    if (isMeasuredSubRow) {
      return null;
    }
    if (!hasDigits && (isKnown || (wordCount >= 2 && wordCount <= 6 && /^[A-Z]/.test(title)))) {
      // Do not treat "Result: 0 epg" or "Findings: ..." as a new test heading.
      if (!/^(result|results|findings?|interpretation|comment|comments|note|notes)$/i.test(title)) {
        return { title, inline: rest };
      }
    }
    return null;
  }

  // Bare heading line (no colon). A number normally marks a value row, but
  // test names carry them too ("BALF PCR for EHV-5", "EHV-1 immunoperoxidase").
  const digitsArePartOfTestName = /immunoperoxidase|\bpcr\b|\belisa\b|\bsnap\b|\bige\b|\bvmrd\b/i.test(
    trimmed,
  );
  if (trimmed.length > 60 || /[.!?]$/.test(trimmed) || (/\d/.test(trimmed) && !digitsArePartOfTestName)) {
    return null;
  }
  if (!/^[A-Z]/.test(trimmed)) return null;
  if (isSubSectionLabel(trimmed)) return null;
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
    if (BOILERPLATE_LINE_RE.test(line)) {
      // A dropped label leaves the blank separator above it dangling.
      if (current?.lines.length && current.lines[current.lines.length - 1] === "") {
        current.lines.pop();
      }
      continue;
    }
    const heading = looksLikeHeading(
      line,
      Boolean(current && FLUID_REPORT_BLOCK_RE.test(current.title)),
    );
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
      const tableRows = rowsFromTabTable(content);
      const rows = tableRows.length > 0 ? tableRows : rowsFromLabelledLines(content);
      const status = statusFromFindingRows(rows);
      const compartment = compartmentForTitle(title);
      return {
        id,
        title,
        content,
        ...(rows.length > 0 ? { rows } : {}),
        ...(compartment ? { compartment } : {}),
        ...(status ? { status } : {}),
      };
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
    const rows = normalizeFindingRows(rec.rows);
    const mediaIds = Array.isArray(rec.mediaIds)
      ? [...new Set(rec.mediaIds.filter((id): id is string => typeof id === "string" && !!id.trim()).map(id => id.trim()))]
      : [];
    const authoredContent = typeof rec.content === "string" ? rec.content : "";
    // Rows win when present; a rows-only block still gets readable content so
    // legacy readers and `diagnostic_findings` keep working.
    const content =
      rows.length > 0 && !authoredContent.trim()
        ? rows.map(formatFindingRow).join("\n")
        : authoredContent;
    if (!title && !content.trim() && rows.length === 0) continue;
    const safeTitle = title || GENERIC_BLOCK_TITLE;
    const baseId = typeof rec.id === "string" && rec.id.trim() ? slugifyFindingId(rec.id) : slugifyFindingId(safeTitle);
    let id = baseId;
    let suffix = 2;
    while (seen.has(id)) {
      id = `${baseId}_${suffix}`;
      suffix += 1;
    }
    seen.add(id);
    const compartment = normalizeCompartment(rec.compartment);
    const status = normalizeStatus(rec.status);
    const rawStage = rec.availableFromStage;
    const availableFromStage =
      typeof rawStage === "number" && Number.isFinite(rawStage) && rawStage >= 0
        ? Math.floor(rawStage)
        : undefined;
    blocks.push({
      id,
      title: safeTitle,
      content,
      ...(rows.length > 0 ? { rows } : {}),
      ...(rows.length && rec.reviewed === true ? { reviewed: true } : {}),
      ...(mediaIds.length ? { mediaIds } : {}),
      ...(compartment ? { compartment } : {}),
      ...(status ? { status } : {}),
      ...(availableFromStage !== undefined ? { availableFromStage } : {}),
    });
  }

  return blocks;
}

/** Reads `settings.structured_findings`. Returns [] for legacy cases. */
export function readStructuredFindings(settings: unknown): StructuredFindingBlock[] {
  const root = asRecord(settings);
  return normalizeStructuredFindings(root[STRUCTURED_FINDINGS_SETTINGS_KEY]);
}

export function hasFindingContent(block: StructuredFindingBlock): boolean {
  return Boolean(structuredFindingText(block) || (block.title.trim() && block.mediaIds?.length));
}

/** Returns `settings` with the structured blocks written (or removed when empty). */
export function withStructuredFindings(
  settings: unknown,
  blocks: readonly StructuredFindingBlock[],
): Record<string, unknown> {
  const next = { ...asRecord(settings) };
  const clean = normalizeStructuredFindings(blocks).filter(hasFindingContent);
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
    .map((block) => ({ title: block.title.trim() || GENERIC_BLOCK_TITLE, text: structuredFindingText(block) }))
    .filter((entry) => entry.text.length > 0)
    .map((entry) => `${entry.title}\n${entry.text}`)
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

function containsWholePhrase(haystack: string, phrase: string): boolean {
  const cleanPhrase = phrase.trim().replace(/[^a-z0-9]+/gi, " ").replace(/\s+/g, " ").trim();
  if (cleanPhrase.length < 3) return false;
  const escaped = cleanPhrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const cleanHaystack = haystack.replace(/[^a-z0-9]+/gi, " ");
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, "i").test(cleanHaystack);
}

/**
 * True when a structured diagnostic block records ONLY a deferred / unperformed
 * status (e.g. "Thoracic Radiography: Deferred — not indicated at Stage 2")
 * rather than actual measured clinical findings. Works for both legacy `content`
 * blocks and single-row v2 JSON `rows` blocks, and ignores non-measurement digits
 * like "Stage 1" / "Stage 2".
 */
export function isDeferredStructuredBlock(
  block: Pick<StructuredFindingBlock, "content" | "rows">,
): boolean {
  const text = structuredFindingText(block).trim();
  if (!text) return false;
  const hasDeferredCue =
    /\b(?:deferred|not\s+(?:yet\s+)?(?:performed|done|indicated|undertaken|requested|obtained|run|completed)|held\s+off|pending\s+(?:later|further)|unperformed|not\s+applicable)\b/i.test(
      text,
    );
  if (!hasDeferredCue) return false;
  const rows = normalizeFindingRows(block.rows);
  if (rows.length > 1) return false;
  if (rows.length === 1 && rows[0].referenceRange) return false;
  if (text.includes("|")) {
    const parsedTable = parseMarkdownPipeTableLines(text);
    if (
      parsedTable.entries.length > 1 ||
      parsedTable.entries.some((e) => /\d/.test(e.value) || Boolean(e.referenceRange))
    ) {
      return false;
    }
  }
  const hasClinicalMeasurement =
    /\b\d+(?:\.\d+)?(?:\s*\|\s*|\s*)(?:%|g\/l|mg\/dl|mmol\/l|umol\/l|µmol\/l|u\/l|iu\/l|epg|bpm|mmhg|l\/l|fl|pg|cm|mm|kg|x\s*10|×\s*10)/i.test(
      text,
    );
  return !hasClinicalMeasurement;
}

const RESPIRATORY_PCR_TARGETS = [
  /\b(?:strangles|(?:strep(?:tococcus)?|s)\.?\s*equi)\b/i,
  /\b(?:ehv[14]?|(?:equine\s+)?herpes\s*virus|herpes)\b(?![-\s]*[235])/i,
  /\b(?:influenza|equine\s+flu|eiv)\b/i,
];
const OTHER_SPECIMEN = /\b(?:guttural|pouch|lavage|wash|aspirat\w*|lymph|blood|serum|bal|balf|csf|urine|fa?ecal|tissue|serolog\w*)\b/i;

export function isCultureTest(text: string): boolean {
  return /\b(?:cultures?|bacteriolog\w*|antibiogram|sensitivity|susceptibility|c\s*(?:&|and)\s*s)\b/i.test(text);
}

/** A complete authored respiratory screen can be a single report or separate cards. */
export function respiratoryPcrPanels(blocks: StructuredFindingBlock[]): StructuredFindingBlock[][] {
  const groups = new Map<string, { cards: StructuredFindingBlock[]; targets: string[] }>();
  for (const block of blocks) {
    if (!/\b(?:q?pcr|(?:nasopharyngeal|nasal)\s+swab|respiratory\s+panel)\b/i.test(block.title)) continue;
    // The same swab may also carry a culture row. It is a separate order.
    const rows = structuredFindingEntries([block]).filter(row => !isCultureTest(row.label));
    if (!rows.length) continue;
    const labels = [block.title, ...rows.map(row => row.label)].join(" ");
    const hasCtValue = rows.some(row => /\bct(?:\s+value)?\s*[:=<>]?\s*\d/i.test(row.value));
    if (OTHER_SPECIMEN.test(labels) || (!hasCtValue && !/\b(?:q?pcr|ct)\b/i.test(labels))) continue;
    const targets = respiratoryTargets(labels);
    if (!targets.length) continue;
    const key = [block.availableFromStage ?? 0, extractRepeatQualifier(block.title)?.slug ?? "", block.compartment ?? ""].join(":");
    const group = groups.get(key) ?? { cards: [], targets: [] };
    group.cards.push(block);
    group.targets.push(...targets);
    groups.set(key, group);
  }
  // Ambiguous duplicate targets may be different specimens. Leave those independent.
  return [...groups.values()]
    .filter(({ targets }) => targets.includes("strangles") && targets.includes("flu") &&
      targets.some(t => t.startsWith("ehv")) && new Set(targets).size === targets.length)
    .map(({ cards }) => cards);
}

function respiratoryTargets(labels: string): string[] {
  const [strangles, herpes, flu] = RESPIRATORY_PCR_TARGETS;
  const targets: string[] = [];
  if (strangles.test(labels)) targets.push("strangles");
  if (flu.test(labels)) targets.push("flu");
  if (herpes.test(labels)) {
    // A single combined EHV report and two separately authored types are both valid.
    const types = new Set(Array.from(labels.matchAll(/\behv[-\s]*([14])\b/gi), m => m[1]));
    if (!types.size || /\behv[-\s]*1\s*[/&]\s*4\b/i.test(labels)) {
      targets.push("ehv1", "ehv4");
    } else {
      for (const type of types) targets.push("ehv" + type);
    }
  }
  return targets;
}

export function requestsRespiratoryPcr(query: string): boolean {
  return !OTHER_SPECIMEN.test(query) && !isCultureTest(query) && (
    /\brespiratory\s+(?:pcr\s+)?panel\b/i.test(query) ||
    (/\bq?pcr\b/i.test(query) && (
      RESPIRATORY_PCR_TARGETS.some(pattern => pattern.test(query)) ||
      /\b(?:nasopharyngeal|nasal)\s+swab\b/i.test(query) ||
      /\bq?pcr\s+panel\b/i.test(query) ||
      /^(?:(?:please|can|we|you|run|do|a|the)\s+)*q?pcr[?.!]*$/i.test(query.trim())
    ))
  );
}

/**
 * Deterministic match of a student request against block ids, titles and
 * aliases. Returns ONLY the specifically requested block(s) — never dragging
 * in unrelated tests (e.g. Thoracic Radiography) via shared generic/anatomical
 * words like "thoracic", "initial", or "deferred".
 *
 * When the request names no test, blocks whose content uniquely contains a
 * requested analyte (e.g. "creatinine", "potassium") are matched.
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
  const queryTokenSet = new Set(queryTokens);
  const matchedBlocks: StructuredFindingBlock[] = [];

  const BROAD_MODALITY_ALIAS_KEYS = new Set(["pcr", "culture", "endoscopy", "cytology"]);
  const BROAD_MODALITY_TOKENS = new Set([
    "pcr",
    "culture",
    "bacteriology",
    "sensitivity",
    "swab",
    "lavage",
    "wash",
    "endoscopy",
    "serology",
    "elisa",
    "cytology",
    "biopsy",
    "radiograph",
    "radiography",
    "ultrasound",
    "test",
    "panel",
    "assay",
  ]);
  const matchedBroadGroup = new Map<string, string>();

  for (const block of clean) {
    const haystack = `${block.title} ${block.id.replace(/_/g, " ")}`.toLowerCase();
    const hayTokens = tokenize(haystack);

    const spacedId = block.id.replace(/_/g, " ");
    const exactMatch =
      containsWholePhrase(query, spacedId) || containsWholePhrase(query, block.title);

    let aliasMatch = false;
    let broadAliasKey = "";
    for (const { alias, ids } of TEST_ALIASES) {
      if (!alias.test(query)) continue;
      if (
        ids.some(
          (id) =>
            block.id === id ||
            block.id.includes(id) ||
            containsWholePhrase(haystack, id.replace(/_/g, " ")),
        )
      ) {
        aliasMatch = true;
        if (BROAD_MODALITY_ALIAS_KEYS.has(ids[0])) {
          broadAliasKey = ids[0];
        }
        break;
      }
    }

    const distinctiveHayTokens = Array.from(
      new Set(
        hayTokens.filter(
          (token) =>
            token.length >= 3 &&
            !MATCH_STOPWORDS.has(token) &&
            !GENERIC_BLOCK_TITLE_TOKENS.has(token),
        ),
      ),
    );
    const matchedDistinctiveCount = distinctiveHayTokens.filter((token) =>
      queryTokenSet.has(token),
    ).length;
    const distinctiveTokenMatch =
      distinctiveHayTokens.length > 0 &&
      (distinctiveHayTokens.length === 1
        ? matchedDistinctiveCount === 1
        : matchedDistinctiveCount === distinctiveHayTokens.length);

    if (exactMatch || aliasMatch || distinctiveTokenMatch) {
      matchedBlocks.push(block);
      if (broadAliasKey) {
        matchedBroadGroup.set(block.id, broadAliasKey);
      }
    }
  }

  if (matchedBlocks.length > 0) {
    // If multiple cards matched the SAME broad modality alias (e.g. "Strangles PCR",
    // "EHV-1/4 PCR", "Equine Influenza PCR") and the request names a distinguishing
    // pathogen/qualifier token for a subset, narrow ONLY within that modality group
    // without touching unrelated panels (e.g. Haematology/Biochemistry from "bloodwork").
    const droppedIds = new Set<string>();
    const groupMembers = new Map<string, StructuredFindingBlock[]>();
    for (const block of matchedBlocks) {
      const grp = matchedBroadGroup.get(block.id);
      if (!grp) continue;
      const list = groupMembers.get(grp) ?? [];
      list.push(block);
      groupMembers.set(grp, list);
    }
    for (const members of groupMembers.values()) {
      if (members.length <= 1) continue;
      const specificMembers = members.filter((block) => {
        const qualifierTokens = tokenize(`${block.title} ${block.id.replace(/_/g, " ")}`).filter(
          (tok) =>
            tok.length >= 3 &&
            !MATCH_STOPWORDS.has(tok) &&
            !GENERIC_BLOCK_TITLE_TOKENS.has(tok) &&
            !BROAD_MODALITY_TOKENS.has(tok),
        );
        return qualifierTokens.some((tok) => queryTokenSet.has(tok));
      });
      if (specificMembers.length > 0 && specificMembers.length < members.length) {
        const keep = new Set(specificMembers.map((b) => b.id));
        for (const m of members) {
          if (!keep.has(m.id)) droppedIds.add(m.id);
        }
      }
    }
    return droppedIds.size > 0
      ? matchedBlocks.filter((block) => !droppedIds.has(block.id))
      : matchedBlocks;
  }

  // Analyte fallback: match ONLY against explicit structured row/analyte labels
  // (never arbitrary prose words like "auscultation", "airway", "crackles", or
  // "cough" inside a deferred radiography note!).
  if (queryTokens.length === 0) return [];
  const candidates = queryTokens.filter(
    (token) => token.length >= 4 && !GENERIC_BLOCK_TITLE_TOKENS.has(token),
  );
  if (candidates.length === 0) return [];

  const analyteLabelsByBlock = new Map<string, string>();
  for (const block of clean) {
    if (isDeferredStructuredBlock(block)) continue;
    const titleNorm = block.title.trim().toLowerCase();
    const labelParts: string[] = [];
    if (block.rows && block.rows.length > 0) {
      for (const row of block.rows) {
        if (row.label.trim()) labelParts.push(row.label.trim());
      }
    } else {
      for (const entry of structuredFindingEntries([block])) {
        const lbl = entry.label.trim();
        // Exclude catch-all narrative rows whose label is just the block title itself
        if (!lbl || lbl.toLowerCase() === titleNorm) continue;
        labelParts.push(lbl);
      }
    }
    if (labelParts.length > 0) {
      analyteLabelsByBlock.set(block.id, labelParts.join(" | "));
    }
  }

  const hits = new Set<string>();
  for (const block of clean) {
    const labelText = analyteLabelsByBlock.get(block.id);
    if (!labelText) continue;
    for (const token of candidates) {
      if (!containsWholePhrase(labelText, token)) continue;
      const owners = clean.filter((other) => {
        const otherLabels = analyteLabelsByBlock.get(other.id);
        return Boolean(otherLabels && containsWholePhrase(otherLabels, token));
      });
      if (owners.length === 1) {
        hits.add(block.id);
        break;
      }
    }
  }

  return clean.filter((block) => hits.has(block.id));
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

  // A repeated title can be another report's exact ID. Only fall back to a
  // title when there is no exact ID and the title identifies a single report.
  const ids = new Set(clean.map(block => block.id));
  return clean.filter(block => {
    if (requested.has(block.id)) return true;
    const alias = slugifyFindingId(block.title);
    return requested.has(alias) && !ids.has(alias) &&
      clean.filter(other => slugifyFindingId(other.title) === alias).length === 1;
  });
}

export interface StructuredFindingEntry {
  label: string;
  value: string;
  category: string;
  referenceRange?: string;
  blockId?: string;
}

type PipeTableLayout = {
  hasCategoryCol: boolean;
  categoryCol: number;
  labelCol: number;
  valueCol: number;
  unitsCol: number;
  refCol: number;
};

function splitPipeRowPreservingEmpty(rawRow: string): string[] {
  const trimmed = rawRow.trim();
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return stripped.split("|").map((cell) => cell.trim());
}

/**
 * Splits a raw markdown pipe-table text (including single-line flattened tables
 * where rows were joined by `| |` or `||`) into individual logical pipe-table rows.
 */
function expandFlattenedPipeRows(rawText: string): string[] {
  const result: string[] = [];
  for (const rawLine of rawText.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!line.includes("|")) {
      result.push(line);
      continue;
    }
    // Split flattened markdown table rows joined with `| |` on a single line, e.g.:
    // "| Test | Analyte | Value | | --- | --- | --- | | Serum Biochemistry | Total Protein | 74 |"
    // Only split on `| |` when followed by a divider (`---`) or a repeated header/test cell
    // (NOT when `| |` is an empty Units cell inside a 6-column row like "| 0.54 | | 0.6 - 1.2 |").
    const segments = line.split(/\|\s+\|(?=\s*(?:---+|Test\b|Serum\s+Biochem|Biochem|Ha?ematolog|CBC\b|Urinalysis|Coagulation|Blood\s+Gas|Tracheal|BAL|Peritoneal|Pleural|CSF\b|Synovial|FWEC|Baermann))/i);
    for (const seg of segments) {
      const cleaned = seg.trim();
      if (!cleaned) continue;
      result.push(cleaned.startsWith("|") ? cleaned : `| ${cleaned}`);
    }
  }
  return result;
}

function isDividerPipeRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => c === "" || /^[:\-–—\s]+$/.test(c));
}

function detectPipeTableHeaderLayout(cells: string[]): PipeTableLayout | null {
  const nonEmpty = cells.filter(Boolean);
  if (nonEmpty.length < 2) return null;
  if (nonEmpty.some((c) => /\d/.test(c))) return null;

  const low = cells.map((c) => c.toLowerCase());
  const hasLabelHeader = low.some((p) =>
    /^(?:test(?:\/parameter)?|analyte|parameter|panel|category|investigation|finding|item|component)$/.test(p),
  );
  const hasValueOrRefHeader = low.some((p) =>
    /\b(?:value|result|analyte|parameter|ref(?:erence)?|range|units?|measured)\b/.test(p),
  );
  if (!hasLabelHeader || !hasValueOrRefHeader) return null;

  const analyteIdx = low.findIndex((p) =>
    /^(?:analyte|parameter|test\/parameter|item|component|measure)$/.test(p),
  );
  const testCatIdx = low.findIndex((p) =>
    /^(?:test|panel|category|group|profile|modality)$/.test(p),
  );
  const valIdx = low.findIndex((p) => /\b(?:value|result|patient|measured|finding)\b/.test(p));
  const unitsIdx = low.findIndex((p) => /^units?$/.test(p));
  const refIdx = low.findIndex((p) => /\b(?:ref(?:erence)?|range|normal|interval|ri)\b/.test(p));

  if (testCatIdx !== -1 && analyteIdx !== -1 && testCatIdx !== analyteIdx) {
    return {
      hasCategoryCol: true,
      categoryCol: testCatIdx,
      labelCol: analyteIdx,
      valueCol: valIdx !== -1 ? valIdx : analyteIdx + 1,
      unitsCol: unitsIdx,
      refCol: refIdx,
    };
  }

  const lbl = analyteIdx !== -1 ? analyteIdx : testCatIdx !== -1 ? testCatIdx : 0;
  return {
    hasCategoryCol: false,
    categoryCol: -1,
    labelCol: lbl,
    valueCol: valIdx !== -1 ? valIdx : lbl + 1,
    unitsCol: unitsIdx,
    refCol: refIdx !== -1 ? refIdx : unitsIdx === -1 && cells.length >= 3 ? lbl + 2 : -1,
  };
}

/**
 * Parses Markdown pipe-table rows cleanly while preserving empty cells (e.g.
 * empty Units on ratio analytes like `Albumin:Globulin Ratio`), combining
 * `Value` + `Units`, attaching `Reference Range`, and dropping educator `Note`
 * / `Interpretation` columns so commentary never leaks into the Result Panel.
 */
export function parseMarkdownPipeTableLines(
  rawText: string,
  defaultCategory = "",
  blockId?: string,
): { entries: StructuredFindingEntry[]; remainingLines: string[] } {
  const entries: StructuredFindingEntry[] = [];
  const remainingLines: string[] = [];
  const lines = expandFlattenedPipeRows(rawText);
  let layout: PipeTableLayout | null = null;

  for (const line of lines) {
    if (!line.includes("|")) {
      layout = null;
      remainingLines.push(line);
      continue;
    }

    const cells = splitPipeRowPreservingEmpty(line);
    if (cells.length < 2) continue;
    if (isDividerPipeRow(cells)) continue;

    const detectedHeader = detectPipeTableHeaderLayout(cells);
    if (detectedHeader) {
      layout = detectedHeader;
      continue;
    }

    if (layout) {
      const label = (cells[layout.labelCol] ?? "").trim();
      const rawVal = (cells[layout.valueCol] ?? "").trim();
      const unitPart =
        layout.unitsCol !== -1 ? (cells[layout.unitsCol] ?? "").trim() : "";
      const refPart =
        layout.refCol !== -1 ? (cells[layout.refCol] ?? "").trim() : "";
      const catPart =
        layout.hasCategoryCol && layout.categoryCol !== -1
          ? (cells[layout.categoryCol] ?? "").trim() || defaultCategory
          : defaultCategory;

      if (label && rawVal && !/^[-–—]+$/.test(label)) {
        const cleanUnit = unitPart === "-" || unitPart === "—" ? "" : unitPart;
        const cleanRef = refPart === "-" || refPart === "—" ? "" : refPart;
        const needsSpace =
          cleanUnit.length > 0 && !cleanUnit.startsWith("%") && !cleanUnit.startsWith("°");
        const formattedVal = cleanUnit
          ? `${rawVal}${needsSpace ? " " : ""}${cleanUnit}`
          : rawVal;
        entries.push({
          label,
          value: formattedVal,
          category: catPart,
          ...(cleanRef ? { referenceRange: cleanRef } : {}),
          ...(blockId ? { blockId } : {}),
        });
      }
      continue;
    }

    // Headerless pipe-table fallback preserving empty cells
    const nonEmptyCount = cells.filter(Boolean).length;
    if (nonEmptyCount < 2) continue;
    if (cells.length >= 5) {
      // "| Test | Analyte | Value | Units | Reference Range | [Note] |"
      const cat = cells[0] || defaultCategory;
      const label = cells[1] ?? "";
      const rawVal = cells[2] ?? "";
      const unit = cells[3] && cells[3] !== "-" && cells[3] !== "—" ? cells[3] : "";
      const ref = cells[4] && cells[4] !== "-" && cells[4] !== "—" ? cells[4] : "";
      if (label && rawVal) {
        const needsSpace = unit.length > 0 && !unit.startsWith("%") && !unit.startsWith("°");
        entries.push({
          label,
          value: unit ? `${rawVal}${needsSpace ? " " : ""}${unit}` : rawVal,
          category: cat,
          ...(ref ? { referenceRange: ref } : {}),
          ...(blockId ? { blockId } : {}),
        });
      }
    } else if (
      cells.length === 3 &&
      /\d/.test(cells[1]) &&
      /(?:[–—-]|^[<>≤≥])/.test(cells[2])
    ) {
      // "| Analyte | Value | Reference Range |"
      entries.push({
        label: cells[0],
        value: cells[1],
        category: defaultCategory,
        referenceRange: cells[2],
        ...(blockId ? { blockId } : {}),
      });
    } else if (cells.length === 4 && /\d/.test(cells[1])) {
      // "| Analyte | Value | Units | Reference Range |"
      const unit = cells[2] && cells[2] !== "-" && cells[2] !== "—" ? cells[2] : "";
      const ref = cells[3] && cells[3] !== "-" && cells[3] !== "—" ? cells[3] : "";
      const needsSpace = unit.length > 0 && !unit.startsWith("%") && !unit.startsWith("°");
      entries.push({
        label: cells[0],
        value: unit ? `${cells[1]}${needsSpace ? " " : ""}${unit}` : cells[1],
        category: defaultCategory,
        ...(ref ? { referenceRange: ref } : {}),
        ...(blockId ? { blockId } : {}),
      });
    } else if (cells.length >= 3) {
      // "| Category | Analyte | Value | [Units] |"
      const unit = cells[3] && cells[3] !== "-" && cells[3] !== "—" ? cells[3] : "";
      entries.push({
        label: cells[1],
        value: `${cells[2]} ${unit}`.trim(),
        category: cells[0] || defaultCategory,
        ...(blockId ? { blockId } : {}),
      });
    } else {
      entries.push({
        label: cells[0],
        value: cells[1],
        category: defaultCategory,
        ...(blockId ? { blockId } : {}),
      });
    }
  }

  return { entries, remainingLines };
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

    // Structured rows are authoritative: never re-parse them as free text.
    if (block.rows && block.rows.length > 0) {
      for (const row of block.rows) {
        const label = row.label.trim() || title;
        const value = row.value.trim();
        if (!value) continue;
        entries.push({
          label,
          value,
          category: title,
          ...(row.referenceRange ? { referenceRange: row.referenceRange } : {}),
          blockId: block.id,
        });
      }
      continue;
    }

    const { entries: tableEntries, remainingLines } = parseMarkdownPipeTableLines(
      structuredFindingText(block),
      title,
      block.id,
    );
    entries.push(...tableEntries);

    const narrative: string[] = [];
    for (const rawLine of remainingLines) {
      const line = rawLine.trim().replace(/^[-*•]\s*/, "").replace(/\*\*/g, "").trim();
      if (!line || line.includes("|")) continue;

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

export function normalizedRepeatSeriesBaseKey(title: string): string {
  const withoutInitial = stripInitialQualifierForStudent(title);
  const stripped = withoutInitial
    .replace(
      /\(\s*(?:day\s*#?\s*\d+|week\s*#?\s*\d+|admission|recheck(?:\s*#?\s*\d+)?|follow[- ]?up(?:\s*#?\s*\d+)?|pre[- ]?treatment|post[- ]?treatment|discharge|#\s*\d+|(?:repeat|sample|no\.?)(?:\s*#?\s*\d+)?|second|2nd|third|3rd|fourth|4th|fifth|5th)\s*\)/gi,
      "",
    )
    .replace(/^(?:second|2nd|third|3rd|fourth|4th|fifth|5th|repeat)\s*[-–—:]?\s+/i, "")
    .replace(
      /(?:[-–—:,]\s*|\s+)(?:day\s*#?\s*\d+|week\s*#?\s*\d+|admission|recheck(?:\s*#?\s*\d+)?|follow[- ]?up(?:\s*#?\s*\d+)?|pre[- ]?treatment|post[- ]?treatment|discharge|#\s*\d+|(?:repeat|sample|no\.?)\s*#?\s*\d+|repeat|second|2nd|third|3rd|fourth|4th|fifth|5th)\b/gi,
      "",
    )
    .trim();
  return slugifyFindingId(stripped || withoutInitial || title);
}

/**
 * When multiple unlocked structured cards represent serial repeats of the SAME
 * test (e.g. "Initial nasopharyngeal swab" and "Nasopharyngeal swab #2", or
 * "Haematology (Day 1)" and "Haematology (Day 2)"), prevents dumping all serial
 * results at once:
 * - If the student explicitly named a qualifier (e.g. "#2", "second", "Day 2",
 *   "repeat"), returns the matching repeat card(s).
 * - Otherwise releases ONLY the next unrevealed card in chronological order
 *   (so the first request reveals "Initial ..." as "Nasopharyngeal swab", and a
 *   subsequent request advances cleanly to "#2").
 */
export function selectRepeatStructuredBlocks(params: {
  matchedBlocks: readonly StructuredFindingBlock[];
  requestText: string;
  alreadyRevealed?: ReadonlyArray<{
    key?: string;
    label: string;
    source: "physical" | "diagnostic";
    category?: string;
    panelId?: string;
  }>;
}): StructuredFindingBlock[] {
  const { matchedBlocks, requestText, alreadyRevealed = [] } = params;
  if (matchedBlocks.length <= 1) return [...matchedBlocks];

  const bySeries = new Map<string, StructuredFindingBlock[]>();
  for (const block of matchedBlocks) {
    const key = normalizedRepeatSeriesBaseKey(block.title);
    const list = bySeries.get(key) ?? [];
    list.push(block);
    bySeries.set(key, list);
  }

  const revealedPanelIds = new Set<string>();
  const revealedCategories = new Set<string>();
  for (const r of alreadyRevealed) {
    if (r.source !== "diagnostic") continue;
    if (r.panelId) revealedPanelIds.add(r.panelId);
    const classified = classifyFindingPanel({
      label: r.label,
      source: "diagnostic",
      category: r.category,
    });
    revealedPanelIds.add(classified.id);
    if (r.category) {
      revealedCategories.add(slugifyFindingId(r.category));
      revealedCategories.add(slugifyFindingId(stripInitialQualifierForStudent(r.category)));
      const catPanel = classifyFindingPanel({
        label: r.category,
        source: "diagnostic",
        category: r.category,
      });
      revealedPanelIds.add(catPanel.id);
    }
  }

  const isBlockAlreadyRevealed = (block: StructuredFindingBlock): boolean => {
    if (
      revealedCategories.has(slugifyFindingId(block.title)) ||
      revealedCategories.has(slugifyFindingId(stripInitialQualifierForStudent(block.title)))
    ) {
      return true;
    }
    const titlePanelId = classifyFindingPanel({
      label: block.title,
      source: "diagnostic",
      category: block.title,
    }).id;
    if (revealedPanelIds.has(titlePanelId)) return true;

    const entries = structuredFindingEntries([block]);
    for (const entry of entries) {
      const entryPanelId = classifyFindingPanel({
        label: entry.label,
        source: "diagnostic",
        category: entry.category,
      }).id;
      if (revealedPanelIds.has(entryPanelId)) return true;
    }
    return false;
  };

  const explicitRequestQualifier = extractRepeatQualifier(requestText);
  const asksBothOrAll = /\b(?:both|all)\b/i.test(requestText);
  const keepIds = new Set<string>();

  for (const group of bySeries.values()) {
    const hasAnySeriesQualifier =
      group.length > 1 &&
      group.some(
        (b) =>
          extractRepeatQualifier(b.title) !== null ||
          /^(?:initial|first|1st|baseline)\b|\(\s*(?:initial|first|1st|baseline)\s*\)/i.test(b.title),
      );
    if (!hasAnySeriesQualifier || asksBothOrAll) {
      for (const b of group) keepIds.add(b.id);
      continue;
    }

    if (explicitRequestQualifier) {
      const exactQualMatches = group.filter(
        (b) => extractRepeatQualifier(b.title)?.slug === explicitRequestQualifier.slug,
      );
      if (exactQualMatches.length > 0) {
        for (const b of exactQualMatches) keepIds.add(b.id);
        continue;
      }
    }

    // The caller has already removed locked specimens. At a recheck, an
    // unrequested earlier visit must never take precedence over the current one.
    const latestStage = Math.max(...group.map(b => b.availableFromStage ?? 0));
    const current = group.filter(b => (b.availableFromStage ?? 0) === latestStage);
    const sorted = current.sort((a, b) => {
      const qa = extractRepeatQualifier(a.title);
      const qb = extractRepeatQualifier(b.title);
      const sa = qa ? qa.sortKey : 0;
      const sb = qb ? qb.sortKey : 0;
      if (sa !== sb) return sa - sb;
      return (a.availableFromStage ?? 0) - (b.availableFromStage ?? 0);
    });

    const nextUnrevealed = sorted.find((b) => !isBlockAlreadyRevealed(b));

    if (nextUnrevealed) {
      keepIds.add(nextUnrevealed.id);
    } else {
      keepIds.add(sorted[sorted.length - 1].id);
    }
  }

  return matchedBlocks.filter((b) => keepIds.has(b.id));
}
