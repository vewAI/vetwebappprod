/**
 * Guards the Result Panel against authoring / teaching commentary being shown
 * as if it were patient data.
 *
 * The semantic matcher may copy a phrase like
 * `"Constructed chemistry values for teaching"` or
 * `Other unlisted results to be assumed normal.` into a row label or value.
 * Those sentences belong to the case design, not to the patient record.
 */

const META_SENTENCE_RE =
  /\b(?:constructed(?:\s+(?:values?|chemistry|data|results?))?|for\s+teaching(?:\s+purposes?)?|teaching\s+(?:values?|purposes?|example)|example\s+values?|illustrative(?:\s+values?)?|placeholder(?:\s+values?)?|synthetic(?:\s+(?:values?|data|results?))?|fabricat\w*|assumed\s+normal|to\s+be\s+assumed|assume\s+(?:the\s+)?(?:rest|remaining|other|all\s+other)\b|not\s+(?:listed|recorded)\s+(?:here|in\s+this\s+case)|generated\s+for\s+(?:teaching|this\s+case)|for\s+the\s+purposes?\s+of\s+this\s+(?:case|exercise|simulation)|values?\s+were\s+(?:invented|made\s+up)|make\s+it\s+up\s+within\s+normal\s+limits|any\s+other\s+(?:marker|parameter|value|analyte)s?\s+that\s+(?:is|are)\s+missing|as\s+long\s+as\s+they\s+add\s+up)\b/i;

/** True when a short label or heading is authoring commentary, not a finding. */
export function isTeachingMetaText(text: string): boolean {
  const clean = String(text || "").trim();
  if (!clean) return false;
  return META_SENTENCE_RE.test(clean);
}

/**
 * Removes teaching / authoring sentences from a value while keeping any real
 * measured content that shares the same string.
 * Returns "" when nothing clinical is left.
 */
export function stripTeachingMetaFromValue(value: string): string {
  const text = String(value || "").trim();
  if (!text) return "";
  if (!META_SENTENCE_RE.test(text)) return text;

  const sentences = text
    .split(/(?<=[.;:])\s+(?=[A-Z0-9"“])/)
    .map((part) => part.trim())
    .filter(Boolean);
  const kept = sentences.filter((part) => !META_SENTENCE_RE.test(part));
  if (kept.length === 0) return "";
  return kept.join(" ").replace(/\s{2,}/g, " ").trim();
}

/**
 * Sanitizes a simple label/value pair. Returns `null` when the row is pure
 * authoring commentary and must not reach the Result Panel.
 */
export function sanitizeTeachingMetaRow<T extends { label: string; value: string }>(
  row: T,
): T | null {
  // Strip a quoted commentary suffix first (e.g. `Admission chemistry
  // "Constructed chemistry values for teaching"`), then reject what is left if
  // it is still pure commentary.
  const label = String(row.label || "")
    .replace(/["“”]\s*(?:constructed|for\s+teaching)[^"“”]*["“”]/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!label || isTeachingMetaText(label)) return null;
  const value = stripTeachingMetaFromValue(row.value);
  if (!value) return null;
  return { ...row, label, value };
}
