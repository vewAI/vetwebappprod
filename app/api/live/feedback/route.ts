import { NextResponse } from "next/server";
import { generateGeminiText } from "@/app/api/_lib/gemini";
import {
  getLiveFeedbackPrompt,
  type LiveFeedbackParticipants,
} from "@/features/role-info/db-role-info";
import { getCaseSelectedPersonaRoles } from "@/features/cases/utils/casePersonaFields";
import { formatCaseKnowledgeBaseForPrompt } from "@/features/cases/models/caseKnowledgeBase";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess } from "@/app/api/_lib/authorization";
import { consumeRateLimit } from "@/app/api/_lib/rateLimit";
import {
  cleanupLiveTranscriptForFeedback,
  formatResultPanelAuditTrail,
  type FeedbackRevealedFinding,
} from "@/features/live/services/transcriptCleanupService";

// Feedback/LLM calls can take >10s on OpenAI; raise the Vercel function limit.
export const maxDuration = 60;


const MAX_TRANSCRIPT_ENTRIES = 400;
const MAX_ENTRY_CHARS = 8_000;
const MAX_REVEALED_FINDINGS = 150;

type TranscriptEntry = {
  speaker: "user" | "persona";
  text: string;
  timestamp: number;
  roleKey?: string;
  sourceIndex?: number;
  rawText?: string;
};

// Accepts both the live Message shape (role/content/timestamp/personaRoleKey)
// and the legacy TranscriptEntry shape (speaker/text/timestamp/roleKey).
type RawEntry = {
  speaker?: unknown;
  role?: unknown;
  text?: unknown;
  content?: unknown;
  timestamp?: unknown;
  roleKey?: unknown;
  personaRoleKey?: unknown;
};

function normalizeEntry(raw: RawEntry, sourceIndex: number): TranscriptEntry | null {
  const speaker = raw.speaker === "user" || raw.role === "user" ? "user" : "persona";
  const text =
    typeof raw.text === "string" ? raw.text : typeof raw.content === "string" ? raw.content : "";
  if (!text.trim()) return null;
  const rawTs = raw.timestamp;
  const ts =
    typeof rawTs === "number"
      ? rawTs
      : typeof rawTs === "string" && rawTs.trim()
        ? Date.parse(rawTs)
        : NaN;
  const roleKey =
    typeof raw.roleKey === "string"
      ? raw.roleKey
      : typeof raw.personaRoleKey === "string"
        ? raw.personaRoleKey
        : undefined;
  return {
    speaker,
    text: text.slice(0, MAX_ENTRY_CHARS),
    timestamp: Number.isFinite(ts) ? ts : 0,
    roleKey,
    sourceIndex,
  };
}

function normalizeRevealedFindings(raw: unknown): FeedbackRevealedFinding[] {
  if (!Array.isArray(raw)) return [];
  const out: FeedbackRevealedFinding[] = [];
  for (const item of raw) {
    if (out.length >= MAX_REVEALED_FINDINGS) break;
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 120) : "";
    if (!label) continue;
    const source: "physical" | "diagnostic" = rec.source === "physical" ? "physical" : "diagnostic";
    const panelTitle =
      typeof rec.panelTitle === "string" && rec.panelTitle.trim()
        ? rec.panelTitle.trim().slice(0, 80)
        : undefined;
    const stageIndex =
      typeof rec.stageIndex === "number" && Number.isInteger(rec.stageIndex) && rec.stageIndex >= 0
        ? rec.stageIndex
        : undefined;
    out.push({ label, source, ...(panelTitle ? { panelTitle } : {}), ...(stageIndex !== undefined ? { stageIndex } : {}) });
  }
  return out;
}

function personaRoleLabel(roleKey?: string): string {
  if (!roleKey) return "Persona";
  const key = roleKey.trim().toLowerCase();
  if (key === "veterinarian" || key.startsWith("veterinarian-") || key === "professor" || key.startsWith("professor-")) {
    return "Veterinarian / Tutor";
  }
  if (key === "producer" || key.startsWith("producer-")) {
    return "Yard Manager / Producer";
  }
  if (key === "owner" || key.startsWith("owner-")) {
    return "Owner";
  }
  if (key === "veterinary-nurse" || key.startsWith("veterinary-nurse-")) {
    return "Veterinary Nurse";
  }
  if (key === "lab-technician" || key.startsWith("lab-technician-")) {
    return "Lab Technician";
  }
  if (key === "veterinary-assistant" || key.startsWith("veterinary-assistant-")) {
    return "Veterinary Assistant";
  }
  return "Persona";
}

function matchesRolePrefix(roleKey: string, prefix: string): boolean {
  const lower = roleKey.trim().toLowerCase();
  return lower === prefix || lower.startsWith(`${prefix}-`);
}

