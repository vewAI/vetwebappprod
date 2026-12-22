/**
 * Pure helpers for Result Panel presentation:
 * - Stripping external URLs / resource links (e.g. Moredun references) from clinical values
 * - Splitting inline reference ranges (e.g. "14.2 × 10^9/L (ref: 5.5–12.5)")
 * - Evaluating abnormal flags (high / low / abnormal / normal) with unit-family safety
 * - Grouping revealed findings into ordered, separate boxes:
 *     Physical Examination -> Haematology -> Biochemistry -> Coagulation -> Blood Gas ->
 *     Urinalysis -> FWEC -> Baermann -> Tracheal Wash -> BAL -> other fluid/imaging tests ->
 *     each standalone test in its own box.
 */

export type AbnormalFlag = "high" | "low" | "abnormal" | "normal";

export type PanelFindingInput = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  category?: string;
  panelId?: string;
  panelTitle?: string;
  referenceRange?: string;
  abnormalFlag?: AbnormalFlag;
  simulated?: boolean;
  revealedAt?: number;
};

export type GroupedResultPanel<T extends PanelFindingInput = PanelFindingInput> = {
  id: string;
  title: string;
  /** Compact Excel-style sheet label for the bottom tab bar. */
  tabLabel: string;
  order: number;
  source: "physical" | "diagnostic";
  items: T[];
  abnormalCount: number;
};

const URL_TOKEN_RE = /(?:https?:\/\/|www\.|doi\.org\/|doi:\s*10\.\d{4,9}\/)\S*/gi;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi;
const DOMAIN_ONLY_RE = /\b[a-z0-9-]+\.(?:org\.uk|gov\.uk|ac\.uk|co\.uk|com|org|edu|net)\/\S+/i;

const RESOURCE_LABEL_RE =
  /^(?:references?|further\s+reading|recommended\s+reading|reading\s+list|resources?|online\s+resources?|useful\s+links?|external\s+links?|web\s+links?|links?|bibliography|citations?|sources?|websites?|see\s+also|adapted\s+from|moredun(?:\s+foundation|\s+research)?|canter|scops|cows|cowel|beva\s+guidelines?|aaep\s+guidelines?|esccap|image\s+(?:provenance|notes?|validation|credits?)|specimen\s+(?:provenance|notes?)|teaching\s+notes?|educator\s+notes?|source\s+(?:notes?|audit|verification)|evidence\s+(?:base|table)|case\s+(?:design|metadata|provenance))\b/i;

const EDITORIAL_GUIDANCE_LABEL_RE =
  /(?:^|\b)(?:(?:canter|counter|moredun|scops|cows|beva|aaep|esccap)\b[^:]{0,40}\b(?:guidance|guideline\w*|advice|resource\w*|factsheet\w*|protocol\w*|recommendation\w*)|(?:canter|counter|clinical|parasite|worming|anthelmintic|diagnostic)?\s*guidance\s+on\b|image\s+(?:provenance|validation|notes?|credits?)|specimen\s+(?:provenance|notes?)|source\s+(?:audit|verification|notes?)|teaching\s+notes?|educator\s+notes?|facilitator\s+notes?|case\s+(?:design|metadata|provenance))\b/i;

const NON_CLINICAL_COMMENTARY_VALUE_RE =
  /\b(?:supports?\s+test\s+interpretation|not\s+a\s+fabricated\s+patient\s+result|fabricated\s+patient\s+result|limitations?\s+for\s+estimating\s+(?:worm\s+|parasite\s+)?burden|attributing\s+disease|teaching\s+case|yearling\s+case|illustrated\s+specimen|male\s+worm,\s+so\s+it\s+does\s+not|does\s+not\s+validate|validate\s+the\s+purpose|larval\s+images?|image\s+provenance|purpose\s+of\s+(?:the\s+)?(?:larval\s+)?images?|claim\s+that\s+only|pedagogical|learning\s+objectives?|marking\s+scheme|assessment\s+rubric|grading\s+rubric|used\s+for\s+teaching|adapted\s+from\s+(?:the\s+)?literature|intended\s+to\s+teach|students?\s+should\s+(?:discuss|recognise|recognize|understand|note))\b/i;

