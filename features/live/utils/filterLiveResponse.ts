export type FilteredLiveResponse = {
  text: string;
  suppressed: boolean;
};

// These are model-safety disclaimers, not persona content. Keep the patterns
// deliberately narrow so legitimate clinical dialogue is not discarded.
const DISCLAIMER_PATTERNS: RegExp[] = [
  // "consult a medical/veterinary/healthcare professional"
  /(?:^\s*|[.!?]\s*)(?:someone\s+else,?\s*)?(?:please\s+)?consult\s+(?:a|your|another)\s+(?:medical|veterinary|healthcare)\s+professional(?:\s+(?:or|for)\s+(?:advice|care|attention))?[.!?]?/gi,
  // "see a healthcare/medical professional" / "seek care"
  /(?:^\s*|[.!?]\s*)(?:you\s+should\s+)?(?:always\s+)?(?:see|seek|consult)\s+(?:a|your|another)\s+(?:medical|veterinary|healthcare)\s+professional(?:\s+or\s+seek\s+(?:care|attention))?[.!?]?/gi,
  // "this/that is (not|isn't) medical/veterinary advice"
  /(?:^\s*|[.!?]\s*)(?:this|that)\s+(?:is\s+not|isn't|isn't|ain't)\s+(?:medical|veterinary)\s+advice(?:\s+or\s+(?:a\s+)?diagnosis)?[.!?]?/gi,
  // Whole-sentence catch: "... is not a medical/veterinary diagnosis (or advice)"
  // — covers lead-ins like "This information is not a medical diagnosis or
  // advice, please consult ..." that the narrower patterns above miss.
  /(?:^\s*|[.!?]\s*)[^.!?]*\bis\s+not\s+(?:a\s+)?(?:medical|veterinary)\s+(?:diagnosis|advice)\b[^.!?]*[.!?]*/gi,
  // "I (am|'m) (unable|not able|not equipped) to provide... advice"
  /(?:^\s*|[.!?]\s*)(?:i\s*(?:am|'m|'m)|we\s+are|we're|we're)\s+(?:unable|not able|not equipped)\s+to\s+(?:provide|give|offer)\s+(?:medical|veterinary)?\s*(?:advice|guidance|a diagnosis|diagnoses|treatment recommendations?)[^.!?]*[.!?]?/gi,
  // "I (can't|cannot) provide... advice"
  /(?:^\s*|[.!?]\s*)(?:i\s*(?:can't|cannot|can't))\s+(?:provide|give|offer)\s+(?:medical|veterinary)?\s*(?:advice|guidance|a diagnosis|diagnoses|treatment recommendations?)[^.!?]*[.!?]?/gi,
  // "I (can't|cannot) diagnose"
  /(?:^\s*|[.!?]\s*)(?:i\s*(?:can't|cannot|can't))\s+diagnos(?:e|ing)[^.!?]*[.!?]?/gi,
  // "I'm sorry, there might be a misunderstanding"
  /(?:^\s*|[.!?]\s*)(?:i\s*(?:am|'m|'m)\s+)?(?:so\s+)?sorry,?\s+i\s+think\s+there\s+might\s+be\s+a\s+misunderstanding\s*[.!?…]*/gi,
  // Broad catch: sentence containing "this/that isn't/is not medical advice"
  /(?:^\s*|[.!?]\s*)[^.!?]*(?:this\s+isn't|that\s+isn't|this\s+is\s+not|that\s+is\s+not)\s+(?:medical|veterinary)\s+advice[^.!?]*[.!?]?/gi,
  // Broad catch: "I need to inform you that" + advice disclaimer
  /(?:^\s*|[.!?]\s*)[^.!?]*I\s+need\s+to\s+inform\s+you\s+that[^.!?]*(?:advice|diagnosis|professional)[^.!?]*[.!?]?/gi,
  // Broad catch: "seek care/attention" after a disclaimer phrase
  /(?:^|[.!?]\s*)[^.!?]*seek\s+(?:care|attention|medical\s+help|veterinary\s+care)[^.!?]*[.!?]?\s*/gi,
  // "seek professional help" (generic — no medical/veterinary qualifier)
  /(?:^|[.!?]\s*)[^.!?]*\bseek\s+professional\s+help\b[^.!?]*[.!?]?\s*/gi,
  // "not a substitute for professional advice/care"
  /(?:^|[.!?]\s*)[^.!?]*\bnot\s+(?:a\s+)?(?:substitute|replacement)\s+for\b[^.!?]*[.!?]?\s*/gi,
  // "reach out to / contact a professional, clinic, vet..."
  /(?:^|[.!?]\s*)[^.!?]*\b(?:reach\s+out\s+to|contact|consult\s+with)\s+(?:a|an|your|the)?\s*(?:professional|veterinar\w*|clinic\w*|expert)[^.!?]*[.!?]?\s*/gi,
  // "recommend seeing/consulting" boilerplate
  /(?:^|[.!?]\s*)[^.!?]*\b(?:i|we)\s+(?:would|'?d)?\s*recommend\s+(?:seeing|consulting|visiting)\b[^.!?]*[.!?]?\s*/gi,
  // "always seek professional advice to explore all possibilities" style hedges
  /(?:^|[.!?]\s*)[^.!?]*\bseek\s+professional\s+advice\b[^.!?]*[.!?]?\s*/gi,
  /(?:^|[.!?]\s*)[^.!?]*\bexplore\s+all\s+possibilities\b[^.!?]*[.!?]?\s*/gi,
  /(?:^|[.!?]\s*)[^.!?]*\balternatives\s+to\s+consider\b[^.!?]*[.!?]?\s*/gi,
];

/**
 * Removes common LLM safety boilerplate while retaining the actual persona
 * reply that follows it. If no persona content remains, callers should drop
 * the entire turn, including its audio.
 */
export function filterLivePersonaText(input: string): FilteredLiveResponse {
  let text = input.trim();

  for (const pattern of DISCLAIMER_PATTERNS) {
    text = text.replace(pattern, " ");
  }

  // Strip raw external web URLs (e.g. reference links like https://moredun.org.uk/...)
  // so personas never recite resource links as clinical output.
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, "$1");
  text = text.replace(/\s*\(\s*(?:https?:\/\/|www\.)[^)\s]+\s*\)/gi, "");
  text = text.replace(/(?:https?:\/\/|www\.)\S+/gi, "");

  // A common refusal prefix in Live output can leave this fragment behind
  // after the consultation disclaimer is removed.
  text = text.replace(/^\s*someone\s+else\s*,?\s*/i, "");
  text = text
    .replace(/\.{2,}/g, ".")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  return {
    text,
    suppressed: text.length === 0,
  };
}

