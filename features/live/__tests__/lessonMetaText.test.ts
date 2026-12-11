import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  isTeachingMetaText,
  sanitizeTeachingMetaRow,
  stripTeachingMetaFromValue,
} from "@/features/live/utils/lessonMetaText";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

function makeMockDb(caseRow: Record<string, unknown>) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => (table === "cases" ? { data: caseRow, error: null } : { data: null, error: null }),
          eq: () => ({
            maybeSingle: async () =>
              table === "case_stages"
                ? {
                    data: {
                      settings: { stage_type: "physical", allow_physical_data: true, allow_diagnostic_data: false },
                      stage_prompt: "",
                    },
                    error: null,
                  }
                : { data: null, error: null },
          }),
          limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    }),
  };
}

describe("teaching / authoring commentary filter", () => {
  it("flags the phrases the model invented", () => {
    expect(isTeachingMetaText("Constructed chemistry values for teaching")).toBe(true);
    expect(isTeachingMetaText('Admission chemistry "Constructed chemistry values for teaching"')).toBe(true);
    expect(isTeachingMetaText("Other unlisted results to be assumed normal.")).toBe(true);
    expect(isTeachingMetaText("Example values only")).toBe(true);

    expect(isTeachingMetaText("Na")).toBe(false);
    expect(isTeachingMetaText("Admission chemistry")).toBe(false);
    expect(isTeachingMetaText("Within normal limits")).toBe(false);
  });

  it("keeps the measured value and drops the commentary sentence", () => {
    expect(stripTeachingMetaFromValue("130 mmol/L. Constructed values for teaching.")).toBe("130 mmol/L.");
    expect(stripTeachingMetaFromValue("Other unlisted results to be assumed normal.")).toBe("");
    expect(stripTeachingMetaFromValue("7.5 mmol/L (3.6-8.9)")).toBe("7.5 mmol/L (3.6-8.9)");
  });

  it("drops a row whose label is pure commentary and cleans a quoted suffix", () => {
    expect(sanitizeTeachingMetaRow({ label: "Constructed chemistry values for teaching", value: "Na 130" })).toBeNull();

    const cleaned = sanitizeTeachingMetaRow({
      label: 'Admission chemistry "Constructed chemistry values for teaching"',
      value: "Na 130 mmol/L",
    });
    expect(cleaned).toEqual({ label: "Admission chemistry", value: "Na 130 mmol/L" });

    expect(
      sanitizeTeachingMetaRow({ label: "Heart rate", value: "56 bpm. Constructed values for teaching." }),
    ).toEqual({ label: "Heart rate", value: "56 bpm." });
  });

  it("never returns a meta row from /api/live/findings", async () => {
    mockConsumeRateLimit.mockResolvedValue(true);
    const db = makeMockDb({
      id: "case-meta",
      title: "Meta case",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings:
        "Heart rate: 56 bpm\nCardiovascular: Constructed values for teaching\nTemperature: 38.4 C",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Colic",
      settings: { selected_persona_roles: ["veterinary-nurse"] },
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-meta",
          stageType: "physical",
          personaRoleKey: "veterinary-nurse",
          userText: "physical parameters",
          latestUserText: "physical parameters",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    const text = JSON.stringify(data.items);
    expect(text).not.toMatch(/Constructed|for teaching|assumed normal/i);
    expect(text).toMatch(/Heart rate/);
  });
});