const NON_CLINICAL_SECTION_HEADING_RE =
  /^(?:#+\s*|\*\*\s*)?(?:\d+(?:\.\d+)*\.?\s+)?(?:references?(?:\s*(?:&|and)\s*(?:resources?|links?|reading|sources?))?|reference\s+list|further\s+reading|recommended\s+reading|reading\s+list|bibliography|citations?|sources?(?:\s*(?:&|and)\s*(?:provenance|evidence|validation|notes?))?|source\s+(?:verification|audit|notes?|list|table)|evidence\s+(?:base|table|summary|sources?)|online\s+resources?|resources?(?:\s*(?:&|and)\s*links?)?|useful\s+links?|external\s+links?|web\s+links?|clinical\s+guidance|guidance(?:\s+notes?)?|guidelines?(?:\s*(?:&|and)\s*references?)?|teaching\s+notes?|educator\s+notes?|facilitator\s+notes?|tutor\s+notes?|author(?:ing)?\s+notes?|editorial\s+notes?|design\s+notes?|case\s+(?:design|metadata|provenance|notes?|authoring)|learning\s+objectives?|discussion\s+questions|marking\s+scheme|assessment\s+rubric|grading\s+rubric|image\s+(?:provenance|notes?|validation|audit|credits?)|media\s+(?:provenance|notes?|credits?)|specimen\s+(?:provenance|notes?)|provenance(?:\s*(?:&|and)\s*(?:sources?|validation|notes?))?|acknowledgements?|acknowledgments?|appendi(?:x|ces)|disclaimer|copyright)\b/i;

const EXPLICIT_CLINICAL_RESUMPTION_HEADING_RE =
  /^(?:#+\s*|\*\*\s*)?(?:(?:4|5)\s+(?:physical\s+exam(?:ination)?|diagnostics?(?:\s+and\s+results?)?)|(?:stage|part)\s+\d+\s*[:.\-–—]\s*(?:history|clinical|physical|exam|initial\s+investigations?|investigations?|diagnostics?|lab|ha?ematology|biochemistry|fwec|baermann|tracheal\s+wash|bal|bronchoalveolar|imaging|endoscopy|cytology))/i;

const EDITORIAL_TABLE_HEADER_RE =
  /\b(?:source|citation|reference|provenance|what\s+it\s+supports|why\s+included|validation|guidance|url|link|teaching\s+point|image\s+(?:credit|note|source|validation)|specimen\s+note)\b/i;

/**
 * Strips non-clinical metadata, bibliography, clinical guidance, teaching notes,
 * and image/specimen provenance sections (as well as editorial citation tables)
 * from raw case documents BEFORE deterministic or semantic finding extraction.
 */
export function stripNonClinicalMetadataSections(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  const lines = raw.split(/\r?\n/);
  const kept: string[] = [];
  let skippingSection = false;
  let skippingEditorialTable = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const plain = trimmed.replace(/\*\*/g, "").trim();

    if (!plain) {
      skippingEditorialTable = false;
      if (!skippingSection) kept.push(line);
      continue;
    }

    const looksLikeHeading =
      plain.length <= 120 &&
      (/^#+\s*/.test(trimmed) ||
        /^\*\*[^*]+\*\*$/.test(trimmed) ||
        /^(?:\d+(?:\.\d+)*\.?\s+|stage\s+\d+\s*[:.\-–—]|part\s+\d+\s*[:.\-–—])/i.test(plain) ||
        !plain.includes(":") ||
        /:\s*$/.test(plain));

    if (looksLikeHeading) {
      if (EXPLICIT_CLINICAL_RESUMPTION_HEADING_RE.test(plain) && !NON_CLINICAL_SECTION_HEADING_RE.test(plain)) {
        skippingSection = false;
        skippingEditorialTable = false;
        kept.push(line);
        continue;
      }
      if (NON_CLINICAL_SECTION_HEADING_RE.test(plain)) {
        skippingSection = true;
        skippingEditorialTable = false;
        continue;
      }
    }

    if (skippingSection) continue;

    // Skip markdown pipe-tables whose header row indicates a bibliography/provenance/guidance table
    if (plain.includes("|")) {
      const cells = plain.split("|").map((c) => c.trim()).filter(Boolean);
      const isDivider = /^[-:\s|]+$/.test(plain);
      if (
        !isDivider &&
        cells.length >= 2 &&
        cells.some((c) => EDITORIAL_TABLE_HEADER_RE.test(c)) &&
        !cells.some((c) => /^(?:value|measured|patient\s+value|units?|reference\s+range|ref\.?\s*range)$/i.test(c))
      ) {
        skippingEditorialTable = true;
        continue;
      }
      if (skippingEditorialTable) continue;
    } else {
      skippingEditorialTable = false;
    }

    kept.push(line);
  }

  return kept.join("\n").trim();
}

const INSTRUCTION_HEADING_LABEL_RE =
  /^(?:(?:case|stage|nurse|tutor|vet(?:erinarian)?|lab(?:\s+tech(?:nician)?)?|persona|author|educator|facilitator|teacher|system)\s+)?(?:instructions?|prompt|behaviou?r|guidelines?|guidance|role|workflow|script|scenario|timing|pacing|rubric|feedback|learning\s+objectives?|objectives?|case\s+(?:notes?|overview|background|summary)|teaching\s+(?:notes?|points?)|discussion\s+(?:questions?|points?)|differential\s+diagnos(?:is|es)|treatment\s+plan|management\s+plan)$/i;

const INSTRUCTION_DIRECTIVE_VALUE_RE =
  /\b(?:do\s+not\s+(?:release|volunteer|disclose|recite|ask|explain|provide|reveal|mention|offer|suggest)|never\s+(?:release|volunteer|disclose|recite|ask|explain|provide|reveal|mention|quiz)|only\s+release\s+when|release\s+only\s+when|only\s+(?:provide|share|give|disclose)\s+(?:when|if)\s+the\s+student|(?:if|when)\s+the\s+student\s+(?:asks?|requests?|mentions?|selects?|clicks?)|(?:tell|direct|ask|prompt|remind|encourage|guide)\s+the\s+student\s+to|click\s+(?:on\s+)?(?:the\s+)?(?:nurse|next\s+stage)|next\s+stage\s+button|you\s+are\s+(?:a|an|the)\s+(?:veterinary|equine|canine|feline|clinical|nurse|tutor|lab)|your\s+role\s+is|stay\s+in\s+character|the\s+student\s+should|students\s+should|recommended\s+time|suggested\s+duration|result\s+panel|in\s+this\s+stage|move\s+(?:on\s+)?to\s+the\s+next\s+stage)\b/i;

const CLINICAL_MEASUREMENT_OR_FINDING_SIGNAL_RE =
  /(?:\d+(?:\.\d+)?\s*(?:%|epg|g\/l|mg\/l|mg\/dl|mmol\/l|umol\/l|µmol\/l|u\/l|iu\/l|bpm|\/min|°?[cf]|ml|mm|cm|kg|×\s*10|x\s*10|\^)|(?:^|\b)(?:negative|positive|normal|unremarkable|wnl|abnormal|elevated|increased|decreased|low|high|mild\w*|moderate\w*|marked\w*|severe\w*|crackle\w*|wheeze\w*|murmur\w*|effusion|thickened|infiltrate\w*|exudate|mucopurulent|mucoid|cytolog\w*|neutrophil\w*|eosinophil\w*|lymphocyte\w*|monocyte\w*|macrophage\w*|mast\s+cell\w*|larva\w*|eggs?|ova|strongyle\w*|dictyocaulus|parascaris|cyathostomin\w*|anoplocephala|bacteria|cocci|rods|growth|no\s+growth|none\s+seen|not\s+detected)(?:\b|$))/i;

const LAB_GENERATION_INSTRUCTION_RE =
  /\b(?:make\s+it\s+up|make\s+up\s+(?:the\s+)?(?:missing|other|remaining)|any\s+other\s+(?:marker|parameter|value|analyte|result)s?\s+(?:that\s+(?:is|are)\s+)?missing|as\s+long\s+as\s+they\s+add\s+up|summ?\s+of\s+(?:these|neutrophil\w*|lymphocyte\w*|monocyte\w*|eosinophil\w*|differential)[^.\n]{0,120}\b(?:give|equal|match)\s+(?:the\s+)?wbc|should\s+give\s+(?:the\s+)?wbc\s+value|within\s+the\s+selected\s+(?:interval|range)|just\s+(?:above|below)\s+it\b|fill\s+in\s+(?:any\s+)?(?:missing|other|remaining)\s+(?:values?|markers?|parameters?)|generate\s+(?:any\s+)?(?:missing|other|remaining)\s+(?:values?|markers?|parameters?))\b/i;

const BLOOD_PANEL_CONTAINER_LABEL_RE =
  /^(?:ha?ematolog\w*|cbc|complete\s+blood\s+count|hemogram|biochem\w*|serum\s+biochem\w*|serum\s+chem\w*|chemistry|blood\s*work|blood\s+results?|electrolytes?|coagulat\w*|blood\s+gas)$/i;

/**
 * Returns true when a Result Panel row is actually educator lab-generation
 * instructions (e.g. "lymphocytes within the selected interval; monocytes just
 * above it; ... Any other marker that is missing, make it up within normal
 * limits as long as they add up"). Those directives are still parsed by
 * `parseAuthorLabDirectives` to generate the real numeric rows, and must never
 * be rendered verbatim as a row in the Result Panel.
 */
export function isLabGenerationInstructionRow(label: string, value: string): boolean {
  const lbl = String(label || "").replace(/\*\*/g, "").replace(/:\s*$/, "").trim();
  const val = String(value || "").trim();
  if (!val) return false;
  if (/\b(?:generate|simulate|populate|fill in)(?:d)?\b.{0,100}\b(?:values?|parameters?|results?|reference|normal limits?|interval|range|analytes?)\b/i.test(val)) return true;
  if (LAB_GENERATION_INSTRUCTION_RE.test(val)) return true;
  if (
    BLOOD_PANEL_CONTAINER_LABEL_RE.test(lbl) &&
    !/\d/.test(val) &&
    /\b(?:within\s+(?:the\s+)?(?:selected\s+|reference\s+|normal\s+)?(?:interval|range|limits?)|(?:slightly|just|mildly|moderately|markedly)\s+(?:above|below|over|under)\s+(?:it|(?:the\s+)?(?:selected\s+|reference\s+|normal\s+)?(?:interval|range|limits?)))\b/i.test(
      val,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true when an extracted label/value chunk is case/stage/persona
 * instructions, workflow directives, or unstructured narrative prose rather
 * than a patient's measured clinical or diagnostic finding.
 */
export function isInstructionOrNarrativeProseChunk(label: string, value: string): boolean {
  const lbl = String(label || "").replace(/\*\*/g, "").replace(/:\s*$/, "").trim();
  const val = String(value || "").trim();
  const combined = `${lbl} ${val}`.trim();
  if (!combined) return false;
  if (lbl && INSTRUCTION_HEADING_LABEL_RE.test(lbl)) return true;
  if (INSTRUCTION_DIRECTIVE_VALUE_RE.test(combined)) return true;
  if (val.length > 260) {
    const sentenceBreaks = (val.match(/[.!?]\s+[A-Z]/g) ?? []).length;
    if (sentenceBreaks >= 2 && !CLINICAL_MEASUREMENT_OR_FINDING_SIGNAL_RE.test(val)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when an extracted label/value pair is actually educator commentary,
 * clinical guidance (e.g. CANTER/Moredun guidance on faecal egg count limitations),
 * instruction/workflow text, or image/specimen provenance metadata rather than a
 * patient's measured result.
 */
export function isNonClinicalCommentaryOrMetadata(label: string, value: string): boolean {
  const lbl = String(label || "").trim();
  const val = String(value || "").trim();
  const combined = `${lbl} ${val}`.trim();
  if (!combined) return false;
  if (EDITORIAL_GUIDANCE_LABEL_RE.test(lbl)) return true;
  if (NON_CLINICAL_COMMENTARY_VALUE_RE.test(combined)) return true;
  if (isInstructionOrNarrativeProseChunk(lbl, val)) return true;
  return false;
}

const CLINICAL_RESULT_HINT_RE =
  /\b(?:\d+(?:\.\d+)?\s*(?:epg|eggs?\s*(?:per|\/)\s*g|larva\w*|g\/l|mg\/l|mmol\/l|u\/l|iu\/l|bpm|breaths|%|×\s*10|x\s*10)|negative|positive|none\s+(?:seen|detected|observed|found)|no\s+(?:eggs?|ova|larva\w*|parasites?|strongyle\w*)|undetected|not\s+detected|strongyle\w*|parascaris|cyathostomin\w*|dictyocaulus|anoplocephala|within\s+normal\s+limits|wnl)\b/i;

/**
 * Strips inline URLs, markdown web links, and trailing citation parentheticals
 * (e.g. "(see Moredun: https://...)", "See Moredun https://...", "(Moredun Foundation)")
 * while keeping the actual clinical result.
 */
export function stripUrlsAndCitations(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  let text = raw;
  // Remove parenthetical citation clauses that carry a URL or Moredun/guideline attribution
  text = text.replace(
    /\s*\((?:[^)]*(?:https?:\/\/|www\.|doi\.org|\bmoredun\b|adapted\s+from|source\s*:|reference\s*:)[^)]*)\)/gi,
    "",
  );
  // Remove markdown links pointing to external websites
  text = text.replace(MARKDOWN_LINK_RE, () => "");
  // Remove trailing/standalone "See [Moredun]: https://..." or "Moredun: moredun.org.uk/..." clauses
  text = text.replace(
    /(?:^|[.;—–-]\s*)(?:see(?:\s+also)?(?:\s+[^:;.\n]{1,48})?|source|reference|link|more\s+info(?:rmation)?|further\s+reading|moredun[^:;.\n]{0,48})\s*[:\-–—]?\s*(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:org\.uk|gov\.uk|ac\.uk|co\.uk|com|org|edu|net)\/)\S*.*$/gim,
    "",
  );
  // Remove trailing plain-text "— Moredun Foundation" / "; see Moredun ..." attribution after a real result
  text = text.replace(
    /\s*(?:[;—–-]|\.\s+)\s*(?:see(?:\s+also)?\s+)?moredun(?:\s+(?:foundation|research|institute|guideline\w*|factsheet\w*|protocol\w*|resource\w*|website))?[^.\n]*$/gim,
    "",
  );
  text = text.replace(URL_TOKEN_RE, "");
  text = text.replace(DOMAIN_ONLY_RE, "");
  return text
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;:\-–—]+|[\s,;:\-–—]+$/g, "")
    .trim();
}

/**
 * Returns true if a candidate finding entry is actually a web URL, MIME header,
 * or bibliography/resource link rather than a patient clinical measurement.
 * Callers extracting patient entries with inline citations (e.g. "250 epg (see Moredun https://...)")
 * should run `stripUrlsAndCitations(value)` first so the clinical measurement is preserved.
 */
export function isResourceOrUrlEntry(label: string, value: string): boolean {
  const lbl = String(label || "").trim();
  const val = String(value || "").trim();
  const combined = `${lbl} ${val}`;

  if (/\b(?:https?:\/\/|www\.|doi\.org\/|application\/\w+|text\/\w+)/i.test(combined)) {
    return true;
  }
  if (DOMAIN_ONLY_RE.test(combined)) {
    return true;
  }
  if (RESOURCE_LABEL_RE.test(lbl)) {
    return true;
  }
  if (isNonClinicalCommentaryOrMetadata(lbl, val)) {
    return true;
  }
  if (/\bmoredun\b/i.test(combined) && !CLINICAL_RESULT_HINT_RE.test(val)) {
    return true;
  }
  return false;
}

function normalizeRangeComparisonKey(text: string): string {
  return normalizeSuperscripts(String(text || ""))
    .toLowerCase()
    .replace(/^(?:ref(?:erence)?(?:\s+range|\s+interval)?|r\.?i\.?|normal(?:\s+range)?|rr)\s*[:=]?\s*/i, "")
    .replace(/[,;]\s*(?:high|low|elevated|decreased|normal|wnl|abnormal)\s*$/i, "")
    .replace(/[–—−]/g, "-")
    .replace(/[×*]/g, "x")
    .replace(/\s+/g, "")
    .trim();
}

function extractRangeNumberSignature(text: string): string {
  const cleaned = normalizeSuperscripts(String(text || ""))
    .replace(/([×x*]\s*10(?:\^?\d+))/gi, "")
    .replace(/[–—−]/g, "-");
  const nums = cleaned.match(/[<>≤≥]?\s*\d+(?:\.\d+)?/g);
  if (!nums || nums.length === 0) return "";
  return nums.map((n) => n.replace(/\s+/g, "")).join("|");
}

/**
 * Splits and strips an inline reference range embedded inside a measured value, e.g.:
 *   "14.2 × 10⁹/L (ref: 5.5–12.5 × 10⁹/L)" -> { value: "14.2 × 10⁹/L", referenceRange: "5.5–12.5 × 10⁹/L" }
 *   "68 g/L [57–79 g/L]"                   -> { value: "68 g/L", referenceRange: "57–79 g/L" }
 *   "2.4 mmol/L (0.5–1.5 mmol/L)"          -> { value: "2.4 mmol/L", referenceRange: "0.5–1.5 mmol/L" }
 *   "38% (32–48%)"                         -> { value: "38%", referenceRange: "32–48%" }
 *   "500 U/L (150–400 U/L) High"           -> { value: "500 U/L High", referenceRange: "150–400 U/L" }
 *
 * When `knownReferenceRange` is already supplied from a structured table or species profile,
 * any duplicate inline parenthetical/bracketed copy is ALWAYS stripped from `value` so the
 * Result Panel never displays `value (ref range)` next to a separate `Reference Range` column.
 */
export function splitInlineReferenceRange(
  rawValue: string,
  knownReferenceRange?: string,
): {
  value: string;
  referenceRange?: string;
} {
  const trimmed = String(rawValue || "").trim();
  const knownRef = typeof knownReferenceRange === "string" ? knownReferenceRange.trim() : "";
  if (!trimmed) return knownRef ? { value: "", referenceRange: knownRef } : { value: "" };

  const finalize = (cleanedVal: string, extractedRef?: string) => ({
    value: cleanedVal
      .replace(/\s*[;,]\s*$/, "")
      .replace(/\s{2,}/g, " ")
      .trim(),
    referenceRange: knownRef || extractedRef || undefined,
  });

  // 0. If caller already has a known reference range, strip any matching inline (...) or [...] copy
  if (knownRef) {
    const knownKey = normalizeRangeComparisonKey(knownRef);
    const knownNums = extractRangeNumberSignature(knownRef);
    const stripped = trimmed.replace(/\s*[(\[]\s*([^()\[\]]+?)\s*[)\]]/g, (full, inside: string, offset: number) => {
      // Never erase the entire string if the value itself starts with parentheses
      if (offset === 0) return full;
      const inKey = normalizeRangeComparisonKey(inside);
      if (
        knownKey &&
        inKey &&
        (inKey === knownKey ||
          (knownKey.startsWith(inKey) && /\d/.test(inKey) && /(?:[-–—]|\bto\b|[<>≤≥])/i.test(inside)))
      ) {
        return "";
      }
      if (knownNums && /(?:[-–—]|\bto\b|^[<>≤≥])/i.test(inside.trim())) {
        const inNums = extractRangeNumberSignature(inside);
        if (inNums && inNums === knownNums) {
          return "";
        }
      }
      return full;
    });
    const candidate = stripped.replace(/\s{2,}/g, " ").trim();
    if (candidate && candidate !== trimmed) {
      return finalize(candidate, knownRef);
    }
  }

  const tailFlagPattern =
    "((?:[↑↓*]+|\\b(?:high|low|elevated|decreased|normal|wnl|abnormal|H|L)\\b|\\(\\s*(?:H|L|high|low|normal|abnormal|wnl)\\s*\\)|\\[\\s*(?:H|L|high|low|normal|abnormal|wnl)\\s*\\]|\\s)*)";

  // 1. Explicitly labeled parenthetical/bracketed ref range anywhere near end
  const labeledMatch = trimmed.match(
    new RegExp(
      `^(.*?)\\s*[(\\[]\\s*(?:ref(?:erence)?(?:\\s+range|\\s+interval)?|r\\.?i\\.?|normal(?:\\s+range)?|rr)\\s*[:=]?\\s*([^)\\]]+?)\\s*[)\\]]\\s*${tailFlagPattern}$`,
      "i",
    ),
  );
  if (labeledMatch && labeledMatch[1].trim().length > 0 && /\d/.test(labeledMatch[2])) {
    const tailFlag = labeledMatch[3]?.trim();
    const cleanedVal = `${labeledMatch[1].trim()}${tailFlag ? ` ${tailFlag}` : ""}`.trim();
    const cleanedRef = labeledMatch[2]
      .replace(/[,;]\s*(?:high|low|elevated|decreased|normal|wnl|abnormal)\s*$/i, "")
      .trim();
    if (cleanedRef) {
      return finalize(cleanedVal, cleanedRef);
    }
  }

  // 2. Trailing semicolon/comma-separated labeled ref: "14.2 × 10^9/L; ref: 5.5–12.5"
  const semiMatch = trimmed.match(
    /^(.+?)[;,]\s*(?:ref(?:erence)?(?:\s+range|\s+interval)?|r\.?i\.?|normal(?:\s+range)?|rr)\s*[:=]\s*([^;,]+)$/i,
  );
  if (semiMatch && /\d/.test(semiMatch[2])) {
    return finalize(semiMatch[1].trim(), semiMatch[2].trim());
  }

  // 3. Unlabeled trailing bracketed numeric range when value starts with a number (including < / > / <= / >=
  //    and scientific units like × 10⁹/L, x 10^9/L, 10e9/L, /mm3)
  const bareBracketMatch = trimmed.match(
    new RegExp(
      `^((?:[<>≤≥]\\s*)?-?\\d+(?:[.,]\\d+)?(?:\\s*(?:[×x*]\\s*10(?:\\^?\\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)|e\\d+)?\\s*[^(\\[]*?)?)\\s*[(\\[]\\s*((?:[<>≤≥]\\s*)?-?\\d+(?:[.,]\\d+)?(?:\\s*(?:[–—−-]|to)\\s*[+-]?\\d+(?:[.,]\\d+)?)?[^)\\]]*)\\s*[)\\]]\\s*${tailFlagPattern}$`,
      "i",
    ),
  );
  if (bareBracketMatch) {
    const before = bareBracketMatch[1].trim();
    const inside = bareBracketMatch[2].trim();
    const looksLikeRange =
      /(?:[–—−-]|\bto\b|^[<>≤≥])/i.test(inside) &&
      !/\b(?:foal|year|month|day|hour|adult\s+only|mg\/kg|ml\/kg)\b/i.test(inside);
    if (before.length > 0 && looksLikeRange) {
      const tail = bareBracketMatch[3]?.trim();
      const cleanedVal = `${before}${tail ? ` ${tail}` : ""}`.trim();
      const cleanedRef = inside
        .replace(/[,;]\s*(?:high|low|elevated|decreased|normal|wnl|abnormal)\s*$/i, "")
        .trim();
      return finalize(cleanedVal, cleanedRef);
    }
  }

  return finalize(trimmed);
}

function normalizeSuperscripts(s: string): string {
  const map: Record<string, string> = {
    "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
    "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
  };
  return s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => map[c] ?? c);
}

type UnitFamily =
  | "g_l"
  | "g_dl"
  | "mmol_l"
  | "mg_dl"
  | "umol_l"
  | "u_l"
  | "pct"
  | "l_l"
  | "fl"
  | "pg"
  | "e9_l"
  | "e12_l"
  | "e3_ul"
  | "e6_ul"
  | "cells_ul"
  | "epg"
  | "sec"
  | "c"
  | "f"
  | "bpm"
  | "mmhg"
  | "meq_l";

export function detectUnitFamily(text: string): UnitFamily | null {
  const norm = normalizeSuperscripts(String(text || "")).toLowerCase().replace(/µ|μ/g, "u");
  if (/\bg\s*\/\s*dl\b/i.test(norm)) return "g_dl";
  if (/\b(?:g|gm)\s*\/\s*l\b/i.test(norm) && !/\b(?:m|u)g\s*\/\s*l\b/i.test(norm)) return "g_l";
  if (/\bmmol\s*\/\s*l\b/i.test(norm)) return "mmol_l";
  if (/\bmeq\s*\/\s*l\b/i.test(norm)) return "meq_l";
  if (/\bmg\s*\/\s*dl\b/i.test(norm)) return "mg_dl";
  if (/\bumol\s*\/\s*l\b/i.test(norm)) return "umol_l";
  if (/\b(?:iu|u)\s*\/\s*l\b/i.test(norm)) return "u_l";
  if (/\b10\s*\^?\s*12\s*\/\s*l\b/i.test(norm)) return "e12_l";
  if (/\b10\s*\^?\s*9\s*\/\s*l\b/i.test(norm)) return "e9_l";
  if (/\b10\s*\^?\s*6\s*\/\s*ul\b/i.test(norm)) return "e6_ul";
  if (/\b10\s*\^?\s*3\s*\/\s*ul\b/i.test(norm)) return "e3_ul";
  if (/\/\s*ul\b|\bcells\s*\/\s*ul\b/i.test(norm)) return "cells_ul";
  if (/%|\bpercent\b/i.test(norm)) return "pct";
  if (/\bl\s*\/\s*l\b/i.test(norm)) return "l_l";
  if (/\bfl\b/i.test(norm)) return "fl";
  if (/\bpg\b/i.test(norm)) return "pg";
  if (/\bepg\b|\beggs?\s*(?:per|\/)\s*g/i.test(norm)) return "epg";
  if (/\bsec(?:ond)?s?\b/i.test(norm)) return "sec";
  if (/°\s*c\b|\bdeg\s*c\b/i.test(norm)) return "c";
  if (/°\s*f\b|\bdeg\s*f\b/i.test(norm)) return "f";
  if (/\bmm\s*hg\b/i.test(norm)) return "mmhg";
  if (/\bbpm\b|\bbreaths\s*\/\s*min\b|\bbeats\s*\/\s*min\b/i.test(norm)) return "bpm";
  return null;
}

function areUnitsCompatible(valUnit: UnitFamily | null, refUnit: UnitFamily | null): boolean {
  if (!valUnit || !refUnit) return true;
  if (valUnit === refUnit) return true;
  // Numerically equivalent clinical units
  const equivPairs = new Set([
    "mmol_l:meq_l",
    "meq_l:mmol_l",
    "e9_l:e3_ul",
    "e3_ul:e9_l",
    "e12_l:e6_ul",
    "e6_ul:e12_l",
  ]);
  return equivPairs.has(`${valUnit}:${refUnit}`);
}

function extractLeadingNumber(text: string): number | null {
  const cleaned = normalizeSuperscripts(String(text || ""))
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
    .trim();
  // Do not treat an authored range string like "8–16 breaths/min" as a single measured point
  if (/^[+-]?\d+(?:\.\d+)?\s*[–—-]\s*[+-]?\d+(?:\.\d+)?/.test(cleaned)) {
    return null;
  }
  const m = cleaned.match(/^(?:[<>≤≥~≈]\s*)?([+-]?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const num = Number(m[1]);
  return Number.isFinite(num) ? num : null;
}

/**
 * Evaluates whether a finding value is high, low, qualitatively abnormal, or normal
 * against its explicit markers and/or reference range.
 */
export function evaluateAbnormalFlag(
  rawValue: string,
  rawReferenceRange?: string,
  simulated?: boolean,
): AbnormalFlag {
  if (simulated) return "normal";
  const val = String(rawValue || "").trim();
  if (!val) return "normal";

  // 1. Explicit authored high/low indicators
  if (
    /[↑⬆]|\(\s*H\s*\)|\[\s*H\s*\]|\bHIGH\b|\b(?:markedly|mildly|moderately|severely|slightly)?\s*(?:elevated|increased|above\s+(?:normal|ref(?:erence)?))\b/i.test(
      val,
    ) &&
    !/\b(?:not|no|without)\s+(?:elevated|increased|high)\b/i.test(val)
  ) {
    return "high";
  }
  if (
    /[↓⬇]|\(\s*L\s*\)|\[\s*L\s*\]|\bLOW\b|\b(?:markedly|mildly|moderately|severely|slightly)?\s*(?:decreased|reduced|below\s+(?:normal|ref(?:erence)?))\b/i.test(
      val,
    ) &&
    !/\b(?:not|no|without)\s+(?:decreased|reduced|low)\b/i.test(val)
  ) {
    return "low";
  }

  // 2. Numeric comparison against reference range (guarded by unit compatibility)
  const ref = String(rawReferenceRange || "").trim();
  if (ref) {
    // Strip trailing alternate comma/paren clauses like "(75–140 mg/dL)" or ", 60–80 (foal)"
    const primaryRef = normalizeSuperscripts(ref)
      .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
      .replace(/,\s*[^,]*\b(?:foal|puppy|kitten|calf|neonat\w*|ionized)\b.*$/i, "")
      .replace(/\s*\([^)]*\)\s*$/g, "")
      .trim();

    const valNum = extractLeadingNumber(val);
    const valUnit = detectUnitFamily(val);
    const refUnit = detectUnitFamily(primaryRef);

    if (valNum !== null && areUnitsCompatible(valUnit, refUnit)) {
      const bounded = primaryRef.match(
        /^([+-]?\d+(?:\.\d+)?)\s*(?:[–—-]|\bto\b)\s*([+-]?\d+(?:\.\d+)?)/i,
      );
      if (bounded) {
        const lo = Number(bounded[1]);
        const hi = Number(bounded[2]);
        if (Number.isFinite(lo) && Number.isFinite(hi) && hi >= lo) {
          if (valNum < lo) return "low";
          if (valNum > hi) return "high";
          return "normal";
        }
      }

      const upper = primaryRef.match(/^([<≤])\s*([+-]?\d+(?:\.\d+)?)/);
      if (upper) {
        const hi = Number(upper[2]);
        if (Number.isFinite(hi)) {
          // Handle measured strings written as "< 50 epg" against "< 200 epg"
          if (/^[<≤]/.test(val) && valNum <= hi) return "normal";
          if (upper[1] === "<" ? valNum >= hi && valNum > 0 : valNum > hi) return "high";
          return "normal";
        }
      }

      const lower = primaryRef.match(/^([>≥])\s*([+-]?\d+(?:\.\d+)?)/);
      if (lower) {
        const lo = Number(lower[2]);
        if (Number.isFinite(lo)) {
          if (/^[>≥]/.test(val) && valNum >= lo) return "normal";
          if (lower[1] === ">" ? valNum <= lo : valNum < lo) return "low";
          return "normal";
        }
      }
    }
  }

  // 3. Explicit normal strings
  if (
    /^(?:within\s+normal\s+limits|wnl|normal|unremarkable|negative|none\s+(?:seen|detected|observed)|not\s+detected|no\s+abnormalities|0\s*epg)\b/i.test(
      val,
    )
  ) {
    return "normal";
  }

  // 4. Qualitative positive / pathology flags (excluding negated phrasing)
  const qualitativeAbn = val.match(
    /\b(positive|larvae\s+(?:present|detected|seen|recovered|isolated)|dictyocaulus\s+(?:arnfieldi\s+)?larvae|eosinophilia|neutrophilia|leukocytosis|leucocytosis|leukopenia|leucopenia|lymphopenia|anaemia|anemia|thrombocytopenia|azotaemia|azotemia|hyperbilirubinaemia|hypoalbuminaemia|hyperglobulinaemia|hyperfibrinogenaemia|abnormal)\b/i,
  );
  if (qualitativeAbn && qualitativeAbn.index !== undefined) {
    const prefix = val.slice(Math.max(0, qualitativeAbn.index - 22), qualitativeAbn.index);
    if (!/\b(?:no|not|negative\s+for|without|absent|none|nil|zero)\s+$/i.test(prefix)) {
      return "abnormal";
    }
  }

  return "normal";
}

function normToken(s: string): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ae/g, "e")
    .replace(/oe/g, "e")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const HAEMATOLOGY_ANALYTE_RE =
  /^(?:rbc|red\s+blood\s+cells?(?:\s+count)?|erythrocytes?|pcv|hct|hematocrit|packed\s+cell\s+volume|hb|hgb|hemoglobin|mcv|mch|mchc|rdw|reticulocytes?|wbc|white\s+blood\s+cells?(?:\s+count)?|white\s+cell\s+count|leukocytes?|leucocytes?|neutrophils?|segmented\s+neutrophils?|segs?|band\s+neutrophils?|bands?|lymphocytes?|monocytes?|eosinophils?|basophils?|platelets?|plt|thrombocytes?|mpv|blood\s+smear|cbc|hematology|complete\s+blood\s+count|hemogram|differential)\b/i;

const BIOCHEMISTRY_ANALYTE_RE =
  /^(?:glucose|blood\s+glucose|urea|bun|urea\s+bun|blood\s+urea\s+nitrogen|creatinine|creatine|sdma|total\s+protein|total\s+plasma\s+protein|total\s+serum\s+protein|serum\s+total\s+protein|tp|tpp|albumin|alb|globulin|glob|a\s*g\s*ratio|albumin\s+globulin\s+ratio|ast|aspartate\s+aminotransferase|alp|alkp|alkaline\s+phosphatase|ggt|gamma\s+glutamyl|gldh|glutamate\s+dehydrogenase|alt|alanine\s+aminotransferase|sdh|sorbitol\s+dehydrogenase|ldh|lactate\s+dehydrogenase|ck|cpk|creatine\s+kinase|creatine\s+phosphokinase|bilirubin|total\s+bilirubin|direct\s+bilirubin|indirect\s+bilirubin|conjugated\s+bilirubin|unconjugated\s+bilirubin|bile\s+acids?|calcium|ionized\s+calcium|ca|phosphorus|phosphate|phos|magnesium|mg|sodium|na|potassium|k|chloride|cl|cholesterol|triglycerides?|lactate|blood\s+lactate|nefa|non\s+esterified|bhb|beta\s+hydroxybutyrate|amylase|lipase|iron|serum\s+iron|biochemistry|serum\s+biochemistry|chemistry|serum\s+chemistry|liver\s+enzymes?|renal\s+panel|electrolytes?)\b/i;

const ADDITIONAL_ANALYTE_RE =
  /^(?:fibrinogen|fib|saa|serum\s+amyloid\s+a|amyloid\s+a|troponin|cardiac\s+troponin|ctni|acth|resting\s+acth|insulin|cortisol|t4|total\s+t4|free\s+t4|thyroid|tsh|vitamin\s+[a-z0-9]+|selenium|haptoglobin|crp|c\s+reactive\s+protein|progesterone|testosterone|estradiol|estrone|amh|anti\s+mullerian|inhibin|electrophoresis|serum\s+electrophoresis|alpha\s+[12]\s+globulin|beta\s+[12]\s+globulin|gamma\s+globulin)\b/i;

const COAGULATION_ANALYTE_RE =
  /^(?:pt|prothrombin\s+time|aptt|ptt|partial\s+thromboplastin|activated\s+partial|act|activated\s+clotting|inr|d\s*dimers?|fdp|factor\s+[ivx]+|antithrombin|coagulation)\b/i;

const BLOOD_GAS_ANALYTE_RE =
  /^(?:blood\s+ph|arterial\s+ph|venous\s+ph|ph|pao2|pvo2|po2|paco2|pvco2|pco2|base\s+excess|be|hco3|bicarbonate|anion\s+gap|tco2|sao2|spo2|blood\s+gas|abg|vbg|arterial\s+blood\s+gas|venous\s+blood\s+gas)\b/i;

const URINALYSIS_ANALYTE_RE =
  /^(?:usg|urine\s+specific\s+gravity|specific\s+gravity|urine\s+ph|urinalysis|urine\s+\w+|fractional\s+excretion|creatinine\s+clearance|urine\s+sediment|ketonuria|proteinuria|glucosuria|upc)\b/i;

export type RepeatQualifier = {
  slug: string;
  label: string;
  sortKey: number;
  isNumberedHash: boolean;
};

/**
 * Strips author-only "Initial" / "First" / "1st" / "Baseline" prefixes or
 * parenthetical tags from student-facing test headings and row labels so
 * students are never tipped off that a follow-up / repeat test will be needed.
 */
export function stripInitialQualifierForStudent(text: string): string {
  const raw = String(text || "").trim();
  if (!raw) return "";
  const stripped = raw
    .replace(/\(\s*(?:initial|first|1st|baseline)\s*\)/gi, "")
    .replace(/^(?:initial|first|1st|baseline)\s*[-–—:]?\s+/i, "")
    .replace(/\s*[-–—:,]\s*(?:initial|first|1st|baseline)\s*$/i, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–—:,]+|[\s\-–—:,]+$/g, "")
    .trim();
  if (!stripped) return raw;
  if (stripped === raw) return raw;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/**
 * Extracts a repeat/timepoint qualifier from a test heading/category such as
 * "Day 1", "Day 2", "Day 1 #1", "Recheck", "Follow-up", "Admission", "#1", "#2",
 * "Second ...", "Third ...", or "Repeat ..." so multi-day or serial tests render
 * as separate sheet tabs instead of collapsing into a single table.
 */
export function extractRepeatQualifier(text: string): RepeatQualifier | null {
  const raw = String(text || "").trim();
  if (!raw) return null;

  const parts: string[] = [];
  const slugs: string[] = [];
  let sortKey = 1000;
  let isNumberedHash = false;

  const dayMatch = raw.match(/\bday\s*#?\s*(\d+)\b/i);
  if (dayMatch) {
    const n = Number(dayMatch[1]);
    parts.push(`Day ${n}`);
    slugs.push(`day_${n}`);
    sortKey = 100 + n * 10;
  } else {
    const weekMatch = raw.match(/\bweek\s*#?\s*(\d+)\b/i);
    if (weekMatch) {
      const n = Number(weekMatch[1]);
      parts.push(`Week ${n}`);
      slugs.push(`week_${n}`);
      sortKey = 300 + n * 10;
    } else {
      const hourMatch = raw.match(/\b(?:hour\s*(\d+)|(\d+)\s*h(?:ours?|rs?)?\s*(?:post|recheck|follow[- ]?up))\b/i);
      if (hourMatch) {
        const n = Number(hourMatch[1] ?? hourMatch[2]);
        parts.push(`${n}h`);
        slugs.push(`h_${n}`);
        sortKey = 50 + n;
      } else if (/\badmission\b/i.test(raw)) {
        parts.push("Admission");
        slugs.push("admission");
        sortKey = 10;
      } else if (/\bpre[- ]?treatment\b/i.test(raw)) {
        parts.push("Pre-treatment");
        slugs.push("pre_treatment");
        sortKey = 20;
      } else if (/\bpost[- ]?treatment\b/i.test(raw)) {
        parts.push("Post-treatment");
        slugs.push("post_treatment");
        sortKey = 400;
      } else {
        const recheckMatch = raw.match(/\b(recheck|follow[- ]?up)(?:\s*#?\s*(\d+))?\b/i);
        if (recheckMatch) {
          const base = recheckMatch[1].toLowerCase().startsWith("follow") ? "Follow-up" : "Recheck";
          const n = recheckMatch[2] ? Number(recheckMatch[2]) : null;
          parts.push(n !== null ? `${base} ${n}` : base);
          slugs.push(n !== null ? `${base.toLowerCase().replace(/[^a-z]/g, "_")}_${n}` : base.toLowerCase().replace(/[^a-z]/g, "_"));
          sortKey = 500 + (n ?? 1) * 10;
        } else if (/\bdischarge\b/i.test(raw.replace(/\bnasal\s+discharge\b/gi, ""))) {
          parts.push("Discharge");
          slugs.push("discharge");
          sortKey = 900;
        }
      }
    }
  }

  const hashMatch = raw.match(/(?:#\s*(\d+)\b|\b(?:repeat|sample|no\.?)\s*#?\s*(\d+)\b)/i);
  if (hashMatch) {
    const isExplicitHash = hashMatch[1] !== undefined;
    const n = Number(hashMatch[1] ?? hashMatch[2]);
    // Keep explicit "#1"/"#2" alongside "Day 1"/"Day 2" (e.g. "Day 1 #1"); only skip
    // word duplicates like "Recheck 2" + "repeat 2".
    if (isExplicitHash || !parts.some((p) => p.endsWith(` ${n}`))) {
      parts.push(`#${n}`);
      slugs.push(`n${n}`);
      if (parts.length === 1) {
        isNumberedHash = true;
        sortKey = 600 + n;
      } else {
        sortKey += n;
      }
    }
  } else if (parts.length === 0) {
    const ordinalMatch = raw.match(/\b(second|2nd|third|3rd|fourth|4th|fifth|5th)\b/i);
    if (ordinalMatch) {
      const tok = ordinalMatch[1].toLowerCase();
      const n =
        tok === "second" || tok === "2nd"
          ? 2
          : tok === "third" || tok === "3rd"
            ? 3
            : tok === "fourth" || tok === "4th"
              ? 4
              : 5;
      parts.push(`#${n}`);
      slugs.push(`n${n}`);
      isNumberedHash = true;
      sortKey = 600 + n;
    } else if (/^(?:repeat)\b|\(\s*repeat\s*\)|[-–—:,]\s*repeat\s*$/i.test(raw)) {
      parts.push("#2");
      slugs.push("n2");
      isNumberedHash = true;
      sortKey = 602;
    }
  }

  if (parts.length === 0) return null;
  return {
    slug: slugs.join("_"),
    label: parts.join(" "),
    sortKey,
    isNumberedHash,
  };
}

function stripRepeatQualifierText(text: string): string {
  const cleaned = String(text || "")
    .replace(/\(\s*(?:day\s*#?\s*\d+|week\s*#?\s*\d+|admission|recheck(?:\s*#?\s*\d+)?|follow[- ]?up(?:\s*#?\s*\d+)?|pre[- ]?treatment|post[- ]?treatment|discharge|#\s*\d+|(?:repeat|sample|no\.?)(?:\s*#?\s*\d+)?|second|2nd|third|3rd|fourth|4th|fifth|5th|initial|first|1st|baseline)(?:\s*[,/\-–—]?\s*(?:#\s*\d+|(?:repeat|sample)\s*#?\s*\d+))?\s*\)/gi, "")
    .replace(/^(?:second|2nd|third|3rd|fourth|4th|fifth|5th|repeat|initial|first|1st|baseline)\s*[-–—:]?\s+/i, "")
    .replace(/(?:[-–—:,]\s*|\s+)(?:day\s*#?\s*\d+|week\s*#?\s*\d+|admission|recheck(?:\s*#?\s*\d+)?|follow[- ]?up(?:\s*#?\s*\d+)?|pre[- ]?treatment|post[- ]?treatment|discharge|#\s*\d+|(?:repeat|sample|no\.?)\s*#?\s*\d+|repeat|second|2nd|third|3rd|fourth|4th|fifth|5th|initial|first|1st|baseline)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–—:,]+|[\s\-–—:,]+$/g, "")
    .trim();
  if (!cleaned) return "";
  if (/^(?:p[hH]|p[av]?(?:O2|CO2)|aPTT|cTnI|[ft]T[34]|mRNA)\b/.test(cleaned)) {
    return cleaned;
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

const COMPACT_TAB_LABELS: Record<string, string> = {
  physical: "Physical Exam",
  haematology: "Haematology",
  biochemistry: "Biochemistry",
  additional: "Additional",
  coagulation: "Coagulation",
  blood_gas: "Blood Gas",
  urinalysis: "Urinalysis",
  fwec: "FWEC",
  baermann: "Baermann",
  tracheal_wash: "Tracheal Wash",
  bal: "BAL",
  peritoneal_fluid: "Peritoneal",
  pleural_fluid: "Pleural",
  synovial_fluid: "Synovial",
  csf: "CSF",
  endoscopy: "Endoscopy",
  radiography: "Radiography",
  ultrasound: "Ultrasound",
  scintigraphy: "Scintigraphy",
  mri: "MRI",
  ct: "CT",
  ecg: "ECG",
  microbiology: "Bacteriology",
  pcr_serology: "PCR",
  biopsy: "Biopsy",
};

export function formatPanelTabLabel(panelId: string, panelTitle: string): string {
  const [baseId] = panelId.split("::");
  const qualifier = extractRepeatQualifier(panelTitle);
  const compactBase = COMPACT_TAB_LABELS[baseId];
  if (compactBase) {
    if (!qualifier) return compactBase;
    return qualifier.isNumberedHash ? `${compactBase} ${qualifier.label}` : `${compactBase} (${qualifier.label})`;
  }
  return panelTitle.trim() || "Results";
}

export function isBedsideBloodPanel(title: string): boolean {
  const text = normToken(title);
  return /\b(?:bedside|point of care|poc) blood panel\b/.test(text) ||
    (/\b(?:pcv|packed cell volume)\b/.test(text) &&
      /\b(?:tp|tpp|protein)\b/.test(text) && /\blactate\b/.test(text));
}

function classifyBaseFindingPanel(item: {
  label: string;
  source: "physical" | "diagnostic";
  category?: string;
}): { id: string; title: string; order: number } {
  if (item.source === "physical") {
    return { id: "physical", title: "Physical Examination", order: 0 };
  }

  const catNorm = normToken(item.category ?? "");
  const lblNorm = normToken(item.label);
  const both = `${catNorm} ${lblNorm}`.trim();

  // 1. Specific dedicated tests/modalities ALWAYS get their own box (checked BEFORE blood panels
  //    so e.g. "Tracheal wash: Eosinophils 28%" never mixes into Haematology!).
  if (/\b(?:fwec|fec|fecal\s+(?:worm\s+|warm\s+(?:up\s+)?)?egg|worm\s+egg\s+count|mcmaster|strongyle\s+egg|fecal\s+(?:flotation|parasitology|count|sample|analysis))\b/.test(both)) {
    return { id: "fwec", title: "Faecal Worm Egg Count (FWEC)", order: 6 };
  }
  if (/\b(?:ba?ermann|bairmann?|bearmann?|lungworm\s+larv|dictyocaulus\s+larv|fecal\s+larv)\b/.test(both)) {
    return { id: "baermann", title: "Baermann Test", order: 7 };
  }
  if (/\b(?:tracheal\s+(?:wash|aspirate)|trach\s+wash|tta|transtracheal)\b/.test(both)) {
    return { id: "tracheal_wash", title: "Tracheal Wash", order: 8 };
  }
  if (/\b(?:broncho\s*alveolar(?:\s+lavage)?|bal|balf)\b/.test(both)) {
    return { id: "bal", title: "Bronchoalveolar Lavage (BAL)", order: 9 };
  }
  if (/\b(?:peritoneal\s+fluid|abdominocentesis|peritoneal)\b/.test(both)) {
    return { id: "peritoneal_fluid", title: "Peritoneal Fluid", order: 10 };
  }
  if (/\b(?:pleural\s+fluid|thoracocentesis|pleural)\b/.test(both)) {
    return { id: "pleural_fluid", title: "Pleural Fluid", order: 11 };
  }
  if (/\b(?:synovial\s+fluid|arthrocentesis|joint\s+fluid)\b/.test(both)) {
    return { id: "synovial_fluid", title: "Synovial Fluid", order: 12 };
  }
  if (/\b(?:cerebrospinal\s+fluid|csf)\b/.test(both)) {
    return { id: "csf", title: "Cerebrospinal Fluid (CSF)", order: 13 };
  }
  if (/\b(?:urinalysis|urine)\b/.test(catNorm) || URINALYSIS_ANALYTE_RE.test(lblNorm)) {
    return { id: "urinalysis", title: "Urinalysis", order: 5 };
  }
  if (/\b(?:endoscop\w*|bronchoscop\w*|tracheoscop\w*|gastroscop\w*|rhinoscop\w*)\b/.test(both)) {
    return { id: "endoscopy", title: "Endoscopy", order: 14 };
  }
  if (/\b(?:radiograph\w*|x\s*ray\w*)\b/.test(both)) {
    return { id: "radiography", title: "Radiography", order: 15 };
  }
  if (/\b(?:ultrasound\w*|echocardiogra\w*|sonogra\w*)\b/.test(both)) {
    return { id: "ultrasound", title: "Ultrasound", order: 16 };
  }
  if (/\b(?:scintigraph\w*|bone\s+scan)\b/.test(both)) {
    return { id: "scintigraphy", title: "Scintigraphy", order: 16.2 };
  }
  if (/\b(?:mri|magnetic\s+resonance)\b/.test(both)) {
    return { id: "mri", title: "MRI", order: 16.4 };
  }
  // Ct is a measurement within a PCR report, even when the row only says "Ct value".
  const otherAssay = /\b(?:culture|sensitivity|antibiogram|serolog\w*|elisa|coggins|ct scan)\b/.test(lblNorm);
  const cycleThreshold = /\b(?:ct values?|cycle threshold)\b/.test(both) ||
    (/\bct\b/.test(both) && /\b(?:nasopharyngeal|nasal)\s+swab\b/.test(both));
  if (cycleThreshold || /\bq?pcr\b/.test(lblNorm) || (!otherAssay && /\bq?pcr\b/.test(catNorm))) {
    return { id: "pcr_serology", title: "PCR", order: 19 };
  }
  if (/\b(?:ct\s+scan|computed\s+tomograph\w*|cat\s+scan|ct)\b/.test(both)) {
    return { id: "ct", title: "CT", order: 16.6 };
  }
  if (/\b(?:ecg|ekg|electrocardiogra\w*)\b/.test(both)) {
    return { id: "ecg", title: "ECG", order: 17 };
  }
  if (/\b(?:culture|sensitivity|antibiogram|microbiolog\w*|bacteriolog\w*|bacterial\s+c\s*s)\b/.test(both)) {
    return { id: "microbiology", title: "Bacteriology", order: 18 };
  }
  if (/\b(?:serolog\w*|elisa|coggins)\b/.test(both)) {
    return { id: "serology", title: "Serology", order: 19 };
  }
  if (/\b(?:biops\w*|histopath\w*)\b/.test(both)) {
    return { id: "biopsy", title: "Biopsy / Histopathology", order: 20 };
  }

  // 2. Explicit blood panel category headers
  if (catNorm) {
    // A bedside specimen is a single report even though two of its analytes
    // also appear in a routine chemistry profile.
    if (isBedsideBloodPanel(catNorm)) {
      return { id: "haematology", title: "Haematology", order: 1 };
    }
    if (/\b(?:hematolog\w*|cbc|complete\s+blood\s+count|hemogram)\b/.test(catNorm)) {
      return { id: "haematology", title: "Haematology", order: 1 };
    }
    if (/\b(?:biochem\w*|serum\s+chem\w*|chemistry|metabolic\s+panel|liver|renal|electrolytes?)\b/.test(catNorm)) {
      return { id: "biochemistry", title: "Biochemistry", order: 2 };
    }
    if (/\b(?:coag\w*|clotting|hemostas\w*)\b/.test(catNorm)) {
      return { id: "coagulation", title: "Coagulation", order: 3 };
    }
    if (/\b(?:blood\s+gas|abg|vbg|acid\s+base)\b/.test(catNorm)) {
      return { id: "blood_gas", title: "Blood Gas", order: 4 };
    }
    if (/^(?:additional|add\s*on|supplementary|extra|inflammatory\s+markers?)(?:\s+tests?|\s+blood\s+tests?|\s+diagnostics?)?$/.test(catNorm)) {
      return { id: "additional", title: "Additional", order: 2.5 };
    }
  }

  // 3. Standard analyte family classification (Haematology -> Biochemistry -> Additional)
  if (HAEMATOLOGY_ANALYTE_RE.test(lblNorm)) {
    return { id: "haematology", title: "Haematology", order: 1 };
  }
  if (BIOCHEMISTRY_ANALYTE_RE.test(lblNorm)) {
    return { id: "biochemistry", title: "Biochemistry", order: 2 };
  }
  if (ADDITIONAL_ANALYTE_RE.test(lblNorm)) {
    return { id: "additional", title: "Additional", order: 2.5 };
  }
  if (COAGULATION_ANALYTE_RE.test(lblNorm)) {
    return { id: "coagulation", title: "Coagulation", order: 3 };
  }
  if (BLOOD_GAS_ANALYTE_RE.test(lblNorm)) {
    return { id: "blood_gas", title: "Blood Gas", order: 4 };
  }

  // 4. Explicit non-generic custom category if present (excluding standalone add-on analyte cards)
  if (
    catNorm &&
    !ADDITIONAL_ANALYTE_RE.test(catNorm) &&
    !/^(?:initial\s+investigations?|investigations?|diagnostics?|diagnostic\s+results?|laboratory|lab\s+results?|blood\s*work|blood\s+results?|results?|additional|other|general)$/.test(
      catNorm,
    )
  ) {
    const cleanTitle = (item.category ?? "").trim();
    return {
      id: `cat:${catNorm}`,
      title: cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1),
      order: 21,
    };
  }

  // 5. Any standalone extra test/analyte not part of a standard profile goes under "Additional"
  return {
    id: "additional",
    title: "Additional",
    order: 2.5,
  };
}

export function classifyFindingPanel(item: {
  label: string;
  source: "physical" | "diagnostic";
  category?: string;
  panelId?: string;
  panelTitle?: string;
}): { id: string; title: string; order: number } {
  const qualifier =
    extractRepeatQualifier(item.category ?? "") ??
    extractRepeatQualifier(item.panelTitle ?? "") ??
    (item.source === "diagnostic" ? extractRepeatQualifier(item.label) : null);

  const cleanCategoryRaw = qualifier && item.category ? stripRepeatQualifierText(item.category) : item.category;
  const cleanLabelRaw = qualifier ? stripRepeatQualifierText(item.label) || item.label : item.label;
  const cleanCategory =
    item.source === "diagnostic" && cleanCategoryRaw
      ? stripInitialQualifierForStudent(cleanCategoryRaw)
      : cleanCategoryRaw;
  const cleanLabel =
    item.source === "diagnostic"
      ? stripInitialQualifierForStudent(cleanLabelRaw)
      : cleanLabelRaw;
  const base = classifyBaseFindingPanel({
    label: cleanLabel,
    source: item.source,
    category: cleanCategory,
  });

  if (!qualifier) {
    return base;
  }

  const decoratedTitle = qualifier.isNumberedHash
    ? `${base.title} ${qualifier.label}`
    : `${base.title} (${qualifier.label})`;
  return {
    id: `${base.id}::${qualifier.slug}`,
    title: decoratedTitle,
    order: base.order,
  };
}

const HAEMATOLOGY_ROW_ORDER: RegExp[] = [
  /^(?:rbc|red\s+blood\s+cell)/,
  /^(?:pcv|hct|hematocrit|packed\s+cell)/,
  /^(?:hb|hgb|hemoglobin)/,
  /^mcv\b/,
  /^mch\b/,
  /^mchc\b/,
  /^rdw\b/,
  /^reticulocyte/,
  /^(?:wbc|white\s+blood\s+cell|white\s+cell|leukocyte|leucocyte)/,
  /^(?:segmented\s+)?neutrophil/,
  /^band\s+neutrophil/,
  /^lymphocyte/,
  /^monocyte/,
  /^eosinophil/,
  /^basophil/,
  /^(?:platelet|plt|thrombocyte)/,
  /^fibrinogen/,
];

const BIOCHEMISTRY_ROW_ORDER: RegExp[] = [
  /^(?:total\s+(?:plasma\s+|serum\s+)?protein|tp|tpp)\b/,
  /^albumin\b/,
  /^globulin\b/,
  /^a\s*g\s*ratio\b/,
  /^(?:blood\s+)?glucose\b/,
  /^(?:urea|bun)\b/,
  /^creatinine?\b/,
  /^sdma\b/,
  /^(?:ast|aspartate)/,
  /^(?:ggt|gamma\s+glutamyl)/,
  /^(?:gldh|glutamate\s+dehydrogenase)/,
  /^(?:alp|alkp|alkaline\s+phosphatase)/,
  /^(?:alt|alanine)/,
  /^(?:sdh|sorbitol)/,
  /^(?:ldh|lactate\s+dehydrogenase)/,
  /^(?:ck|cpk|creatine\s+kinase)/,
  /^(?:total\s+)?bilirubin\b/,
  /^direct\s+bilirubin\b/,
  /^indirect\s+bilirubin\b/,
  /^bile\s+acid/,
  /^(?:ionized\s+)?calcium\b/,
  /^(?:phosphorus|phosphate)\b/,
  /^magnesium\b/,
  /^(?:sodium|na)\b/,
  /^(?:potassium|k)\b/,
  /^(?:chloride|cl)\b/,
  /^cholesterol\b/,
  /^triglyceride/,
  /^(?:blood\s+)?lactate\b/,
  /^(?:saa|serum\s+amyloid)/,
  /^troponin/,
];

function rowOrderIndex(panelId: string, label: string): number {
  const norm = normToken(label);
  const basePanelId = panelId.split("::")[0];
  const patterns =
    basePanelId === "haematology"
      ? HAEMATOLOGY_ROW_ORDER
      : basePanelId === "biochemistry"
        ? BIOCHEMISTRY_ROW_ORDER
        : null;
  if (!patterns) return Number.MAX_SAFE_INTEGER;
  const idx = patterns.findIndex((re) => re.test(norm));
  return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
}

export const CANONICAL_AUSCULTATION_AT_REST = "Respiratory auscultation (at rest)";
export const CANONICAL_AUSCULTATION_REBREATHING = "Respiratory auscultation (with rebreathing bag)";

const FINDING_DESCRIPTOR_RE =
  /\b(?:normal|unremarkable|wnl|abnormal|audible|inaudible|crackle\w*|wheeze\w*|stridor|rattle|rub\w*|murmur\w*|arrhythmia\w*|bronchovesicular|vesicular|harsh|muffled|reduced|decreased|increased|elevated|low|high|mild\w*|moderate\w*|marked\w*|severe\w*|present|absent|none|negative|positive|pink|pale|moist|tacky|dry|cyanotic|icteric|hyperaemic|hyperemic|toxic|strong|weak|bounding|regular|irregular|resonant|dull\w*|painful|non[- ]painful|soft|firm|enlarged|symmetrical|asymmetrical|bilateral\w*|unilateral\w*|clear|serous|mucoid|mucopurulent|purulent|bloody|induc\w*|cough\w*|bar\b|qar\b|quiet|alert|bright|responsive|depressed|lethargic|eupneic|dyspneic|tachypneic|tachycardic|bradycardic|pyrexic|febrile|afebrile|sound\s+at|lame\w*|epg\b|larva\w*|eggs?\b)\b/i;

/**
 * Returns true when a label/value string is merely a bare heading (e.g.
 * "Auscultation at rest" or "Rebreathing examination") carrying no measured
 * number and no descriptive clinical finding word.
 */
export function isBareClinicalHeading(text: string): boolean {
  const clean = String(text || "").replace(/\*\*/g, "").replace(/:\s*$/, "").trim();
  if (!clean || clean.length > 64) return false;
  if (/\d/.test(clean)) return false;
  if (FINDING_DESCRIPTOR_RE.test(clean)) return false;
  if (/^(?:auscultat\w*(?:\s+at\s+rest)?|resting\s+(?:lung\s+|thoracic\s+|respiratory\s+)?auscultat\w*|respiratory\s+(?:auscultat\w*|exam(?:ination)?|system|tract|rate|effort)|thoracic\s+(?:auscultat\w*|percuss\w*|exam(?:ination)?)|lung\s+(?:auscultat\w*|sounds?|fields?)|chest\s+(?:auscultat\w*|exam(?:ination)?)|pulmonary\s+auscultat\w*|rebreath\w*(?:\s+(?:bag|exam(?:ination)?|test|procedure))?|tracheal\s+(?:auscultat\w*|palpat\w*|pinch|reflex|wash)|cardiac\s+(?:auscultat\w*|exam(?:ination)?)|cardiovascular(?:\s+exam(?:ination)?)?|physical\s+exam(?:ination)?|clinical\s+exam(?:ination)?|vital\s+signs?|sinus(?:es)?(?:\s+percuss\w*)?|lymph\s+nodes?|mucous\s+membranes?|capillary\s+refill(?:\s+time)?|heart\s+rate|temperature|rectal\s+(?:temperature|exam(?:ination)?)|gut\s+sounds?|borborygmi|abdomen|abdominal\s+(?:auscultat\w*|palpat\w*|exam(?:ination)?)|oral\s+(?:exam(?:ination)?|cavity)|dental\s+exam(?:ination)?|nasal\s+(?:discharge|airflow|exam(?:ination)?)|digital\s+pulses?|peripheral\s+pulses?|pulses?|hydration(?:\s+status)?|demeanou?r|mentation|body\s+condition(?:\s+score)?|body\s+weight|musculoskeletal(?:\s+exam(?:ination)?)?|neurological\s+exam(?:ination)?|ophthalmic\s+exam(?:ination)?|skin(?:\s+and\s+coat)?|ha?ematology|biochemistry|cbc|initial\s+investigations?|diagnostics?|laboratory|lab\s+results?)$/i.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Normalizes a finding's label/value to eliminate duplicated `label === value`
 * heading artifacts (e.g. `Auscultation at rest | Auscultation at rest` or
 * `Crackles audible with the rebreathing bag | Crackles audible...`) and
 * consolidates respiratory auscultation into exactly two clean labels:
 *   1. `Respiratory auscultation (at rest)`
 *   2. `Respiratory auscultation (with rebreathing bag)`
 *
 * Returns `null` when the row is a bare valueless heading that should be dropped.
 */
export function normalizeResultRowLabelAndValue(
  label: string,
  value: string,
  source: "physical" | "diagnostic",
): { label: string; value: string } | null {
  const rawLabel = String(label || "").trim();
  const rawValue = String(value || "").trim();
  if (!rawLabel || !rawValue) return null;

  const normLbl = normToken(rawLabel);
  const normVal = normToken(rawValue);
  const isDuplicateText = normLbl.length > 0 && normLbl === normVal;

  if (isDuplicateText) {
    if (isBareClinicalHeading(rawLabel)) {
      return null;
    }
    if (source === "physical") {
      if (/\brebreath/i.test(rawValue)) {
        return { label: CANONICAL_AUSCULTATION_REBREATHING, value: rawValue };
      }
      if (
        /\b(?:bronchovesicular|vesicular|lung\s+sounds?|breath\s+sounds?|audible\s+at\s+rest|crackles?|wheezes?|pleural\s+friction)\b/i.test(
          rawValue,
        ) &&
        !/\b(?:trachea|cardiac|heart|murmur|s1|s2)\b/i.test(rawValue)
      ) {
        return { label: CANONICAL_AUSCULTATION_AT_REST, value: rawValue };
      }
      if (/\b(?:dentition|oral\s+mucosa|teeth)\b/i.test(rawValue)) {
        return { label: "Oral examination", value: rawValue };
      }
    }
  }

  if (source === "physical") {
    // Drop non-duplicate rows whose value is literally still just a bare heading copy
    if (isBareClinicalHeading(rawValue) && normVal.includes(normLbl)) {
      return null;
    }

    const isTracheal = /\btrachea/i.test(rawLabel);
    const isCardiac = /\b(?:cardiac|heart)\b/i.test(rawLabel);
    const isPercussion = /\bpercuss/i.test(rawLabel);
    const isEffort = /\b(?:effort|rate|pattern)\b/i.test(rawLabel);

    if (!isTracheal && !isCardiac && !isPercussion && !isEffort) {
      if (/\brebreath/i.test(rawLabel) || /^bag\s+test$/i.test(normLbl)) {
        return { label: CANONICAL_AUSCULTATION_REBREATHING, value: rawValue };
      }
      if (
        /^(?:auscultat\w*\s+at\s+rest|resting\s+(?:lung\s+|thoracic\s+|respiratory\s+)?auscultat\w*|(?:respiratory|thoracic|lung|chest|pulmonary)\s+auscultat\w*(?:\s+at\s+rest)?|(?:lung|pulmonary|breath)\s+sounds?(?:\s+at\s+rest)?|respiratory\s+thoracic\s+auscultat\w*)$/i.test(
          normLbl,
        )
      ) {
        return { label: CANONICAL_AUSCULTATION_AT_REST, value: rawValue };
      }
    }
  }

  if (source === "diagnostic") {
    // Strip author-only "Initial"/"First"/"Baseline" spoiler wording from student-facing labels
    // and normalize ordinal/repeat labels (e.g. "Second nasopharyngeal swab" -> "Nasopharyngeal swab #2").
    const repeatQual = extractRepeatQualifier(rawLabel);
    const cleanedDiagLabel = repeatQual
      ? (() => {
          const baseLbl = stripRepeatQualifierText(rawLabel);
          if (!baseLbl) return stripInitialQualifierForStudent(rawLabel);
          return repeatQual.isNumberedHash
            ? `${baseLbl} ${repeatQual.label}`
            : `${baseLbl} (${repeatQual.label})`;
        })()
      : stripInitialQualifierForStudent(rawLabel);

    // Normalize verbose FWEC heading variations (e.g. "Faecal worm egg count (FWEC) or faecal egg count",
    // "Modified Wisconsin-McMaster faecal egg count", "FWEC") to one concise predefined parameter label.
    const fwecVariantAtom =
      "(?:modified\\s+)?(?:wisconsin[\\s/-]*)?(?:mcmaster\\s+)?(?:fa?ecal\\s+(?:worm\\s+|warm\\s+(?:up\\s+)?)?egg\\s+count|worm\\s+egg\\s+count|fa?ecal\\s+egg\\s+count|fa?ecal\\s+count|fwec|fec)(?:\\s*\\([^)]*\\))?";
    const fwecTitleOnlyRe = new RegExp(
      `^${fwecVariantAtom}(?:\\s*(?:[\\/|,–—-]\\s*(?:or\\s+)?|\\bor\\s+)${fwecVariantAtom})*$`,
      "i",
    );
    const isFwec = fwecTitleOnlyRe.test(cleanedDiagLabel);
    const prefix = rawValue.match(/^([^:\n]+):\s*([\s\S]+)$/);
    const repeatsLabel = prefix && (normToken(prefix[1]) === normLbl ||
      (isFwec && fwecTitleOnlyRe.test(prefix[1].trim())));
    return {
      label: isFwec ? "Faecal worm egg count" : cleanedDiagLabel,
      value: repeatsLabel ? prefix[2].trim() : rawValue,
    };
  }

  return { label: rawLabel, value: rawValue };
}

/**
 * Normalizes a finding's value/referenceRange/abnormalFlag and assigns it to its panel box.
 * Preserves Haematology before Biochemistry, places each distinct test in its own box,
 * strips duplicate `label === value` bare headings, and consolidates respiratory auscultation
 * into exactly two rows (`at rest` and `with rebreathing bag`).
 */
export function groupFindingsIntoPanels<T extends PanelFindingInput>(
  findings: ReadonlyArray<T>,
): GroupedResultPanel<T>[] {
  const map = new Map<string, GroupedResultPanel<T>>();

  findings.forEach((raw, originalIndex) => {
    if (isLabGenerationInstructionRow(raw.label, raw.value)) return;
    const normalizedRow = normalizeResultRowLabelAndValue(raw.label, raw.value, raw.source);
    if (!normalizedRow) return;

    const split = splitInlineReferenceRange(normalizedRow.value, raw.referenceRange);

    const refRange = raw.referenceRange?.trim() || split.referenceRange;
    const flag = raw.abnormalFlag ?? evaluateAbnormalFlag(split.value, refRange, raw.simulated);
    const panel =
      raw.panelId && raw.panelTitle
        ? {
            id: raw.panelId,
            title:
              raw.source === "diagnostic"
                ? stripInitialQualifierForStudent(raw.panelTitle)
                : raw.panelTitle,
            order: classifyFindingPanel({ ...raw, label: normalizedRow.label }).order,
          }
        : classifyFindingPanel({ ...raw, label: normalizedRow.label });

    const enriched = {
      ...raw,
      label: normalizedRow.label,
      value: split.value,
      referenceRange: refRange,
      abnormalFlag: flag,
      panelId: panel.id,
      panelTitle: panel.title,
      _origIdx: originalIndex,
    } as T & { _origIdx: number };

    let group = map.get(panel.id);
    if (!group) {
      group = {
        id: panel.id,
        title: panel.title,
        tabLabel: formatPanelTabLabel(panel.id, panel.title),
        order: panel.order,
        source: raw.source,
        items: [],
        abnormalCount: 0,
      };
      map.set(panel.id, group);
    }

    // Deduplicate consolidated respiratory auscultation categories so ONLY two
    // categories appear (`at rest` and `with rebreathing bag`), always preferring
    // non-simulated authored findings over simulated baselines.
    if (
      raw.source === "physical" &&
      (normalizedRow.label === CANONICAL_AUSCULTATION_AT_REST ||
        normalizedRow.label === CANONICAL_AUSCULTATION_REBREATHING)
    ) {
      const dupIdx = group.items.findIndex((it) => it.label === normalizedRow.label);
      if (dupIdx !== -1) {
        const existing = group.items[dupIdx];
        const existingIsSim = existing.simulated === true;
        const incomingIsSim = raw.simulated === true;
        const incomingBetter =
          (existingIsSim && !incomingIsSim) ||
          (existingIsSim === incomingIsSim &&
            normalizedRow.value.length > String(existing.value || "").length);
        if (incomingBetter) {
          group.items[dupIdx] = enriched;
        }
        return;
      }
    }

    group.items.push(enriched);
  });

  // Order panels in the sequence they were requested (earliest revealedAt first).
  // When multiple panels arrive in the same request batch (identical revealedAt,
  // e.g. "bloodwork" releasing Haematology + Biochemistry + Additional together),
  // tie-break cleanly by clinical order (Physical -> Haematology -> Biochemistry ->
  // Additional -> ...) and repeat qualifier (Day 1 before Day 2, #1 before #2).
  const groups = Array.from(map.values()).sort((a, b) => {
    const aTimes = a.items.map((i) => i.revealedAt).filter((t): t is number => typeof t === "number");
    const bTimes = b.items.map((i) => i.revealedAt).filter((t): t is number => typeof t === "number");
    const aTime = aTimes.length > 0 ? Math.min(...aTimes) : null;
    const bTime = bTimes.length > 0 ? Math.min(...bTimes) : null;
    if (aTime !== null && bTime !== null && aTime !== bTime) {
      return aTime - bTime;
    }
    if (a.order !== b.order) return a.order - b.order;
    const qa = extractRepeatQualifier(a.title);
    const qb = extractRepeatQualifier(b.title);
    if (qa || qb) {
      const sa = qa?.sortKey ?? 0;
      const sb = qb?.sortKey ?? 0;
      if (sa !== sb) return sa - sb;
    }
    const aOrig = Math.min(...a.items.map((i) => (i as { _origIdx?: number })._origIdx ?? 0));
    const bOrig = Math.min(...b.items.map((i) => (i as { _origIdx?: number })._origIdx ?? 0));
    return aOrig - bOrig;
  });

  for (const g of groups) {
    if (g.source === "physical") {
      // Keep "at rest" immediately before "with rebreathing bag" when both are present
      const restIdx = g.items.findIndex((it) => it.label === CANONICAL_AUSCULTATION_AT_REST);
      const rebIdx = g.items.findIndex((it) => it.label === CANONICAL_AUSCULTATION_REBREATHING);
      if (restIdx !== -1 && rebIdx !== -1 && restIdx > rebIdx) {
        const [restItem] = g.items.splice(restIdx, 1);
        g.items.splice(rebIdx, 0, restItem);
      }
    } else {
      g.items.sort((a, b) => {
        const ra = rowOrderIndex(g.id, a.label);
        const rb = rowOrderIndex(g.id, b.label);
        if (ra !== rb) return ra - rb;
        return ((a as { _origIdx?: number })._origIdx ?? 0) - ((b as { _origIdx?: number })._origIdx ?? 0);
      });
    }
    g.abnormalCount = g.items.filter(
      (it) => it.abnormalFlag === "high" || it.abnormalFlag === "low" || it.abnormalFlag === "abnormal",
    ).length;
    g.items = g.items.map((it) => {
      const copy = { ...it } as Record<string, unknown>;
      delete copy._origIdx;
      return copy as T;
    });
  }

  return groups;
}