function detectLiveParticipants(
  entries: TranscriptEntry[],
  caseRow: Record<string, unknown> | null,
): LiveFeedbackParticipants {
  const personaRoleKeys = entries
    .filter((entry) => entry.speaker === "persona" && typeof entry.roleKey === "string")
    .map((entry) => entry.roleKey as string);

  const selectedRoles = getCaseSelectedPersonaRoles(caseRow?.settings) ?? [];

  const hasTutorInTranscript = personaRoleKeys.some(
    (rk) => matchesRolePrefix(rk, "veterinarian") || matchesRolePrefix(rk, "professor"),
  );
  const hasOwnerInTranscript = personaRoleKeys.some((rk) => matchesRolePrefix(rk, "owner"));
  const hasProducerInTranscript = personaRoleKeys.some((rk) => matchesRolePrefix(rk, "producer"));
  const hasNurseInTranscript = personaRoleKeys.some((rk) => matchesRolePrefix(rk, "veterinary-nurse"));
  const hasLabTechInTranscript = personaRoleKeys.some((rk) => matchesRolePrefix(rk, "lab-technician"));

  const hasSelectedOwner = selectedRoles.some((rk) => matchesRolePrefix(rk, "owner"));
  const hasSelectedProducer = selectedRoles.some((rk) => matchesRolePrefix(rk, "producer"));
  const hasSelectedTutor = selectedRoles.some(
    (rk) => matchesRolePrefix(rk, "veterinarian") || matchesRolePrefix(rk, "professor"),
  );
  const hasSelectedNurse = selectedRoles.some((rk) => matchesRolePrefix(rk, "veterinary-nurse"));
  const hasSelectedLabTech = selectedRoles.some((rk) => matchesRolePrefix(rk, "lab-technician"));

  const hasTutor = hasTutorInTranscript || hasSelectedTutor;
  const hasOwner =
    hasOwnerInTranscript ||
    (personaRoleKeys.length === 0 && (selectedRoles.length === 0 || hasSelectedOwner)) ||
    (!hasTutor && hasSelectedOwner);
  const hasProducer = hasProducerInTranscript || hasSelectedProducer;
  const hasNurse = hasNurseInTranscript || hasSelectedNurse;
  const hasLabTech = hasLabTechInTranscript || hasSelectedLabTech;

  return { hasOwner, hasProducer, hasTutor, hasNurse, hasLabTech };
}

function formatTranscript(entries: TranscriptEntry[]): string {
  return entries
    .map((entry, i) => {
      const speaker = entry.speaker === "user" ? "Student" : personaRoleLabel(entry.roleKey);
      const rawNote =
        entry.speaker === "user" && entry.rawText && entry.rawText !== entry.text
          ? ` [raw ASR: "${entry.rawText.replace(/"/g, "'").slice(0, 300)}"]`
          : "";
      return `Turn ${i + 1} | ${speaker}: ${entry.text}${rawNote}`;
    })
    .join("\n\n");
}

// F6.2: parse the case's learning_objectives field (one objective per line).
function extractLearningObjectives(caseRow: Record<string, unknown> | null): string[] {
  const raw = caseRow && typeof caseRow.learning_objectives === "string" ? caseRow.learning_objectives : "";
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-•*\d.)\s]+/, "").trim())
    .filter((line) => line.length > 3)
    .slice(0, 12);
}

