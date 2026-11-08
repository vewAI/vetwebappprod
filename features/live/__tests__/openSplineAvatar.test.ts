import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/live/avatar/session/route";

// Mock auth module
vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: vi.fn(async () => ({
    user: { id: "test-user-123" },
    role: "student",
  })),
}));

describe("OpenSpline Avatar Session API Route", () => {
  it("returns fallback descriptor when OPENSPLINE_SERVER_URL is not set", async () => {
    delete process.env.OPENSPLINE_SERVER_URL;
    delete process.env.NEXT_PUBLIC_OPENSPLINE_SERVER_URL;
    delete process.env.OPENSPLINE_MOCK;

    const req = new Request("http://localhost/api/live/avatar/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        caseId: "case-1",
        personaRoleKey: "owner",
        portraitUrl: "https://example.com/portrait.jpg",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.enabled).toBe(false);
    expect(json.fallback).toBe(true);
    expect(json.message).toContain("OpenSpline server URL not configured");
  });

  it("returns mock session descriptor when mock flag is provided", async () => {
    const req = new Request("http://localhost/api/live/avatar/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        caseId: "case-1",
        personaRoleKey: "veterinary-nurse",
        portraitUrl: "https://example.com/nurse.jpg",
        mock: true,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.enabled).toBe(true);
    expect(json.session).toBeDefined();
    expect(json.session.id).toContain("mock-session-");
    expect(json.session.token).toBe("mock-token");
  });
});
