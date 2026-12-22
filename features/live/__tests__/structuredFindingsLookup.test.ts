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

  async function requestPanel(query: string, rows = false, stageIndex = 3, studentRequest?: string) {
    const biochem = [
      { label: "Creatine Kinase (CK)", value: "Approximately 15% above the upper limit of the reference interval" },
      { label: "Aspartate Aminotransferase (AST)", value: "Within normal limits" },
      { label: "Creatinine", value: "Within normal limits" },
      { label: "Glucose", value: "11 mmol/L" },
    ];
    const db = makeMockDb({
      ...makeStructuredCase(),
      details: "Day 2 only\nBiochemistry\nCK: 15,222 U/L\nAST: 1,389 U/L\nAlbumin: 999 g/L",
      physical_exam_findings: "- Gastrointestinal: Gut sounds decreased but present. Rectal palpation unremarkable. Faeces passed; NGT has no reflux if performed. Abdominocentesis yields no fluid.",
      settings: withStructuredFindings({ selected_persona_roles: ["owner", "veterinary-nurse"] }, [
        { id: "cbc", title: "Haematology (Day 1)", content: "Generate all values within the reference interval." },
        { id: "chem", title: "Biochemistry (Day 1)", content: biochem.map(b => "- " + b.label + ": " + b.value).join("\n"), ...(rows ? { rows: biochem } : {}) },
        { id: "chem2", title: "Biochemistry (Day 2)", availableFromStage: 10, content: "- CK: 15,222 U/L\n- AST: 1,389 U/L" },
      ]),
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });
    const res = await postFindings({
      caseId: "case-structured", stageIndex, stageType: stageIndex === 1 ? "physical" : "laboratory",
      isToolCall: Boolean(studentRequest), studentRequest,
      personaRoleKey: "veterinary-nurse", userText: query, latestUserText: query,
    });
    expect(res.status).toBe(200);
    return (await res.json()).items as Array<{ label: string; value: string; panelId: string; referenceRange?: string }>;
  }

  it.each([false, true])("resolves authored blood results once per panel (rows %s)", async rows => {
    const items = await requestPanel("Haematology and biochemistry", rows);
    expect(new Set(items.map(i => i.panelId))).toEqual(new Set(["haematology::day_1", "biochemistry::day_1"]));
    const one = (name: RegExp) => {
      const matches = items.filter(i => name.test(i.label));
      expect(matches).toHaveLength(1);
      return matches[0];
    };
    const ck = one(/\bCK\b/);
    expect(parseFloat(ck.value)).toBeCloseTo(Number(ck.referenceRange?.match(/[–-](\d+)/)?.[1]) * 1.15);
    for (const name of [/\bAST\b/, /creatinine/i]) {
      const row = one(name);
      const [low, high] = row.referenceRange!.match(/\d+(?:\.\d+)?/g)!.map(Number);
      expect(parseFloat(row.value)).toBeGreaterThanOrEqual(low);
      expect(parseFloat(row.value)).toBeLessThanOrEqual(high);
    }
    expect(one(/^glucose$/i).value).toBe("11 mmol/L");
    expect(itemText(items)).not.toMatch(/generate|above the upper|within normal|999 g\/L/i);
  });

  it("keeps both thousands in the recheck measurements without duplicating the panel", async () => {
    const items = await requestPanel("Day 2 biochemistry", false, 10);
    expect(new Set(items.map(i => i.panelId))).toEqual(new Set(["biochemistry::day_2"]));
    expect(itemText(items).replace(/,/g, "")).toMatch(/CK: 15222 U\/L/i);
    expect(itemText(items).replace(/,/g, "")).toMatch(/AST: 1389 U\/L/i);
  });

  it("uses the spoken GI request when the tool selects abdominal palpation", async () => {
    const items = await requestPanel("abdominal palpation", false, 1, "GI auscultation");
    expect(itemText(items)).toBe("Gut sounds: decreased but present.");
  });

  it.each(["GI auscultation", "gut sounds", "auscultation of the GI tract"])("limits %s to gut sounds", async query => {
    const items = await requestPanel(query, false, 1);
    expect(items.map(i => i.label)).toEqual(["Gut sounds"]);
    expect(itemText(items)).toMatch(/decreased but present/);
    expect(itemText(items)).not.toMatch(/rectal|NGT|abdominocentesis|faeces/i);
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
