/**
 * Case Knowledge Base storage & formatting helpers.
 *
 * Allows educators to attach external reference documents (PDF, DOCX, TXT, MD)
 * and/or paste clinical notes directly on a case. Stored inside the existing
 * `cases.settings.knowledge_base` JSON field (zero DB migration, works on both
 * Create Case and Edit Case) and injected directly into:
 *   - Live Veterinary Tutor system prompt (guidance & clinical discussion)
 *   - Live Session Feedback & Classic Overall Feedback prompts
 * Never injected into the Pet Owner or Veterinary Nurse prompts so those
 * personas stay strictly in role.
 */

export const CASE_KNOWLEDGE_BASE_SETTINGS_KEY = "knowledge_base";

export const MAX_KNOWLEDGE_BASE_DOCUMENTS = 10;
export const MAX_KNOWLEDGE_DOC_CHARS = 60_000;
export const MAX_KNOWLEDGE_TEXT_CHARS = 60_000;
export const DEFAULT_PROMPT_KNOWLEDGE_CHARS = 16_000;

export interface CaseKnowledgeDocument {
  id: string;
  fileName: string;
  content: string;
  uploadedAt?: string;
  charCount?: number;
}

export interface CaseKnowledgeBase {
  /** Free-form pasted or typed clinical knowledge, guidelines, or disease background. */
  text: string;
  /** Uploaded external reference documents extracted to plain text. */
  documents: CaseKnowledgeDocument[];
}

export function createEmptyCaseKnowledgeBase(): CaseKnowledgeBase {
  return { text: "", documents: [] };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function cleanText(raw: unknown, maxChars: number): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\0/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, maxChars);
}

/** Validates and normalizes an unknown knowledge-base payload. */
export function normalizeCaseKnowledgeBase(value: unknown): CaseKnowledgeBase {
  if (typeof value === "string") {
    return { text: cleanText(value, MAX_KNOWLEDGE_TEXT_CHARS), documents: [] };
  }
  const rec = asRecord(value);
  const text = cleanText(rec.text, MAX_KNOWLEDGE_TEXT_CHARS);
  const rawDocs = Array.isArray(rec.documents) ? rec.documents : [];
  const documents: CaseKnowledgeDocument[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < rawDocs.length && documents.length < MAX_KNOWLEDGE_BASE_DOCUMENTS; i++) {
    const entry = asRecord(rawDocs[i]);
    const fileName = cleanText(entry.fileName ?? entry.name, 200);
    const content = cleanText(entry.content ?? entry.text, MAX_KNOWLEDGE_DOC_CHARS);
    if (!fileName || !content) continue;

    const rawId = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim().slice(0, 80) : `doc_${i + 1}`;
    let id = rawId;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${rawId}_${suffix}`;
      suffix += 1;
    }
    seenIds.add(id);

    const uploadedAt =
      typeof entry.uploadedAt === "string" && entry.uploadedAt.trim()
        ? entry.uploadedAt.trim().slice(0, 40)
        : undefined;

    documents.push({
      id,
      fileName,
      content,
      ...(uploadedAt ? { uploadedAt } : {}),
      charCount: content.length,
    });
  }

  return { text, documents };
}

export function hasCaseKnowledgeBaseContent(kb: CaseKnowledgeBase | null | undefined): boolean {
  if (!kb) return false;
  return kb.text.trim().length > 0 || kb.documents.some((d) => d.content.trim().length > 0);
}

/** Reads `settings.knowledge_base`. Returns an empty structure when absent. */
export function readCaseKnowledgeBase(settings: unknown): CaseKnowledgeBase {
  const root = asRecord(settings);
  return normalizeCaseKnowledgeBase(root[CASE_KNOWLEDGE_BASE_SETTINGS_KEY]);
}

/** Returns `settings` with `knowledge_base` updated (or removed when empty). */
export function withCaseKnowledgeBase(
  settings: unknown,
  kb: CaseKnowledgeBase,
): Record<string, unknown> {
  const next = { ...asRecord(settings) };
  const normalized = normalizeCaseKnowledgeBase(kb);
  if (hasCaseKnowledgeBaseContent(normalized)) {
    next[CASE_KNOWLEDGE_BASE_SETTINGS_KEY] = normalized;
  } else {
    delete next[CASE_KNOWLEDGE_BASE_SETTINGS_KEY];
  }
  return next;
}

/**
 * Formats the case knowledge base (pasted text + uploaded documents) into a
 * single clean text block ready for Tutor and Feedback prompt injection.
 * Accepts either a `CaseKnowledgeBase` or a raw `cases.settings` object.
 */
export function formatCaseKnowledgeBaseForPrompt(
  input: CaseKnowledgeBase | unknown,
  maxChars = DEFAULT_PROMPT_KNOWLEDGE_CHARS,
): string {
  const rec = asRecord(input);
  const kb =
    Object.prototype.hasOwnProperty.call(rec, CASE_KNOWLEDGE_BASE_SETTINGS_KEY)
      ? readCaseKnowledgeBase(input)
      : normalizeCaseKnowledgeBase(input);

  if (!hasCaseKnowledgeBaseContent(kb)) return "";

  const sections: string[] = [];
  if (kb.text) {
    sections.push(`Educator Reference Notes:\n${kb.text}`);
  }
  for (const doc of kb.documents) {
    sections.push(`Reference Document (${doc.fileName}):\n${doc.content}`);
  }

  const combined = sections.join("\n\n").trim();
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, Math.max(0, maxChars - 36)).trimEnd()}\n[...truncated for prompt length...]`;
}