export async function POST(request: Request) {
  try {
    const auth = await requireUser(request);
    if ("error" in auth) {
      return auth.error;
    }
    if (!(await consumeRateLimit(`live-feedback:${auth.user.id}`, 3, 60_000))) {
      return NextResponse.json({ error: "Too many feedback requests" }, { status: 429 });
    }
    const { supabase } = auth;
    const body = (await request.json()) as {
      caseId?: unknown;
      attemptId?: unknown;
      messages?: unknown;
      transcript?: unknown;
      revealedFindings?: unknown;
    };
    const caseId = typeof body.caseId === "string" && body.caseId.length <= 200 ? body.caseId : "";
    const attemptId =
      typeof body.attemptId === "string" && body.attemptId.length > 0 && body.attemptId.length <= 200
        ? body.attemptId
        : null;

    const rawEntries: unknown[] = Array.isArray(body.transcript)
      ? body.transcript
      : Array.isArray(body.messages)
        ? body.messages
        : [];

    if (!caseId || !attemptId || rawEntries.length === 0 || rawEntries.length > MAX_TRANSCRIPT_ENTRIES) {
      return NextResponse.json(
        { error: "Invalid feedback request: caseId, attemptId and 1-400 transcript entries are required" },
        { status: 400 }
      );
    }

    const entries: TranscriptEntry[] = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const raw = rawEntries[i];
      if (!raw || typeof raw !== "object") continue;
      const normalized = normalizeEntry(raw as RawEntry, i);
      if (normalized) entries.push(normalized);
    }
    const revealedFindings = normalizeRevealedFindings(body.revealedFindings);

    if (entries.length === 0) {
      return NextResponse.json({
        feedback:
          "<p>Session ended with no recorded interaction. Feedback requires at least one exchange.</p>",
      });
    }

    // Ownership: the attempt must belong to the caller (or be admin) and match
    // the case. This endpoint triggers a billable OpenAI call, so it must not
    // accept arbitrary case/transcript payloads.
    const access = await authorizeAttemptAccess(
      auth.adminSupabase ?? supabase,
      attemptId,
      auth.user.id,
      auth.role,
    );
    if (access.error) {
      return NextResponse.json({ error: "Failed to verify permissions" }, { status: 500 });
    }
    if (access.notFound) {
      return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
    }
    if (!access.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (access.attempt?.case_id && access.attempt.case_id !== caseId) {
      return NextResponse.json({ error: "Attempt does not belong to this case" }, { status: 403 });
    }

    // Fetch case row first so case-aware ASR cleanup can use the case's veterinary glossary
    let caseRow: Record<string, unknown> | null = null;
    try {
      const { data, error } = await supabase
        .from("cases")
        .select("*")
        .eq("id", caseId)
        .maybeSingle();
      if (!error && data) caseRow = data as Record<string, unknown>;
    } catch (e) {
      console.warn("Could not fetch case row for live feedback:", e);
    }

    // Non-destructive ASR cleanup pass (instant deterministic phonetic fixes +
    // fast hard-capped Flash glossary pass anchored to persona replies who heard raw audio).
    const { entries: cleanedEntries, repairs } = await cleanupLiveTranscriptForFeedback({
      entries,
      caseRow,
      revealedFindings,
    });

    const context = formatTranscript(cleanedEntries);

    const learningObjectives = extractLearningObjectives(caseRow);
    const objectivesSection = learningObjectives.length
      ? `\n\nLEARNING OBJECTIVES for this case (assess EACH one):\n${learningObjectives
          .map((o, i) => `${i + 1}. ${o}`)
          .join("\n")}\n\nAfter your general comments, add a section titled "Learning Objectives Coverage" with one line per objective:\n- <objective> — Covered | Partially covered | Not observed — <one-line evidence from the transcript>`
      : "";

    const findingsAuditText = formatResultPanelAuditTrail(revealedFindings);
    const findingsAuditSection = findingsAuditText ? `\n\n${findingsAuditText}` : "";

    const knowledgeBaseText = formatCaseKnowledgeBaseForPrompt(caseRow?.settings);
    const knowledgeBaseSection = knowledgeBaseText
      ? `\n\nCASE KNOWLEDGE BASE (authoritative disease background, clinical guidelines, and rubric reference — evaluate the student's clinical accuracy, diagnostic plan, and management against this material):\n${knowledgeBaseText}`
      : "";

    const participants = detectLiveParticipants(cleanedEntries, caseRow);
    const isTutorOnlySession = Boolean(participants.hasTutor && !participants.hasOwner);
    const feedbackPrompt =
      getLiveFeedbackPrompt(caseRow, context, participants) +
      findingsAuditSection +
      knowledgeBaseSection +
      objectivesSection;

    // Fallback when Gemini is not configured
    if (!process.env.GEMINI_API_KEY) {
      console.warn("GEMINI_API_KEY not set; returning fallback live feedback");
      const fallback = isTutorOnlySession
        ? `<p>Live session completed. Automated detailed feedback is unavailable because the AI service is not configured. Here are a few clinical reasoning review points:</p><ul><li>Did you frame the presenting problem clearly and outline prioritized differential diagnoses?</li><li>Did you request relevant history, physical exam, and diagnostic findings systematically with clear clinical rationale?</li><li>Did you integrate the clinical findings to refine your differentials and justify your plan?</li><li>Did you engage thoughtfully with the veterinary tutor's probing questions?</li></ul><p>Please enable the AI API key to generate richer, tailored feedback.</p>`
        : `<p>Live session completed. Automated detailed feedback is unavailable because the AI service is not configured. Here are a few communication review points:</p><ul><li>Did you greet the owner and establish the reason for the consultation?</li><li>Did you use open questions first, then focused questions?</li><li>Did you acknowledge the owner's concerns and emotions?</li><li>Did you explain your reasoning and check understanding?</li><li>Did you communicate clearly with the veterinary nurse or team?</li></ul><p>Please enable the AI API key to generate richer, tailored feedback.</p>`;
      return NextResponse.json({ feedback: fallback, feedbackGenerated: false });
    }

    // Generate feedback via Gemini
    let feedbackContent = "";
    let feedbackGenerated = false;
    try {
      const roleInterpretationLines = [
        '- "Student" is the learner being assessed.',
        ...(participants.hasOwner
          ? ['- "Owner" is the simulated client/patient owner.']
          : ['- There is NO simulated client/owner in this case — do NOT assess owner greeting, client empathy, or lay-language counseling.']),
        ...(participants.hasProducer
          ? ['- "Yard Manager / Producer" is the simulated yard manager or agricultural producer responsible for day-to-day management, stabling, biosecurity, and other animals on site.']
          : []),
        ...(participants.hasTutor
          ? ['- "Veterinarian / Tutor" is the simulated veterinary tutor/senior clinician guiding the student\'s clinical thinking and reasoning.']
          : []),
        ...(participants.hasNurse || participants.hasLabTech
          ? ['- "Veterinary Nurse" and "Lab Technician" are the simulated clinical team.']
          : []),
        isTutorOnlySession
          ? "- Attribute every observation to the correct speaker, and evaluate the student's clinical reasoning, diagnostic thinking, and structured discussion with the veterinary tutor."
          : "- Attribute every observation to the correct speaker, and evaluate the student's communication and clinical reasoning with each role they interacted with.",
      ];
      const promptToSend = `${feedbackPrompt}\n\nTRANSCRIPT ROLE INTERPRETATION (STRICT):\n${roleInterpretationLines.join("\n")}`;
      feedbackContent = await generateGeminiText({
        prompt: promptToSend,
        temperature: 0.7,
        maxOutputTokens: 2000,
        timeoutMs: 50_000,
      });
      feedbackGenerated = true;
    } catch (aiErr) {
      console.error("Gemini call failed for live feedback:", aiErr);
      const reason = aiErr instanceof Error ? aiErr.message.slice(0, 200) : "unknown error";
      feedbackContent = `Live session completed. Automated detailed feedback is currently unavailable due to an upstream error (${reason}). Consider reviewing your conversation flow, questioning technique, and empathy in future sessions.`;
      feedbackGenerated = false;
    }

    // Render markdown via `marked` and sanitize with DOMPurify so OpenAI
    // generated HTML/scripts cannot reach the client. The previous regex
    // chain had no sanitization — a prompt-injection in the LLM response
    // could land <script> tags in the DOM. Both libs load dynamically:
    // isomorphic-dompurify (jsdom) is a known source of module-init crashes
    // in bundled serverless functions.
    let wrappedFeedback: string;
    try {
      const [{ default: DOMPurify }, { marked }] = await Promise.all([
        import("isomorphic-dompurify"),
        import("marked"),
      ]);
      const renderedHtml = marked.parse(feedbackContent, {
        gfm: true,
        breaks: true,
      }) as string;
      wrappedFeedback = DOMPurify.sanitize(renderedHtml, {
        ALLOWED_TAGS: [
          "h1",
          "h2",
          "h3",
          "h4",
          "p",
          "br",
          "strong",
          "em",
          "ul",
          "ol",
          "li",
          "code",
          "pre",
          "blockquote",
        ],
        ALLOWED_ATTR: [],
      });
    } catch (renderErr) {
      console.error("Live feedback rendering failed, returning plain text:", renderErr);
      const plain = feedbackContent
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br>");
      wrappedFeedback = `<p>${plain}</p>`;
    }

    // Persist generated feedback server-side immediately so remaining attempts
    // drop to 0 for the host and all checked-in group members even if the tab closes.
    if (feedbackGenerated && attemptId) {
      try {
        const writeClient = auth.adminSupabase ?? supabase;
        await writeClient
          .from("attempts")
          .update({
            completed_at: new Date().toISOString(),
            completion_status: "completed",
            overall_feedback: wrappedFeedback,
          })
          .eq("id", attemptId);
      } catch (persistErr) {
        console.warn("Could not persist generated feedback server-side:", persistErr);
      }
    }

    return NextResponse.json({
      feedback: wrappedFeedback,
      feedbackGenerated,
      repairs: repairs.map((r) => ({
        turn: r.turn,
        ...(typeof r.sourceIndex === "number" ? { sourceIndex: r.sourceIndex } : {}),
        original: r.original,
        cleaned: r.cleaned,
      })),
    });
  } catch (error) {
    console.error("Error generating live feedback:", error);
    return NextResponse.json(
      {
        feedback: "<p>Unable to generate feedback at this time. Please try again later.</p>",
        error: "Failed to generate feedback",
      },
      { status: 500 }
    );
  }
}
