/**
 * Pure, client-safe helper that detects legacy auto-filled placeholder
 * instruction strings describing what an educator *should* write instead of
 * containing actual case clinical data.
 */
export function isPlaceholderCaseFieldValue(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return (
    /^List physical exam findings for an? /i.test(trimmed) ||
    /^Provide vital signs and pertinent positive\/negative findings/i.test(trimmed) ||
    /^Share diagnostic results only for investigations/i.test(trimmed) ||
    /^List the diagnostic data that is already available for this case/i.test(trimmed) ||
    /^Role: [^\n]+ \(describe personality, communication style, and concerns\)/i.test(trimmed)
  );
}
