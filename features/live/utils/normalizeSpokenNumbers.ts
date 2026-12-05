/**
 * Converts spelled-out English cardinal numbers in Live voice transcripts and
 * findings into Arabic numerals (e.g. "thirteen" -> "13", "thirty-seven point
 * nine" -> "37.9", "one hundred and fifty" -> "150") while preserving natural
 * English prose such as "someone", "which one", "one of the", "first opinion",
 * "second", "third", "once", and "twice".
 */

const UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const TEENS: Record<string, number> = {
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const SCALES: Record<string, number> = {
  hundred: 100,
  thousand: 1_000,
  million: 1_000_000,
};

const ALL_NUMBER_WORDS = new Set([
  ...Object.keys(UNITS),
  ...Object.keys(TEENS),
  ...Object.keys(TENS),
  ...Object.keys(SCALES),
]);

const DECIMAL_WORD_MAP: Record<string, string> = {
  oh: "0",
  o: "0",
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
};

const CLINICAL_UNIT_FOLLOWING_ONE_RE =
  /^(?:seconds?|secs?|s\b|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|yr|yrs|percent|%|bpm|beats?|breaths?|grams?|g\b|milligrams?|mg\b|micrograms?|mcg\b|kilograms?|kg\b|litres?|liters?|l\b|millilitres?|milliliters?|ml\b|decilitres?|deciliters?|dl\b|millimoles?|mmol\b|micromoles?|umol\b|units?|iu\b|degrees?|centimetres?|centimeters?|cm\b|millimetres?|millimeters?|mm\b|mmhg\b|epg\b|times|larva|larvae|eggs?|piles?|quadrants?|contractions?|drops?|doses?|tablets?|mls?|year-old|month-old|week-old|day-old|hour-old)/i;

const COMPARISON_BEFORE_ONE_RE =
  /(?:less\s+than|more\s+than|greater\s+than|fewer\s+than|at\s+least|at\s+most|up\s+to|over|under|below|above|approximately|about|around|equals?|is|was|were|ratio\s+of|score\s+of|grade|stage|type|[:<>≤≥=])\s*$/i;

const RANGE_AFTER_ONE_RE = /^(?:\s+(?:to|or)\s+|\s*[–—-]\s*)(?:\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)/i;

const SUPERSCRIPT_MAP: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
};

/** Maps Unicode superscript/subscript digits to plain ASCII digits (e.g. 10⁹ -> 10^9 style digits). */
export function normalizeUnicodeDigits(input: string): string {
  return String(input || "").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉]/g, (ch) => SUPERSCRIPT_MAP[ch] ?? ch);
}

type WordToken = {
  raw: string;
  lower: string;
  start: number;
  end: number;
  isWord: boolean;
  separator: string;
};

/**
 * Parses a strictly valid English integer phrase starting at `tokens[startIdx]`
 * (where `tokens` holds only word tokens with recorded offsets in `source`).
 * Returns `null` if no valid cardinal number begins at `startIdx`.
 */
