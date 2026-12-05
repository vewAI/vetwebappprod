import { NextResponse } from "next/server";
import { generateGeminiText } from "@/app/api/_lib/gemini";
import { requireUser } from "@/app/api/_lib/auth";
import { consumeRateLimit } from "@/app/api/_lib/rateLimit";
import { isLikelyNonEnglish } from "@/features/live/utils/transcriptLanguage";

// Feedback/LLM calls can take >10s on OpenAI; raise the Vercel function limit.
export const maxDuration = 60;

const NON_LATIN_RE =
  /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;

// Repairs voice-input transcriptions that the Live model produced in the
// wrong script or wrong language (including Latin-script hallucinations such
// as accidental Swedish/Nordic sentences). The Live voice model itself always
// HEARS the original English audio — this only cleans the written transcript.
export async function POST(request: Request) {
  try {
    const auth = await requireUser(request);
    if ("error" in auth) {
      return auth.error;
    }
    if (!(await consumeRateLimit(`live-translate:${auth.user.id}`, 60, 60_000))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const text = typeof body?.text === "string" ? body.text.slice(0, 2000) : "";
    if (!text.trim()) {
      return NextResponse.json({ error: "text is required" }, { status: 400 });
    }

    if (!process.env.GEMINI_API_KEY) {
      // Nothing to do — return empty if obviously foreign so caller shows neutral placeholder.
      return NextResponse.json({ text: isLikelyNonEnglish(text) ? "" : text });
    }

    const isNonLatin = NON_LATIN_RE.test(text);
    const prompt = isNonLatin
      ? `A speech recognizer produced the text below while transcribing a veterinary student speaking ENGLISH during a clinical consultation simulation. The recognizer mistakenly wrote the sounds using a foreign script (Hangul, Cyrillic, Arabic, CJK, etc.) — it did NOT translate the meaning; it just chose wrong symbols for the sounds it heard.\n\nYour job: determine the most likely intended English words from their SOUND (phonetic reconstruction), preferring veterinary clinical vocabulary (anatomy, tests, findings, treatments). If the text is pure noise/hallucination with NO plausible phonetic English match, output exactly UNRECOGNIZED.\n\nOutput ONLY the reconstructed English text (or UNRECOGNIZED) — no quotes, no explanations.\n\n${text}`
      : `A speech recognizer produced the Latin-script text below while transcribing a veterinary student speaking ENGLISH during a clinical consultation simulation, and it appears to be a wrong-language transcription or ASR silence hallucination (e.g. random Swedish/Nordic/other-language sentence about banking, accounts, or subtitles).\n\nRules:\n- If the words are actually normal English (possibly with Latin veterinary terms like Dictyocaulus or Baermann), return the English text cleanly.\n- If the input is a short phonetic mis-hearing of English veterinary words, reconstruct the intended English clinical phrase.\n- If the input is an UNRELATED coherent sentence in another language (e.g. Swedish text about accounts/transactions/subtitles) with NO plausible phonetic match to English veterinary speech, output exactly UNRECOGNIZED — do NOT translate unrelated hallucinated text into English and do NOT return the foreign sentence verbatim.\n\nOutput ONLY the reconstructed English text or UNRECOGNIZED — no quotes, no explanations.\n\n${text}`;

    const rawTranslated = await generateGeminiText({
      prompt,
      temperature: 0.1,
      maxOutputTokens: 400,
      timeoutMs: 12_000,
    });
    const cleaned = (rawTranslated || "").trim().replace(/^["']|["']$/g, "").trim();

    if (!cleaned || /^UNRECOGNIZED\.?$/i.test(cleaned) || isLikelyNonEnglish(cleaned)) {
      // Returning empty text instructs the client to display UNRECOGNIZED_VOICE_PLACEHOLDER
      return NextResponse.json({ text: "" });
    }

    return NextResponse.json({ text: cleaned });
  } catch (error) {
    console.error("Live translate failed:", error);
    return NextResponse.json({ error: "Translation failed" }, { status: 500 });
  }
}
