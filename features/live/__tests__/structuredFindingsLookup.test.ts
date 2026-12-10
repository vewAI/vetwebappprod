import { describe, expect, it, vi, beforeEach } from "vitest";
import { parseDiagnosticFindingsText, withStructuredFindings } from "@/features/cases/models/structuredFindings";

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
                      settings: {
                        stage_type: "laboratory",
                        allow_physical_data: true,
                        allow_diagnostic_data: true,
                      },
                      stage_prompt: "",
                    },
                    error: null,
                  }
                : { data: null, error: null },
          }),
          limit: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }),
  };
}

const PASTED = `Haematology (CBC)
WBC 9.8 x10^9/L (5.5-12.5)
Neutrophils 6.1 x10^9/L (2.5-7.0)

Biochemistry
Creatinine 210 umol/L (60-180)
Urea 8.4 mmol/L (2.5-6.5)

Abdominal ultrasound
Moderate amount of free abdominal fluid; small intestinal wall mildly thickened.`;

function makeStructuredCase() {
  const blocks = parseDiagnosticFindingsText(PASTED);
  return {
    id: "case-structured",
    title: "Structured Equine Case",
    species: "equine",
    difficulty: "Medium",
    physical_exam_findings: "",
    diagnostic_findings: "",
    details: "",
    description: "",
    condition: "Colic",
    settings: withStructuredFindings(
      { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
      blocks,
    ),
  };
}

async function postFindings(body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/live/findings/route");
  return POST(
    new Request("http://localhost/api/live/findings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function itemText(items: Array<{ label: string; value: string }>): string {
  return items.map((item) => `${item.label}: ${item.value}`).join("\n");
}

describe("structured findings lookup in /api/live/findings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  it("returns only the requested test block and never the other tests", async () => {
    const db = makeMockDb(makeStructuredCase());
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const res = await postFindings({
      caseId: "case-structured",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I see the biochemistry results please?",
      latestUserText: "Can I see the biochemistry results please?",
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    const text = itemText(data.items);

    expect(text).toMatch(/Creatinine/i);
    expect(text).not.toMatch(/WBC|Neutrophils|fluid/i);
  });

  it("returns nothing for an unrequested test instead of dumping every block", async () => {
    const db = makeMockDb(makeStructuredCase());
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const res = await postFindings({
      caseId: "case-structured",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Hello, what are the findings so far?",
      latestUserText: "Hello, what are the findings so far?",
    });
    const data = await res.json();
    expect(itemText(data.items)).not.toMatch(/Creatinine|WBC|free abdominal fluid/i);
  });

  it("falls back to the legacy free-text parser when a case has no structured blocks", async () => {
    const db = makeMockDb({
      id: "case-legacy",
      title: "Legacy Case",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "",
      diagnostic_findings: "Haematology\nWBC 9.8 x10^9/L\n\nBiochemistry\nCreatinine 210 umol/L",
      details: "",
      description: "",
      condition: "Colic",
      settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const res = await postFindings({
      caseId: "case-legacy",
      stageType: "laboratory",
      personaRoleKey: "veterinary-nurse",
      userText: "Can I have the biochemistry?",
      latestUserText: "Can I have the biochemistry?",
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(itemText(data.items)).toMatch(/Creatinine/i);
  });
});