function parseIntegerPhrase(
  words: WordToken[],
  source: string,
  startIdx: number,
): { value: number; endIdx: number; wordCount: number; startsWithBareScale: boolean } | null {
  const first = words[startIdx];
  if (!first) return null;

  // Don't start directly on a bare scale ("hundred of people" / "thousands")
  if (first.lower in SCALES) {
    return null;
  }
  if (!ALL_NUMBER_WORDS.has(first.lower)) {
    return null;
  }

  let total = 0;
  let current = 0;
  let idx = startIdx;
  let count = 0;
  // Grammar state inside each < 1000 group:
  // "start" -> can take unit, teen, tens
  // "tens"  -> can take unit (1-9) or scale
  // "unit_or_teen" -> can ONLY take scale (never another unit/teen/tens)
  // "hundred" -> can take optional "and", then unit/teen/tens, or larger scale
  type State = "start" | "tens" | "unit_or_teen" | "hundred";
  let state: State = "start";
  let lastScale = Infinity;
  let lastCommittedIdx = startIdx - 1;
  let lastCommittedTotal = 0;
  let lastCommittedCurrent = 0;
  let lastCommittedCount = 0;

  while (idx < words.length) {
    const tok = words[idx];
    if (idx > startIdx) {
      const between = source.slice(words[idx - 1].end, tok.start);
      // Only spaces or a single hyphen may join parts of a single number phrase
      if (!/^(?:[ \t]+|-)$/.test(between)) {
        break;
      }
      // Hyphen only joins tens-unit (e.g. "thirty-seven") or number-hundred/thousand
      if (between === "-") {
        const prevLower = words[idx - 1].lower;
        const isTensUnit = prevLower in TENS && tok.lower in UNITS && UNITS[tok.lower] > 0;
        const isScaleHyphen = tok.lower in SCALES;
        if (!isTensUnit && !isScaleHyphen) {
          break;
        }
      }
    }

    const w = tok.lower;

    if (w === "and") {
      // Allow "and" strictly after hundred/thousand/million when followed by a number word < 100
      const next = words[idx + 1];
      if (
        (state === "hundred" || (state === "start" && total > 0)) &&
        next &&
        /^[ \t]+$/.test(source.slice(tok.end, next.start)) &&
        (next.lower in UNITS || next.lower in TEENS || next.lower in TENS)
      ) {
        idx += 1;
        continue;
      }
      break;
    }

    if (w in UNITS) {
      const n = UNITS[w];
      if (w === "zero") {
        // "zero" is only valid standalone, never "twenty zero" or "hundred zero"
        if (count > 0) break;
        current = 0;
        state = "unit_or_teen";
      } else if (state === "start" || state === "hundred") {
        current += n;
        state = "unit_or_teen";
      } else if (state === "tens") {
        current += n;
        state = "unit_or_teen";
      } else {
        break;
      }
      count += 1;
      lastCommittedIdx = idx;
      lastCommittedTotal = total;
      lastCommittedCurrent = current;
      lastCommittedCount = count;
      idx += 1;
      continue;
    }

    if (w in TEENS) {
      if (state === "start" || state === "hundred") {
        current += TEENS[w];
        state = "unit_or_teen";
        count += 1;
        lastCommittedIdx = idx;
        lastCommittedTotal = total;
        lastCommittedCurrent = current;
        lastCommittedCount = count;
        idx += 1;
        continue;
      }
      break;
    }

    if (w in TENS) {
      if (state === "start" || state === "hundred") {
        current += TENS[w];
        state = "tens";
        count += 1;
        lastCommittedIdx = idx;
        lastCommittedTotal = total;
        lastCommittedCurrent = current;
        lastCommittedCount = count;
        idx += 1;
        continue;
      }
      break;
    }

    if (w === "hundred") {
      if (current > 0 && current < 100 && state !== "hundred") {
        current *= 100;
        state = "hundred";
        count += 1;
        lastCommittedIdx = idx;
        lastCommittedTotal = total;
        lastCommittedCurrent = current;
        lastCommittedCount = count;
        idx += 1;
        continue;
      }
      break;
    }

    if (w === "thousand" || w === "million") {
      const scale = SCALES[w];
      if (current > 0 && scale < lastScale) {
        total += current * scale;
        current = 0;
        lastScale = scale;
        state = "start";
        count += 1;
        lastCommittedIdx = idx;
        lastCommittedTotal = total;
        lastCommittedCurrent = current;
        lastCommittedCount = count;
        idx += 1;
        continue;
      }
      break;
    }

    break;
  }

  if (lastCommittedIdx < startIdx) return null;
  return {
    value: lastCommittedTotal + lastCommittedCurrent,
    endIdx: lastCommittedIdx,
    wordCount: lastCommittedCount,
    startsWithBareScale: false,
  };
}

/**
 * Replaces spelled-out English numbers with crisp digit strings (e.g. "thirteen" -> "13",
 * "thirty-seven point eight" -> "37.8", "one hundred and fifty" -> "150").
 */
