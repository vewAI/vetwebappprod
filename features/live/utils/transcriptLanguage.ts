// Detection + server-side repair of transcriptions that the Live model
// produced in a language other than English. The model hears the original
// audio regardless — this only fixes what the student reads.

const NON_LATIN_SCRIPT_RE =
  /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;

// Catch accidental Nordic / Latin-script ASR hallucinations (e.g. Swedish
// "rutinerna kring konton skiljer inte på stora och små transaktioner") without
// false-positiving on English veterinary terms or diacritics.
const SWEDISH_NORDIC_STOPWORDS_RE =
  /\b(?:och|inte|kring|skiljer|stora|små|på|för|från|eller|med|som|det|att|är|har|kan|ska|vilka|rutinerna|konton|transaktioner|betalningar|användaren|mellan|också|här|där|när)\b/gi;

export function isLikelyNonEnglish(text: string): boolean {
  if (!text || text.length < 2) return false;
  if (NON_LATIN_SCRIPT_RE.test(text)) return true;

  // Require >= 3 Nordic stopwords (or >= 2 plus Swedish/Nordic å/ä/ö/ø/æ letters)
  // so short English/clinical strings never trigger false translation calls.
  const nordicHits = text.match(SWEDISH_NORDIC_STOPWORDS_RE);
  if (nordicHits) {
    const unique = new Set(nordicHits.map((w) => w.toLowerCase()));
    const hasNordicLetter = /[åäöøæÅÄÖØÆ]/.test(text);
    if (unique.size >= 3 || (hasNordicLetter && unique.size >= 2)) {
      return true;
    }
  }
  return false;
}

// Shown when the repair call fails or itself returns non-Latin text: the
// student sees a neutral marker instead of confusing foreign script.
export const UNRECOGNIZED_VOICE_PLACEHOLDER = "[voice input not recognized]";

export async function translateTranscriptToEnglish(text: string): Promise<string | null> {
  try {
    const { getAccessToken } = await import("@/lib/auth-headers");
    const token = await getAccessToken().catch(() => null);
    const res = await fetch("/api/live/translate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.text === "string" && data.text.trim() ? data.text : null;
  } catch {
    return null;
  }
}
