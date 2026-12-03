import { beforeEach, describe, expect, it } from "vitest";
import { consumePendingRedirect, isResumablePath, rememberPendingRedirect } from "../pendingRedirect";

describe("pending redirect after login", () => {
  beforeEach(() => window.localStorage.clear());

  it("keeps a join link with its code through login, once", () => {
    rememberPendingRedirect("/join-attempt?code=K7P2QX");
    expect(consumePendingRedirect()).toBe("/join-attempt?code=K7P2QX");
    expect(consumePendingRedirect()).toBeNull();
  });

  it("only resumes internal join links", () => {
    expect(isResumablePath("/join-attempt?code=K7P2QX")).toBe(true);
    expect(isResumablePath("//evil.example/join-attempt")).toBe(false);
    expect(isResumablePath("https://evil.example/join-attempt")).toBe(false);
    expect(isResumablePath("/admin")).toBe(false);
    rememberPendingRedirect("/admin");
    expect(consumePendingRedirect()).toBeNull();
  });

  it("expires stale links", () => {
    rememberPendingRedirect("/join-attempt?code=K7P2QX", 0);
    expect(consumePendingRedirect(31 * 60 * 1000)).toBeNull();
  });
});
