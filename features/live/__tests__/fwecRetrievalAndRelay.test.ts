import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  isResourceOrUrlEntry,
  stripUrlsAndCitations,
} from "@/features/live/utils/resultPanelGrouping";
import {
  doesEntryBelongToPanel,
  extractDiagPairs,
  extractFindingsFromDetails,
  isGarbageEntry,
  shouldRunSemanticFindingsFallback,
} from "@/app/api/live/findings/route";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

function makeMockDb(caseRow: Record<string, unknown>, stagePrompt = "", allowDiag = true) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === "cases" ? { data: caseRow, error: null } : { data: null, error: null },
          eq: () => ({
            maybeSingle: async () =>
              table === "case_stages"
                ? {
                    data: {
                      settings: {
                        stage_type: allowDiag ? "laboratory" : "physical",
                        allow_physical_data: true,
                        allow_diagnostic_data: allowDiag,
                      },
                      stage_prompt: stagePrompt,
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

describe("FWEC & specialised diagnostic extraction, URL stripping, and 'check again' relay sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  it("preserves genuine FWEC entries that carry inline Moredun / https URLs while still rejecting pure link rows", () => {
    // Pure resource links MUST still be rejected
    expect(isGarbageEntry("Moredun", "https://moredun.org.uk/resources/fwec")).toBe(true);
    expect(isGarbageEntry("FWEC", "See Moredun https://moredun.org.uk/worm-egg-counts")).toBe(true);
    expect(isGarbageEntry("Further reading", "moredun.org.uk/equine-parasites")).toBe(true);
    expect(isResourceOrUrlEntry("Further reading", "Equine worming booklet")).toBe(true);

    // Genuine measurements with inline Moredun / URL citations MUST be kept cleanly
    expect(
      isGarbageEntry("FWEC", "350 epg strongyle eggs (see Moredun: https://moredun.org.uk/fwec)"),
    ).toBe(false);
    expect(
      isGarbageEntry("Faecal worm egg count", "Negative — no strongyle eggs seen (Moredun Foundation: https://moredun.org.uk/fwec)"),
    ).toBe(false);
    expect(
      stripUrlsAndCitations("Negative — no strongyle eggs seen (Moredun Foundation: https://moredun.org.uk/fwec)"),
    ).toBe("Negative — no strongyle eggs seen");
    expect(
      stripUrlsAndCitations("0 epg — see Moredun moredun.org.uk/worm-egg-counts"),
    ).toBe("0 epg");
  });

  it("parses no-colon FWEC lines, adjacent heading+value lines, and 'Result:' rows under FWEC/Baermann headings", () => {
    const noColon = extractDiagPairs("FWEC 450 epg strongyle eggs (< 200 epg)\nBaermann test — L1 Dictyocaulus larvae seen");
    expect(noColon).toHaveLength(2);
    expect(noColon[0]).toMatchObject({ label: "FWEC", value: "450 epg strongyle eggs (< 200 epg)" });
    expect(noColon[1]).toMatchObject({ label: "Baermann test", value: "L1 Dictyocaulus larvae seen" });

    const adjacent = extractDiagPairs("Faecal worm egg count\nNo strongyle eggs observed (< 50 epg)");
    expect(adjacent).toHaveLength(1);
    expect(adjacent[0]).toMatchObject({
      label: "Faecal worm egg count",
      value: "No strongyle eggs observed (< 50 epg)",
    });

    const subResult = extractDiagPairs("Faecal worm egg count:\nResult: 0 epg\nBaermann test:\nFindings: Positive for L1 larvae");
    expect(subResult).toHaveLength(2);
    expect(doesEntryBelongToPanel(subResult[0].label, "fwec", subResult[0].category)).toBe(true);
    expect(doesEntryBelongToPanel(subResult[1].label, "baermann", subResult[1].category)).toBe(true);

    // British/US heading variant without the word "worm" + bare domain citation
    const flex = extractFindingsFromDetails(
      "Stage 3: Faecal egg count — 6 min\nResult: 120 epg — see moredun.org.uk/fwec",
    );
    expect(flex.diagnostic).toContain("120 epg");
    expect(flex.diagnostic).not.toContain("moredun");
  });

  it("folds ae->e in shouldRunSemanticFindingsFallback so 'Faecal' matches US 'fecal' and 'epg'", () => {
    expect(
      shouldRunSemanticFindingsFallback({
        queryText: "fwec",
        detItemCount: 0,
        requestedPhysCount: 0,
        requestedDiagCount: 1,
        isBloodwork: false,
        unmatchedLabels: ["Faecal worm egg count (FWEC)"],
        detailsText: "Fecal analysis revealed 250 epg strongyle ova.",
      }),
    ).toBe(true);
  });

  it("POST /api/live/findings returns FWEC with inline URL stripped (never 'not available') and clears notRecorded", async () => {
    const caseRow = {
      id: "case-fwec-url",
      title: "Coughing Horse",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "Heart rate: 40 bpm",
      diagnostic_findings:
        "Faecal worm egg count:\nResult: Negative — < 50 epg (see Moredun: https://www.moredun.org.uk/research/fwec)",
      details: "",
      description: "",
      condition: "Cough",
      settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
    };
    const db = makeMockDb(caseRow);
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-fwec-url",
          stageId: "st-3",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "Can I have the FWEC please?",
          latestUserText: "Can I have the FWEC please?",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    const fwecItems = (data.items as Array<{ label: string; value: string; panelId?: string }>).filter(
      (i) => i.panelId === "fwec",
    );
    expect(fwecItems).toHaveLength(1);
    expect(fwecItems[0].value).toBe("Negative — < 50 epg");
    expect(fwecItems[0].value).not.toContain("moredun");
    expect(data.notRecorded).toEqual([]);
  });

  it("POST /api/live/findings extracts FWEC authored inside nurse persona_instructions and syncs panel when student says 'check again' after Nurse relays verbally", async () => {
    const caseRow = {
      id: "case-fwec-relay",
      title: "Coughing Horse",
      species: "equine",
      difficulty: "Medium",
      physical_exam_findings: "Heart rate: 38 bpm",
      diagnostic_findings: "",
      details: "",
      description: "",
      condition: "Cough",
      settings: {
        selected_persona_roles: ["veterinarian", "veterinary-nurse"],
        persona_instructions: {
          "veterinary-nurse": "Tone: never ask questions.\nFWEC: 450 epg (< 200 epg)",
        },
      },
    };
    const db = makeMockDb(caseRow);
    mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

    const { POST } = await import("@/app/api/live/findings/route");
    // Simulate ASR mangling "FWEC" to "f-wake", then student saying "check again",
    // and Sarah reading back the authored FWEC verbally:
    const res = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-fwec-relay",
          stageId: "st-3",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "can I get f-wake, please check again",
          latestUserText: "please check again",
          assistantText: "Sorry Doctor, the faecal worm egg count is 450 epg.",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    const items = data.items as Array<{ label: string; value: string; panelId?: string; abnormalFlag?: string }>;
    expect(items).toHaveLength(1);
    expect(items[0].panelId).toBe("fwec");
    expect(items[0].value).toBe("450 epg");
    expect(items[0].abnormalFlag).toBe("high");

    // A Nurse greeting ("ready to assist... please request") MUST NOT populate anything unrequested
    const greetRes = await POST(
      new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-fwec-relay",
          stageId: "st-3",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
          userText: "hello",
          latestUserText: "hello",
          assistantText: "I'm ready to assist — please request faecal worm egg count or bloodwork.",
        }),
      }),
    );
    const greetData = await greetRes.json();
    expect(greetData.items).toHaveLength(0);
  });
});
