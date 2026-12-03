import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  generateJoinCode,
  generateUniqueJoinCode,
  isValidJoinCode,
  joinAttemptPath,
  normalizeJoinCode,
} from "../utils/joinCode";
import { joinedAttemptHref } from "../services/attemptGroupService";

describe("join code generation", () => {
  it("uses six characters from an alphabet without 0/O/1/I/L", () => {
    expect(JOIN_CODE_LENGTH).toBe(6);
    for (const ambiguous of ["0", "O", "1", "I", "L"]) {
      expect(JOIN_CODE_ALPHABET).not.toContain(ambiguous);
    }
    for (let i = 0; i < 2000; i++) {
      const code = generateJoinCode();
      expect(code).toMatch(/^[A-Z2-9]{6}$/);
      expect(code).not.toMatch(/[01OIL]/);
      expect(isValidJoinCode(code)).toBe(true);
    }
  });

  it("rejects biased bytes instead of folding them into the alphabet", () => {
    // 248+ would wrap unevenly onto the first characters; they must be skipped.
    const bytes = vi
      .fn<(length: number) => Uint8Array>()
      .mockReturnValueOnce(new Uint8Array([255, 250, 248, 0, 1, 2]))
      .mockReturnValue(new Uint8Array([3, 4, 5, 6, 7, 8]));
    expect(generateJoinCode(bytes)).toBe("ABCDEF");
  });

  it("produces distinct codes", () => {
    const codes = new Set(Array.from({ length: 1000 }, () => generateJoinCode()));
    // 31^6 ≈ 887M combinations: a collision in 1000 draws is ~0.06% likely.
    expect(codes.size).toBeGreaterThanOrEqual(999);
  });

  it("retries until the code is not already taken", async () => {
    const taken = new Set<string>();
    const isTaken = vi.fn(async (code: string) => {
      const wasTaken = taken.size < 2;
      taken.add(code);
      return wasTaken;
    });
    const code = await generateUniqueJoinCode(isTaken);
    expect(isTaken).toHaveBeenCalledTimes(3);
    expect(isValidJoinCode(code)).toBe(true);
  });

  it("gives up after the configured number of collisions", async () => {
    await expect(generateUniqueJoinCode(async () => true, { maxAttempts: 3 })).rejects.toThrow(/unique join code/);
  });

  it("matches the alphabet enforced by the database migration", () => {
    const sql = readFileSync(path.join(process.cwd(), "db/add_group_attempt_sharing.sql"), "utf8");
    expect(sql).toContain(`'^[${JOIN_CODE_ALPHABET}]{6}$'`);
    expect(sql).toContain(`'${JOIN_CODE_ALPHABET}'`);
  });
});

describe("join code normalisation", () => {
  it("trims, uppercases and removes spaces or dashes", () => {
    expect(normalizeJoinCode("  k7p2qx ")).toBe("K7P2QX");
    expect(normalizeJoinCode("k7p-2qx")).toBe("K7P2QX");
    expect(normalizeJoinCode("K7P 2QX")).toBe("K7P2QX");
    expect(normalizeJoinCode(undefined)).toBe("");
    expect(normalizeJoinCode(123456)).toBe("");
  });

  it("validates length and alphabet", () => {
    expect(isValidJoinCode("K7P2QX")).toBe(true);
    expect(isValidJoinCode("K7P2Q")).toBe(false);
    expect(isValidJoinCode("K7P2QXA")).toBe(false);
    expect(isValidJoinCode("K7P2Q0")).toBe(false);
    expect(isValidJoinCode("K7P2QL")).toBe(false);
    expect(isValidJoinCode("k7p2qx")).toBe(false);
  });

  it("builds join and landing links", () => {
    expect(joinAttemptPath("K7P2QX")).toBe("/join-attempt?code=K7P2QX");
    expect(joinedAttemptHref({ attemptId: "a-1", caseId: "case 1", status: "in_progress" })).toBe(
      "/live/case%201?attempt=a-1",
    );
    expect(joinedAttemptHref({ attemptId: "a-1", caseId: "case-1", status: "completed" })).toBe("/attempts/a-1");
  });
});
