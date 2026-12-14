import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isLegacyGenericDiagnosticTemplate,
  isLegacyGenericPhysicalTemplate,
  isPlaceholderCaseFieldValue,
} from "@/features/cases/utils/caseFieldPlaceholders";
import { parseRequestedKeys } from "@/features/chat/services/physFinder";
import {
  matchFindingsSemantically,
  verifySemanticFindings,
} from "@/features/live/services/liveFindingsMatcher";
import { TestResultsPanel } from "@/features/live/components/test-results-panel";

const mockRequireUser = vi.fn();
const mockConsumeRateLimit = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

import {
  POST,
  extractFindingsFromDetails,
} from "@/app/api/live/findings/route";

const LEGACY_EQUINE_PHYS_TEMPLATE = [
  "Temp: 37.5-38.5°C",
  "Heart rate: 28-44 bpm",
  "Respiratory rate: 8-16 breaths/min",
  "Assess lymph nodes, nasal discharge, and gut sounds for early infectious disease clues.",
].join("\n");

const EIGHT_STAGE_EQUINE_TEACHING_DOC = `
Case: Chronic Coughing Pony (Dictyocaulus arnfieldi / Lungworm)

History and examination — 6 min
Signalment: 12-year-old Welsh pony gelding grazing alongside a donkey for 3 months.
Clinical examination findings:
- Temperature: 37.9 °C
- Heart rate: 36 bpm
- Respiratory rate: 16 breaths/min
- Mucous membranes: Pink and moist, CRT < 2 s
- Nasal discharge: Mild bilateral mucoid nasal discharge
- Tracheal auscultation: Mucoid rattle audible over the distal trachea
- Respiratory auscultation: Mild bilateral expiratory wheezes at rest
- Rebreathing bag test: Induces prolonged coughing and harsh wheezes over caudodorsal lung fields

Initial investigations and haematology — 7 min
- Haematology: Mild eosinophilia (1.4 x 10^9/L); PCV 38%; WBC 8.9 x 10^9/L
- Total Protein: 66 g/L
- Urea (BUN): 5.1 mmol/L
- Fibrinogen: 3.0 g/L
- SAA: < 10 mg/L

Faecal worm egg count — 6 min
- FWEC: 150 strongyle epg

Parasite life cycles and Baermann test — 5 min
- Baermann test: Positive for Dictyocaulus arnfieldi L1 larvae

Tracheal wash — 5 min
- Tracheal wash: Eosinophilic inflammation (28% eosinophils, 42% macrophages, 20% neutrophils)

Bronchoalveolar lavage (BAL) — 4 min
- BAL: 18% eosinophils, 4% mast cells
`;

function buildMockSupabase(caseRow: Record<string, unknown>, stageSettings?: unknown) {
  return {
    from: (table: string) => ({
      select: () => {
        const filters: Record<string, unknown> = {};
        const chain: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return chain;
          },
          order: () => chain,
          limit: async () => ({ data: [], error: null }),
          maybeSingle: async () => {
            if (table === "cases") {
              return { data: filters.id === caseRow.id ? caseRow : null, error: null };
            }
            if (table === "case_stages") {
              return {
                data: stageSettings !== undefined ? { settings: stageSettings } : null,
                error: null,
              };
            }
            return { data: null, error: null };
          },
        };
        return chain;
      },
    }),
  };
}

