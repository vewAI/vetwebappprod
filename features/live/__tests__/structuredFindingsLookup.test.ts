import { describe, expect, it, vi, beforeEach } from "vitest";
import { type StructuredFindingBlock } from "@/features/cases/models/structuredFindings";
import { prepareBlood, checkResults, reviewedResults } from "@/features/cases/services/resultPreparation";
import { DEFAULT_EQUINE_NURSE } from "@/features/personas/data/defaultNurseSpecializations";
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

  async function lookupExam(query: string, stageType = "physical", previous = "", toolRequest?: string, stageIndex = stageType === "laboratory" ? 3 : 1) {
    const db = makeMockDb({
      ...makeStructuredCase(),
      physical_exam_findings: [
        "- Abdomen & GI: Gut sounds decreased but present. Rectal palpation unremarkable. Faeces passed in trailer but none since arrival; NGT has no reflux if performed. Abdominocentesis yields no fluid.L",
        "- Digital pulses: Barely palpable in all four feet. Dorsal hoof walls: No heat. Hoof testers: Negative when tested.",
        "- Dorsal hoof walls: No heat.",
        "- Hoof testers: Negative when tested.",
        "- Muscle palpation: Gluteal muscles firm and painful.",
        "- Respiratory auscultation: Normal lung sounds.",
        "- Rectal temperature: 38.1 C",
      ].join("\n"),
      settings: withStructuredFindings({ selected_persona_roles: ["owner", "veterinary-nurse"] }, [
        { id: "poc_d1", title: "PCV, total protein and lactate (Day 1)", availableFromStage: 3,
          content: "- PCV: 48%\n- TPP: 83 g/L\n- Lactate: 7.2 mmol/L" },
        { id: "chem", title: "Biochemistry (Day 1)", content: "- Glucose: 11 mmol/L" },
        { id: "poc_d2", title: "PCV, total protein and lactate (Day 2)", availableFromStage: 10,
          content: "- PCV: 43%\n- TPP: 72 g/L\n- Lactate: 5.3 mmol/L" },
      ]),
    });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });
    const res = await postFindings({
      caseId: "case-structured", stageType, stageIndex,
      requestedReportIds: toolRequest && query === "Biochemistry" ? ["chem"] : [],
      personaRoleKey: "veterinary-nurse", userText: previous + query, latestUserText: query,
      isToolCall: Boolean(toolRequest), studentRequest: toolRequest,
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    return data as { items: Array<{ label: string; value: string; panelId: string }>; blockedByStage: string[]; notRecorded: string[] };
  }

  it("separates muscle palpation from earlier or tool-suggested respiratory auscultation", async () => {
    for (const response of [
      await lookupExam("muscle palpation", "physical", "respiratory auscultation, "),
      await lookupExam("respiratory auscultation", "physical", "", "palpate the muscles"),
    ]) {
      expect(response.items).toHaveLength(1);
      expect(response.items[0].value).toMatch(/firm and painful/);
    }
  });

  it("does not re-release grouped descriptions on follow-up turns", async () => {
    const first = await lookupExam("GI auscultation");
    const later = await lookupExam("Digital pulses", "physical", "GI auscultation. ");
    const other = await lookupExam("Abdominal palpation");
    expect(itemText(first.items)).toMatch(/decreased but present/);
    expect(itemText(later.items)).toMatch(/barely palpable/i);
    expect(itemText([...first.items, ...later.items, ...other.items])).not.toMatch(/rectal|NGT|abdominocentesis|faeces|hoof wall|hoof tester/i);
  });

  it.each(["Dorsal hoof walls", "Hoof testers"])("can still request %s separately", async query => {
    const { items } = await lookupExam(query);
    expect(items.map(i => i.label)).toEqual([query]);
  });

  it("defers procedures to diagnostics and keeps rectal temperature available", async () => {
    const query = "Rectal palpation, gastric intubation and abdominocentesis";
    const early = await lookupExam(query);
    const late = await lookupExam(query, "laboratory");
    const temp = await lookupExam("Rectal temperature");
    expect(early.items).toEqual([]);
    expect(early.blockedByStage).toHaveLength(3);
    expect(itemText(late.items)).toMatch(/unremarkable/i);
    expect(itemText(late.items)).toMatch(/no reflux/i);
    expect(itemText(late.items)).toMatch(/no fluid/i);
    expect(late.items).toHaveLength(3);
    expect(late.notRecorded).toEqual([]);
    expect(itemText(temp.items)).toContain("38.1");
    expect(temp.blockedByStage).toEqual([]);
  });

  it("does not confuse abdominal scintigraphy with an abdominal exam or tap", async () => {
    const early = await lookupExam("Abdominal scintigraphy");
    const late = await lookupExam("Abdominal scintigraphy", "laboratory");
    expect(early.items).toEqual([]);
    expect(early.blockedByStage).toContain("Scintigraphy");
    expect(late.items).toEqual([]);
    expect(late.notRecorded).toContain("Scintigraphy");
  });

  it("keeps named procedures independent on the nurse tool path", async () => {
    const early = await lookupExam("abdominal palpation", "physical", "", "Gastric intubation");
    expect(early.blockedByStage).toContain("Nasogastric intubation");
    expect(early.items).toEqual([]);
    const late = await lookupExam("nasogastric intubation", "laboratory");
    expect(late.items).toHaveLength(1);
    expect(itemText(late.items)).toMatch(/no reflux/i);
    expect(itemText(late.items)).not.toMatch(/faeces|rectal|gut sounds|no fluid/i);
  });

  it("uses the same protein and lactate on biochemistry without releasing PCV", async () => {
    const { items } = await lookupExam("Biochemistry", "laboratory");
    expect(itemText(items)).toContain("83 g/L");
    expect(itemText(items)).toContain("7.2 mmol/L");
    expect(itemText(items)).not.toMatch(/\bPCV\b/i);
    expect(new Set(items.map(i => i.panelId))).toEqual(new Set(["biochemistry::day_1"]));
  });

  it("uses the current specimen for a spoken bedside request even if the tool selected chemistry", async () => {
    const { items, notRecorded } = await lookupExam("Biochemistry", "laboratory", "", "PCV, TP and lactate", 10);
    expect(items).toHaveLength(3);
    expect(new Set(items.map(i => i.panelId))).toEqual(new Set(["haematology::day_2"]));
    expect(itemText(items)).toContain("5.3 mmol/L");
    expect(notRecorded).toEqual([]);
  });

  it("does not fill in normal values for the bedside panel before sampling or a future visit", async () => {
    const early = await lookupExam("PCV, TP and lactate");
    expect(early.items).toEqual([]);
    const later = await lookupExam("PCV, TP and lactate (Day 2)", "laboratory");
    expect(later.items).toEqual([]);
    expect(later.blockedByStage.join(" ")).toMatch(/Day 2/);
  });

  it("keeps the requested bedside trio under haematology", async () => {
    const { items } = await lookupExam("PCV, TP and lactate", "laboratory");
    expect(items).toHaveLength(3);
    expect(new Set(items.map(i => i.panelId))).toEqual(new Set(["haematology::day_1"]));
    expect(itemText(items)).toMatch(/48\s*%/);
    expect(itemText(items)).toContain("83 g/L");
    expect(itemText(items)).toContain("7.2 mmol/L");
  });

  async function bloodLookup(blocks: StructuredFindingBlock[], query: string, stageIndex = 6, toolId?: string) {
    const db = makeMockDb({ ...makeStructuredCase(), settings: withStructuredFindings({}, blocks) });
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });
    const res = await postFindings({
      caseId: "case-structured", stageIndex, stageType: "laboratory", personaRoleKey: "veterinary-nurse",
      userText: query, latestUserText: query, isToolCall: !!toolId, studentRequest: query,
      requestedReportIds: toolId ? [toolId] : [],
    });
    expect(res.status).toBe(200);
    return (await res.json()).items as Array<{ label: string; value: string; referenceRange?: string }>;
  }

  it("uses the current reviewed specimen even if the first visit was skipped", async () => {
    const blocks = [1, 2].map(day => ({
      id: "blood_" + day, title: "Haematology (Day " + day + ")", availableFromStage: day * 3,
      reviewed: true, content: "", rows: [{ label: "WBC", value: day + ".7 × 10⁹/L", referenceRange: "1–3 × 10⁹/L" }],
    }));
    for (const [query, stage, expected, toolId] of [
      ["white blood cell count", 6, 2], ["WBC", 6, 2], ["haematology", 3, 1],
      ["Day 1 haematology", 6, 1], ["WBC", 6, 2, "blood_1"],
    ] as const) {
      const items = await bloodLookup(blocks, query, stage, toolId);
      expect(items, query).toHaveLength(1);
      expect(items[0], query).toMatchObject(blocks[expected - 1].rows[0]);
    }
    expect(await bloodLookup(blocks, "Day 2 WBC", 3)).toEqual([]);
  });

  it.each(["Haematology", "Biochemistry"])("delivers the complete reviewed %s exactly as it was saved", async title => {
    const block = { id: "visit", title, content: title === "Haematology"
      ? "Leukogram: mild neutrophilia and lymphopenia" : "CK: 15% above the reference interval" };
    const draft = prepareBlood(block, { labReferenceRanges: DEFAULT_EQUINE_NURSE.lab_reference_ranges }, "visit", true);
    expect(draft.skipped).toEqual([]);
    expect(draft.errors).toEqual([]);
    const checked = checkResults(draft.rows);
    expect(checked.errors).toEqual([]);
    const saved = { ...block, ...reviewedResults(checked.rows) };
    const response = await bloodLookup([saved], title);
    expect(response.map(i => i.label).sort()).toEqual(checked.rows.map(i => i.label).sort());
    for (const row of checked.rows) {
      expect(response.find(i => i.label === row.label), row.label).toMatchObject({
        value: row.value, referenceRange: row.referenceRange,
      });
    }
  });

  it("honours a qualitative leukogram on an existing unreviewed CBC", async () => {
    const items = await bloodLookup([{ id: "cbc", title: "Haematology", content: "Leukogram: Mild neutrophilia and lymphopenia" }], "WBC");
    expect(parseFloat(items.find(i => i.label === "Neutrophils")?.value ?? "")).toBeGreaterThan(6.9);
    expect(parseFloat(items.find(i => i.label === "Lymphocytes")?.value ?? "")).toBeLessThan(1.5);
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