export function normalizeSpokenNumbersToDigits(input: string): string {
  if (!input || typeof input !== "string") return "";

  // First handle spoken scientific notation exponents used in haematology readouts
  let text = input
    .replace(
      /\btimes\s+(?:10|ten)\s+to\s+the\s+(?:power\s+of\s+)?(?:9|nine|ninth)\b/gi,
      "× 10^9",
    )
    .replace(
      /\btimes\s+(?:10|ten)\s+to\s+the\s+(?:power\s+of\s+)?(?:12|twelve|twelfth)\b/gi,
      "× 10^12",
    )
    .replace(
      /\btimes\s+(?:10|ten)\s+to\s+the\s+(?:power\s+of\s+)?(?:6|six|sixth)\b/gi,
      "× 10^6",
    )
    .replace(
      /\btimes\s+(?:10|ten)\s+to\s+the\s+(?:power\s+of\s+)?(?:3|three|third)\b/gi,
      "× 10^3",
    );

  // Extract ASCII word tokens with exact offsets
  const words: WordToken[] = [];
  const wordRe = /[A-Za-z]+/g;
  let m: RegExpExecArray | null;
  while ((m = wordRe.exec(text)) !== null) {
    words.push({
      raw: m[0],
      lower: m[0].toLowerCase(),
      start: m.index,
      end: m.index + m[0].length,
      isWord: true,
      separator: "",
    });
  }

  if (words.length === 0) return text;

  const replacements: Array<{ start: number; end: number; text: string }> = [];
  let i = 0;

  while (i < words.length) {
    const tok = words[i];

    // Skip if immediately glued to an apostrophe contraction or digit (e.g. "one's", "x10")
    const charBefore = tok.start > 0 ? text[tok.start - 1] : "";
    const charAfterFirst = tok.end < text.length ? text[tok.end] : "";
    if (charBefore === "'" || charBefore === "’" || /\d/.test(charBefore)) {
      i += 1;
      continue;
    }

    const parsed = parseIntegerPhrase(words, text, i);
    if (!parsed) {
      i += 1;
      continue;
    }

    let endIdx = parsed.endIdx;
    const endChar = words[endIdx].end < text.length ? text[words[endIdx].end] : "";
    if (endChar === "'" || endChar === "’" || /\d/.test(endChar)) {
      i = endIdx + 1;
      continue;
    }

    // Check for decimal tail: "... point <digits>" (e.g. "thirty-seven point nine", "zero point oh five", "seven point three eight")
    let decimalSuffix = "";
    const maybePoint = words[endIdx + 1];
    if (
      maybePoint &&
      maybePoint.lower === "point" &&
      /^[ \t]+$/.test(text.slice(words[endIdx].end, maybePoint.start))
    ) {
      const firstFrac = words[endIdx + 2];
      if (
        firstFrac &&
        /^[ \t]+$/.test(text.slice(maybePoint.end, firstFrac.start))
      ) {
        if (firstFrac.lower in DECIMAL_WORD_MAP) {
          let fracDigits = "";
          let fIdx = endIdx + 2;
          while (fIdx < words.length) {
            const ft = words[fIdx];
            if (fIdx > endIdx + 2 && !/^[ \t]+$/.test(text.slice(words[fIdx - 1].end, ft.start))) {
              break;
            }
            const d = DECIMAL_WORD_MAP[ft.lower];
            if (!d) break;
            // Don't swallow standalone "o" as zero unless preceded/followed by another digit
            if (ft.lower === "o") break;
            fracDigits += d;
            fIdx += 1;
          }
          if (fracDigits.length > 0) {
            decimalSuffix = `.${fracDigits}`;
            endIdx = fIdx - 1;
          }
        } else if (firstFrac.lower in TEENS || firstFrac.lower in TENS) {
          // Handle spoken two-digit decimals like "zero point fifteen" or "thirty-seven point twenty-five"
          const fracParsed = parseIntegerPhrase(words, text, endIdx + 2);
          if (fracParsed && fracParsed.value >= 10 && fracParsed.value < 100) {
            decimalSuffix = `.${fracParsed.value}`;
            endIdx = fracParsed.endIdx;
          }
        }
      }
    }

    const startOffset = words[i].start;
    const endOffset = words[endIdx].end;

    // Special prose guard for standalone "one" (keep "which one", "one of the", "no one", etc. as words!)
    if (parsed.wordCount === 1 && parsed.value === 1 && !decimalSuffix) {
      const beforeText = text.slice(Math.max(0, startOffset - 24), startOffset);
      const afterText = text.slice(endOffset, endOffset + 32);
      const isAgeCompound = /^-(?:year|month|week|day|hour)-old\b/i.test(afterText);
      const trimmedAfter = afterText.replace(/^[ \t]+/, "");
      const hasUnitAfter =
        /^[ \t]+/.test(afterText) && CLINICAL_UNIT_FOLLOWING_ONE_RE.test(trimmedAfter);
      const hasRangeAfter = RANGE_AFTER_ONE_RE.test(afterText);
      const hasComparisonBefore = COMPARISON_BEFORE_ONE_RE.test(beforeText);
      if (charAfterFirst === "'" || charAfterFirst === "’" || (!isAgeCompound && !hasUnitAfter && !hasRangeAfter && !hasComparisonBefore)) {
        i = endIdx + 1;
        continue;
      }
    }

    // Avoid turning "a hundred percent" cliché into "a 100%"? "100%" is still fine,
    // and avoid converting "to" / "for" etc. (already excluded from UNITS).
    replacements.push({
      start: startOffset,
      end: endOffset,
      text: `${parsed.value}${decimalSuffix}`,
    });

    i = endIdx + 1;
  }

  if (replacements.length > 0) {
    let out = "";
    let cursor = 0;
    for (const rep of replacements) {
      out += text.slice(cursor, rep.start) + rep.text;
      cursor = rep.end;
    }
    out += text.slice(cursor);
    text = out;
  }

  // Handle "<existing digits> point <word digits>" (e.g. "37 point 9" or "37 point nine")
  text = text.replace(/\b(\d+)\s+point\s+(\d+)\b/gi, "$1.$2");

  // Clean "13 percent" / "28 per cent" -> "13%" / "28%"
  text = text.replace(/\b(\d+(?:\.\d+)?)\s+per\s?cent\b/gi, "$1%");

  return text;
}
