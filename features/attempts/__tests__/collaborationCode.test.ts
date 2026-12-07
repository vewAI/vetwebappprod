import { describe, expect, it } from "vitest";
import {
  COLLABORATION_CODE_LENGTH,
  generateCollaborationCode,
  isValidCollaborationCodeFormat,
  normalizeCollaborationCode,
} from "../utils/collaborationCode";

describe("collaborationCode", () => {
  it("normalizes case and strips noise", () => {
    expect(normalizeCollaborationCode("  ab-12cd  ")).toBe("AB12CD");
  });

  it("generates fixed-length speakable codes", () => {
    const code = generateCollaborationCode();
    expect(code).toHaveLength(COLLABORATION_CODE_LENGTH);
    expect(isValidCollaborationCodeFormat(code)).toBe(true);
    expect(/[01ILOU]/i.test(code)).toBe(false);
  });

  it("rejects wrong length or ambiguous glyphs in format check", () => {
    expect(isValidCollaborationCodeFormat("ABC")).toBe(false);
    expect(isValidCollaborationCodeFormat("ABCDEF")).toBe(true);
    expect(isValidCollaborationCodeFormat("ABCDE0")).toBe(false);
    expect(isValidCollaborationCodeFormat("ABCDE1")).toBe(false);
  });
});
