import { randomInt } from "crypto";

/** Speakable alphabet: no 0/O/1/I/L (and no U, matching Crockford style). */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

export const COLLABORATION_CODE_LENGTH = 6;

export function normalizeCollaborationCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^0-9A-Z]/g, "");
}

export function generateCollaborationCode(length = COLLABORATION_CODE_LENGTH): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[randomInt(ALPHABET.length)];
  }
  return out;
}

export function isValidCollaborationCodeFormat(code: string): boolean {
  const normalized = normalizeCollaborationCode(code);
  if (normalized.length !== COLLABORATION_CODE_LENGTH) return false;
  for (const ch of normalized) {
    if (!ALPHABET.includes(ch)) return false;
  }
  return true;
}