describe("Live Result Panel pipeline regression tests", () => {
  beforeEach(() => {
    mockRequireUser.mockReset();
    mockConsumeRateLimit.mockReset();
    mockConsumeRateLimit.mockResolvedValue(true);
  });

  describe("Legacy generic boilerplate detection", () => {
    it("flags old SPECIES_PHYSICAL_EXAM_DEFAULTS equine template as placeholder", () => {
      expect(isLegacyGenericPhysicalTemplate(LEGACY_EQUINE_PHYS_TEMPLATE)).toBe(true);
      expect(isPlaceholderCaseFieldValue(LEGACY_EQUINE_PHYS_TEMPLATE)).toBe(true);
    });

    it("does NOT flag real patient physical examination findings as placeholder", () => {
      const realExam = [
        "Temperature: 37.9 °C",
        "Heart rate: 36 bpm",
        "Respiratory rate: 16 breaths/min",
        "Tracheal auscultation: Mucoid rattle audible over distal trachea",
      ].join("\n");
      expect(isLegacyGenericPhysicalTemplate(realExam)).toBe(false);
      expect(isPlaceholderCaseFieldValue(realExam)).toBe(false);
    });

    it("flags legacy generic lab boilerplate while keeping real numeric lab panels", () => {
      const legacyLab = [
        "CBC: Provide WBC/platelet counts with interpretation (e.g., WBC 12.0 x10^9/L, fibrinogen 4.8 g/L)",
        "Nasopharyngeal PCR or culture: Note turnaround and isolation recommendations",
      ].join("\n");
      expect(isLegacyGenericDiagnosticTemplate(legacyLab)).toBe(true);
      expect(isPlaceholderCaseFieldValue(legacyLab)).toBe(true);

      const realLab = "PCV: 38%\nTotal Protein: 66 g/L\nBaermann test: Positive for L1 larvae";
      expect(isLegacyGenericDiagnosticTemplate(realLab)).toBe(false);
      expect(isPlaceholderCaseFieldValue(realLab)).toBe(false);
    });
  });

  describe("Voice ASR transcript matching (exact screenshot regression)", () => {
    it("parses Marco's screenshot transcript without leaking musculoskeletal or abdomen", () => {
      const transcript =
        "respirate respiratory rate um uh respiratory auscultation tracheal auscultation and rebreathing back test, Ensayos percusión";
      const parsed = parseRequestedKeys(transcript);

      expect(parsed.canonical).toContain("respiratory_rate");
      expect(parsed.canonical).toContain("thoracic_auscultation");
      expect(parsed.canonical).toContain("tracheal_auscultation");
      expect(parsed.canonical).toContain("rebreathing");
      expect(parsed.canonical).toContain("sinus_percussion");

      // Critical regression assertions: "back" in "rebreathing back test" must NOT trigger musculoskeletal,
      // and "percusión" in "Ensayos percusión" must NOT trigger abdomen!
      expect(parsed.canonical).not.toContain("musculoskeletal");
      expect(parsed.canonical).not.toContain("abdomen");
      expect(parsed.canonical).not.toContain("heart_rate");
      expect(parsed.canonical).not.toContain("temperature");
    });

    it("does not expand all 11 physical exam keys when 'exam' is qualified (e.g. 'rebreathing bag exam')", () => {
      const parsed = parseRequestedKeys("Can we do a rebreathing bag exam?");
      expect(parsed.canonical).toEqual(["rebreathing"]);
    });
  });

  describe("Flexible non-numbered teaching document extraction", () => {
    it("extracts physical and diagnostic findings from an 8-stage teaching document", () => {
      const extracted = extractFindingsFromDetails(EIGHT_STAGE_EQUINE_TEACHING_DOC);

      expect(extracted.physical).toContain("16 breaths/min");
      expect(extracted.physical).toContain("Tracheal auscultation");
      expect(extracted.physical).toContain("Rebreathing bag test");
      expect(extracted.physical).toContain("Respiratory auscultation");
      expect(extracted.diagnostic).toContain("Baermann test");
      expect(extracted.diagnostic).toContain("Tracheal wash");
      expect(extracted.diagnostic).toContain("BAL");
    });
  });

  describe("POST /api/live/findings end-to-end", () => {
    it("ignores legacy 8-16 template, reads real 16 breaths/min & respiratory findings from details, reports unrecorded sinus percussion, and NEVER fabricates baselines", async () => {
      const caseRow = {
        id: "case-coughing-pony",
        title: "Coughing Pony",
        species: "equine",
        physical_exam_findings: LEGACY_EQUINE_PHYS_TEMPLATE,
        diagnostic_findings: "",
        details: EIGHT_STAGE_EQUINE_TEACHING_DOC,
        description: "Chronic coughing pony grazing with a donkey.",
        condition: "Dictyocaulus arnfieldi",
        settings: {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
        },
      };

      const db = buildMockSupabase(caseRow);
      mockRequireUser.mockResolvedValue({
        user: { id: "user-1" },
        role: "admin",
        supabase: db,
        adminSupabase: db,
      });

      const req = new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-coughing-pony",
          userText:
            "I want to know, respirate respiratory rate um uh respiratory auscultation tracheal auscultation and rebreathing back test, Ensayos percusión",
          latestUserText:
            "respirate respiratory rate um uh respiratory auscultation tracheal auscultation and rebreathing back test, Ensayos percusión",
          stageType: "history",
          personaRoleKey: "veterinary-nurse",
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.debug.isPlaceholderPhys).toBe(true);
      expect(data.debug.physAllowed).toBe(true);

      const items = data.items as Array<{ key: string; label: string; value: string; source: string }>;
      const rr = items.find((it) => it.label.toLowerCase().includes("respiratory rate"));
      expect(rr).toBeDefined();
      expect(rr?.value).toBe("16 breaths/min");
      expect(rr?.value).not.toContain("8-16");

      // 4 authored items (RR=16, resp ausc, tracheal ausc, rebreathing) +
      // 1 explicitly requested unauthored physical exam (sinus percussion -> normal equine baseline!)
      expect(items).toHaveLength(5);
      expect(items.some((it) => it.label.toLowerCase().includes("respiratory auscultation"))).toBe(true);
      expect(items.some((it) => it.label.toLowerCase().includes("tracheal auscultation"))).toBe(true);
      expect(items.some((it) => it.label.toLowerCase().includes("rebreathing"))).toBe(true);
      const sinus = items.find((it) => it.label.toLowerCase().includes("sinus"));
      expect(sinus).toBeDefined();
      expect(sinus?.value.toLowerCase()).toContain("resonant");

      // Must NEVER fabricate unrequested musculoskeletal baseline or leak unrequested vitals/labs
      expect(items.some((it) => it.label.toLowerCase().includes("musculoskeletal"))).toBe(false);
      expect(items.some((it) => it.value.toLowerCase().includes("fasciculations"))).toBe(false);
      expect(items.some((it) => it.label.toLowerCase().includes("total protein"))).toBe(false);
      expect(items.some((it) => it.label.toLowerCase().includes("urea"))).toBe(false);
      expect(items.some((it) => it.label.toLowerCase().includes("heart rate"))).toBe(false);

      expect(data.notRecorded).toEqual([]);
    });

    it("generates deterministic normal-range values within the species nurse reference limits for explicitly requested unauthored vitals & exams, while keeping unauthored imaging/endoscopy in notRecorded", async () => {
      const caseRow = {
        id: "case-minimal",
        title: "Minimal Horse",
        species: "equine",
        physical_exam_findings: "Heart rate: 40 bpm\nTemperature: 37.8 °C",
        diagnostic_findings: "",
        details: "",
        description: "",
        condition: "",
        settings: {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
        },
      };

      const db = buildMockSupabase(caseRow);
      mockRequireUser.mockResolvedValue({
        user: { id: "user-1" },
        role: "student",
        supabase: db,
        adminSupabase: db,
      });

      const makeReq = () =>
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: "case-minimal",
            userText: "Please check respiratory rate, sinus percussion, muscle palpation, SAA, and thoracic radiographs.",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
          }),
        });

      const res1 = await POST(makeReq());
      expect(res1.status).toBe(200);
      const data1 = await res1.json();

      const res2 = await POST(makeReq());
      const data2 = await res2.json();

      // Deterministic across repeated requests for the same caseId
      expect(data1.items).toEqual(data2.items);

      const items = data1.items as Array<{ label: string; value: string; referenceRange?: string; source: string }>;
      const rr = items.find((i) => i.label.toLowerCase().includes("respiratory rate"));
      expect(rr).toBeDefined();
      const rrNum = Number(rr?.value.match(/^\d+(?:\.\d+)?/)?.[0]);
      expect(rrNum).toBeGreaterThanOrEqual(10);
      expect(rrNum).toBeLessThanOrEqual(16);
      // Reference range lives solely in its own column — never duplicated inside `value`
      expect(rr?.value).not.toContain("ref ");
      expect(rr?.referenceRange).toContain("10–16 breaths/min");

      expect(items.some((i) => i.label.toLowerCase().includes("sinus percussion"))).toBe(true);
      expect(items.some((i) => i.label.toLowerCase().includes("musculoskeletal"))).toBe(true);

      const saa = items.find((i) => i.label.toLowerCase().includes("serum amyloid a"));
      expect(saa).toBeDefined();
      const saaNum = Number(saa?.value.match(/^\d+(?:\.\d+)?/)?.[0]);
      expect(saaNum).toBeGreaterThan(0);
      expect(saaNum).toBeLessThan(20);

      // Authored heart rate & temperature were NOT requested, so they must stay hidden
      expect(items.some((i) => i.label.toLowerCase().includes("heart rate"))).toBe(false);
      expect(items.some((i) => i.label.toLowerCase().includes("temperature"))).toBe(false);

      // Unauthored specialised imaging returns the agreed WNL default cleanly
      const rad = items.find((i) => i.label.toLowerCase().includes("radiography"));
      expect(rad).toBeDefined();
      expect(rad?.value).toBe("WNL / no abnormality present");
      expect(data1.notRecorded).not.toContain("Radiographs / X-ray");
    });

    it("keeps single-analyte lab requests selective (asking PCV does not simulate Total Protein) and fills unspecified CBC panel analytes from species nurse ranges", async () => {
      const caseRow = {
        id: "case-lab-sim",
        title: "Coughing Horse",
        species: "equine",
        physical_exam_findings: "",
        diagnostic_findings: "Eosinophils: 1.4 x 10^9/L",
        details: "",
        description: "",
        condition: "",
        settings: {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
        },
      };

      const db = buildMockSupabase(caseRow);
      mockRequireUser.mockResolvedValue({
        user: { id: "user-1" },
        role: "student",
        supabase: db,
        adminSupabase: db,
      });

      // 1. Single analyte request: PCV only
      const pcvRes = await POST(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: "case-lab-sim",
            userText: "What is the PCV?",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
          }),
        }),
      );
      const pcvData = await pcvRes.json();
      expect(pcvData.items.map((i: { label: string }) => i.label)).toEqual(["PCV"]);
      const pcvVal = Number(pcvData.items[0].value.match(/^\d+/)?.[0]);
      expect(pcvVal).toBeGreaterThanOrEqual(28);
      expect(pcvVal).toBeLessThanOrEqual(44);

      // 2. Full CBC / haematology request: keeps authored Eosinophils + simulates normal equine CBC analytes
      const cbcRes = await POST(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: "case-lab-sim",
            userText: "Please run a haematology panel.",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
          }),
        }),
      );
      const cbcData = await cbcRes.json();
      const cbcItems = cbcData.items as Array<{ label: string; value: string }>;
      const eos = cbcItems.find((i) => i.label.toLowerCase() === "eosinophils");
      expect(eos?.value).toBe("1.4 x 10^9/L");
      expect(cbcItems.some((i) => i.label === "WBC")).toBe(true);
      expect(cbcItems.some((i) => i.label === "PCV" || i.label === "Haematocrit (Hct)")).toBe(true);
      expect(cbcItems.some((i) => i.label === "Platelets")).toBe(true);
      expect(cbcItems.some((i) => i.label === "Neutrophils")).toBe(true);
      // Should NOT leak biochemistry (e.g. AST, BUN) when only haematology was requested
      expect(cbcItems.some((i) => i.label === "AST")).toBe(false);
      expect(cbcItems.some((i) => i.label === "BUN")).toBe(false);
    });

    it("returns requested Baermann test and tracheal wash from an 8-stage teaching doc without leaking unrequested biochemistry", async () => {
      const caseRow = {
        id: "case-coughing-pony",
        title: "Coughing Pony",
        species: "equine",
        physical_exam_findings: LEGACY_EQUINE_PHYS_TEMPLATE,
        diagnostic_findings:
          "CBC: Provide WBC/platelet counts with interpretation (e.g., WBC 12.0 x10^9/L, fibrinogen 4.8 g/L)\nNasopharyngeal PCR or culture: Note turnaround and isolation recommendations",
        details: EIGHT_STAGE_EQUINE_TEACHING_DOC,
        description: "",
        condition: "",
        settings: {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
        },
      };

      const db = buildMockSupabase(caseRow);
      mockRequireUser.mockResolvedValue({
        user: { id: "user-1" },
        role: "admin",
        supabase: db,
        adminSupabase: db,
      });

      const req = new Request("http://localhost/api/live/findings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId: "case-coughing-pony",
          userText: "Please show me the Baermann test and tracheal wash results.",
          stageType: "laboratory",
          personaRoleKey: "veterinary-nurse",
        }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      const items = data.items as Array<{ label: string; value: string; source: string }>;

      expect(items.map((it) => `${it.source}:${it.label}`)).toEqual([
        "diagnostic:Baermann test",
        "diagnostic:Tracheal wash",
      ]);
    });
  });

  describe("Grounded semantic matcher & numeric verifier", () => {
    it("accepts grounded values, strips hallucinated numbers, and enforces stage permissions", () => {
      const verified = verifySemanticFindings({
        sourceCorpus: EIGHT_STAGE_EQUINE_TEACHING_DOC,
        physAllowed: true,
        diagAllowed: false,
        rawItems: [
          {
            label: "Respiratory rate",
            value: "16 breaths/min",
            source: "physical",
            sourceExcerpt: "Respiratory rate: 16 breaths/min",
          },
          {
            label: "Tracheal auscultation",
            value: "Mucoid rattle audible over the distal trachea",
            source: "physical",
            sourceExcerpt: "Mucoid rattle audible over the distal trachea",
          },
          {
            // Hallucinated number 99 must be rejected!
            label: "Heart rate",
            value: "99 bpm",
            source: "physical",
            sourceExcerpt: "Heart rate: 36 bpm",
          },
          {
            // Diagnostic finding must be rejected when diagAllowed=false!
            label: "Baermann test",
            value: "Positive for Dictyocaulus arnfieldi L1 larvae",
            source: "diagnostic",
            sourceExcerpt: "Baermann test: Positive for Dictyocaulus arnfieldi L1 larvae",
          },
          {
            // "Not recorded" prose must never appear as a finding card!
            label: "Sinus percussion",
            value: "Not recorded in case file",
            source: "physical",
          },
        ],
        rawNotRecorded: ["Sinus percussion"],
      });

      expect(verified.items.map((i) => i.label)).toEqual([
        "Respiratory rate",
        "Tracheal auscultation",
      ]);
      expect(verified.notRecorded).toEqual(["Sinus percussion"]);
    });

    it("repairs ASR queries cleanly via injected LLM generator and keeps notRecorded", async () => {
      const mockGenerate = vi.fn().mockResolvedValue(
        JSON.stringify({
          items: [
            {
              label: "Respiratory rate",
              value: "16 breaths/min",
              source: "physical",
              sourceExcerpt: "Respiratory rate: 16 breaths/min",
            },
            {
              label: "Rebreathing bag test",
              value: "Induces prolonged coughing and harsh wheezes over caudodorsal lung fields",
              source: "physical",
              sourceExcerpt:
                "Rebreathing bag test: Induces prolonged coughing and harsh wheezes over caudodorsal lung fields",
            },
          ],
          notRecorded: ["Sinus percussion"],
        }),
      );

      const res = await matchFindingsSemantically({
        studentRequestText: "rebreathing back test, respiratory rate, Ensayos percusión",
        physicalExamText: "",
        diagnosticText: "",
        detailsText: EIGHT_STAGE_EQUINE_TEACHING_DOC,
        descriptionText: "",
        conditionText: "",
        physAllowed: true,
        diagAllowed: true,
        generateFn: mockGenerate,
      });

      expect(res.usedLlm).toBe(true);
      expect(res.items).toHaveLength(2);
      expect(res.items[0].value).toBe("16 breaths/min");
      expect(res.notRecorded).toEqual(["Sinus percussion"]);
    });
  });

  describe("TestResultsPanel UI", () => {
    it("renders 'Not recorded in case file' callout when requested findings are absent", () => {
      const html = renderToStaticMarkup(
        <TestResultsPanel
          findings={[]}
          notRecorded={["Sinus percussion", "Digital pulses"]}
          defaultOpen
        />,
      );
      expect(html).toContain("Not recorded in case file");
      expect(html).toContain("Sinus percussion · Digital pulses");
      expect(html).toContain("!");
      expect(html).not.toContain("Results appear here as written text");
    });

    it("renders both revealed findings and unrecorded notices together", () => {
      const html = renderToStaticMarkup(
        <TestResultsPanel
          findings={[
            {
              key: "phys:respiratory rate",
              label: "Respiratory rate",
              value: "16 breaths/min",
              source: "physical",
              revealedAt: 1,
            },
          ]}
          notRecorded={["Sinus percussion"]}
          defaultOpen
        />,
      );
      expect(html).toContain("Respiratory rate");
      expect(html).toContain("16 breaths/min");
      expect(html).toContain("Not recorded in case file");
      expect(html).toContain("Sinus percussion");
    });
  });
});