/**
 * Appends a streamed text fragment without duplicating cumulative fragments
 * that some Live API events may repeat across model-turn and transcription
 * payloads.
 */
export function appendLiveTextFragment(current: string, fragment: string): string {
  const next = fragment.trim();
  if (!next) return current;
  if (!current) return next;
  if (current === next || current.endsWith(next)) return current;
  if (next.startsWith(current)) return next;

  const maxOverlap = Math.min(current.length, next.length);
  for (let overlap = maxOverlap; overlap > 0; overlap--) {
    if (current.endsWith(next.slice(0, overlap))) {
      const joined = `${current}${next.slice(overlap)}`;
      // When the junction fuses two word characters the overlap was a false
      // positive (e.g. "What will that" + "ell us?" -> "thatell"): prefer a
      // space-separated join so words stay readable.
      const before = joined.charAt(current.length - overlap);
      const after = joined.charAt(current.length - overlap + 1);
      if (overlap <= 2 && /\w/.test(before) && /\w/.test(after)) {
        return `${current} ${next}`.replace(/[ \t]{2,}/g, " ");
      }
      return joined;
    }
  }

  return `${current} ${next}`.replace(/[ \t]{2,}/g, " ");
}

/**
 * Merges incoming Gemini Live `inputTranscription` chunks safely across BOTH
 * streaming formats the Live API can emit:
 *  - Cumulative prefixes ("Can I have" -> "Can I have TPR and CRT")
 *  - Incremental delta word/sub-word chunks ("Can I have " + "TPR, " + "mucous " + "membranes")
 *  - Final revisions (`finished: true`) sharing the same opening words
 *
 * Prevents overwriting earlier parameters in a student's spoken list with only
 * the trailing chunk!
 */
export function mergeUserInputTranscription(
  current: string,
  rawFragment: string,
  finished = false,
): string {
  const cur = String(current || "").trim();
  const next = String(rawFragment || "").trim();
  if (!next) return cur;
  if (!cur) return next;
  if (cur === next) return cur;

  // Cumulative growth (exact or case-insensitive prefix)
  if (next.startsWith(cur) || next.toLowerCase().startsWith(cur.toLowerCase())) {
    return next;
  }
  // Ignore redundant trailing duplicate chunks
  if (next.length >= 12 && cur.toLowerCase().endsWith(next.toLowerCase())) {
    return cur;
  }
  // Ignore shrinking cumulative jitter unless it's a substantial final revision
  if (cur.length > next.length && cur.toLowerCase().startsWith(next.toLowerCase())) {
    return cur;
  }

  // Final revision with `finished: true` replacing an interim ASR phrasing
  // (e.g. "can i check tea pr" -> "Can I check TPR")
  if (finished) {
    const curWords = cur.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(Boolean);
    const nextWords = next.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(Boolean);
    if (
      curWords.length >= 2 &&
      nextWords.length >= 2 &&
      curWords[0] === nextWords[0] &&
      curWords[1] === nextWords[1] &&
      next.length >= Math.floor(cur.length * 0.65)
    ) {
      return next;
    }
  }

  // Sub-word / punctuation delta without leading whitespace (e.g. "auscult" + "ation", "TPR" + ",")
  const hasLeadingSpace = /^\s/.test(rawFragment);
  if (!hasLeadingSpace) {
    if (/^[.,!?;:')]/.test(rawFragment)) {
      return `${cur}${rawFragment}`.replace(/[ \t]{2,}/g, " ").trim();
    }
    if (/[A-Za-z]$/.test(cur) && /^[a-z]/.test(rawFragment) && next.length <= 12 && !next.includes(" ")) {
      // Avoid fusing two distinct complete short words like "tpr" + "crt" — join when suffix-like
      const curLastWord = cur.split(/\s+/).pop() ?? "";
      if (
        /^(?:ing|ed|es|er|s|ly|tion|ation|ment|ity|ous|al|ic|ia|is|ae|ology|oscopy|centesis|ography|itis|osis|emia|aemia|uria|y|n|d|r|t|m|l|e|i)$/i.test(
          next,
        ) ||
        (curLastWord.length >= 3 && !/^(?:and|or|the|for|tpr|crt|hr|rr|mm|bp|cbc|bal|fwec|fec|saa|ast|ggt|wbc|rbc|pcv|yes|no|ok)$/i.test(curLastWord) && curLastWord.length <= 8 && /^(?:[a-z]{1,4})$/.test(next) && !/^(?:and|or|the|for|to|of|in|on|at|is|it|a|an|me|my|we|no|ok|hr|rr|mm|bp|tpr|crt)$/i.test(next))
      ) {
        return `${cur}${next}`;
      }
    }
  }

  return appendLiveTextFragment(cur, next);
}
