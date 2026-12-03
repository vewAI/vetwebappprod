/**
 * Group attempt join codes: six characters from an alphabet without the
 * look-alikes 0/O and 1/I/L, so codes read aloud or copied from a projector
 * are hard to mistype. Must stay in sync with the CHECK constraint and the
 * trigger in db/add_group_attempt_sharing.sql.
 */
export const JOIN_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const JOIN_CODE_LENGTH = 6;

const JOIN_CODE_PATTERN = new RegExp(`^[${JOIN_CODE_ALPHABET}]{${JOIN_CODE_LENGTH}}$`);

// Largest multiple of the alphabet size that fits in a byte; bytes at or
// above it are rejected so every character is equally likely.
const UNBIASED_BYTE_LIMIT = Math.floor(256 / JOIN_CODE_ALPHABET.length) * JOIN_CODE_ALPHABET.length;

export type RandomBytes = (length: number) => Uint8Array;

const cryptoRandomBytes: RandomBytes = (length) => {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
};

export function generateJoinCode(randomBytes: RandomBytes = cryptoRandomBytes): string {
  let code = "";
  while (code.length < JOIN_CODE_LENGTH) {
    for (const byte of randomBytes(JOIN_CODE_LENGTH * 2)) {
      if (byte >= UNBIASED_BYTE_LIMIT) continue;
      code += JOIN_CODE_ALPHABET[byte % JOIN_CODE_ALPHABET.length];
      if (code.length === JOIN_CODE_LENGTH) break;
    }
  }
  return code;
}

/** Trim, uppercase and drop spaces or dashes students add when typing a code. */
export function normalizeJoinCode(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.trim().toUpperCase().replace(/[\s-]+/g, "");
}

export function isValidJoinCode(code: string): boolean {
  return JOIN_CODE_PATTERN.test(code);
}

/**
 * Generate a code that `isTaken` reports as free. The database UNIQUE
 * constraint stays authoritative; this only avoids predictable collisions.
 */
export async function generateUniqueJoinCode(
  isTaken: (code: string) => Promise<boolean>,
  options: { maxAttempts?: number; randomBytes?: RandomBytes } = {},
): Promise<string> {
  const maxAttempts = options.maxAttempts ?? 8;
  for (let i = 0; i < maxAttempts; i++) {
    const code = generateJoinCode(options.randomBytes);
    if (!(await isTaken(code))) return code;
  }
  throw new Error("Could not generate a unique join code");
}

export function joinAttemptPath(code: string): string {
  return `/join-attempt?code=${encodeURIComponent(code)}`;
}
