import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  DEFAULT_EQUINE_NURSE,
  isLegacyEquineSeedLabRanges,
} from "@/features/personas/data/defaultNurseSpecializations";
import {
  detectLabCompartment,
  findMatchingReferenceEntry,
  parseAuthorLabDirectives,
  reconcileWbcWithDifferential,
  resolveUnrecordedWithNormalSimulation,
} from "@/features/live/services/normalRangeSimulator";
import {
  isNonClinicalCommentaryOrMetadata,
  isResourceOrUrlEntry,
  stripNonClinicalMetadataSections,
} from "@/features/live/utils/resultPanelGrouping";
import { extractPendingVetRequestQuery, stripNegatedClauses } from "@/features/live/utils/nurseHandover";
import { parseRequestedKeys } from "@/features/chat/services/physFinder";
import {
  DIAG_SYNONYMS,
  findMatchingSynonymKeys,
  isAllLabsRequest,
  physicalEntryMatchesUserText,
  POST as findingsPost,
} from "@/app/api/live/findings/route";
import type { Message } from "@/features/chat/models/chat";

const mockRequireUser = vi.fn();
const mockRequireAdmin = vi.fn();
const mockConsumeRateLimit = vi.fn();
const mockGetSupabaseAdminClient = vi.fn();
const mockRefreshSpecializedNurseCases = vi.fn();

vi.mock("@/app/api/_lib/auth", () => ({
  requireUser: (...args: unknown[]) => mockRequireUser(...args),
  requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
}));

vi.mock("@/app/api/_lib/rateLimit", () => ({
  consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: (...args: unknown[]) => mockGetSupabaseAdminClient(...args),
}));

vi.mock("@/features/personas/services/nurseSpecializationService", async () => {
  const actual = await vi.importActual<typeof import("@/features/personas/services/nurseSpecializationService")>(
    "@/features/personas/services/nurseSpecializationService",
  );
  return {
    ...actual,
    refreshSpecializedNurseCases: (...args: unknown[]) => mockRefreshSpecializedNurseCases(...args),
  };
});

function makeMockCaseDb(caseRow: Record<string, unknown>, stagePrompt = "", allowDiag = true) {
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

describe("Regression suite: Equine 200+ lab ranges, Haematology WBC + TW compartment isolation, FWEC guidance/provenance filtering, and Nurse over-release guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsumeRateLimit.mockResolvedValue(true);
    mockRefreshSpecializedNurseCases.mockResolvedValue(3);
  });

  describe("1. Equine Nurse full reference range library & non-destructive restore", () => {
    it("ships Marco's full 200+ equine laboratory reference ranges across blood and fluid compartments", () => {
      const ranges = DEFAULT_EQUINE_NURSE.lab_reference_ranges;
      expect(Object.keys(ranges).length).toBeGreaterThanOrEqual(195);
      expect(ranges.Neutrophils).toBe("2.50–6.90 × 10⁹/L");
      expect(ranges.Lymphocytes).toBe("1.50–5.10 × 10⁹/L");
      expect(ranges.Monocytes).toBe("0.20–0.60 × 10⁹/L");
      expect(ranges.Eosinophils).toBe("0.00–0.80 × 10⁹/L");
      expect(ranges["Tracheal Wash - Neutrophil %"]).toBe("0–20%");
      expect(ranges["Tracheal Wash - Eosinophil %"]).toBe("0–4%");
      expect(ranges["BALF - Neutrophil %"]).toBe("0–10%");
      expect(ranges["CSF - Glucose"]).toBe("1.5–4 mmol/L");
      expect(ranges["Urinalysis - Specific gravity"]).toBe("> 1.012");
      expect(ranges["Pleural Fluid - Neutrophil %"]).toBe("30–80%");
      expect(ranges["Synovial Fluid - Neutrophil %"]).toBe("0–10%");
      expect(ranges["Peritoneal Fluid - Protein"]).toBe("0–25 g/L");
      expect(ranges["Coagulation - aPTT"]).toBe("30–50 seconds");
      expect(ranges["ABG - PaO2"]).toBe("89–115 mmHg");
      expect(ranges["VBG - pH"]).toBe("7.33–7.41");
    });

    it("POST /api/admin/nurse-specializations/restore with ranges_only=true restores all 200+ lab ranges while preserving custom behavior_prompt and custom entries", async () => {
      mockRequireAdmin.mockResolvedValue({ user: { id: "admin-1" }, role: "admin" });

      const customPrompt =
        "STRICT ROLE: Only report results in the Result Panel. Never ask interpretation questions or explain.";
      const current37Row = {
        species_key: "equine",
        display_name: "Sarah Mitchell",
        image_url: "https://example.com/custom-sarah.png",
        sex: "female",
        voice_id: "nova",
        behavior_prompt: customPrompt,
        skills: [{ name: "Custom skill", category: "lab", description: "Custom" }],
        lab_reference_ranges: {
          PCV: "32–53%",
          WBC: "5.4–14.3 × 10⁹/L",
          "Custom Equine Biomarker": "10–25 U/L",
        },
        vital_reference_ranges: { "Heart Rate": "28–44 bpm" },
        common_pathologies: ["Equine Asthma"],
        metadata: { species_display: "Equine", custom_flag: true },
      };

      const capturedUpsertRows: Array<Record<string, unknown>> = [];
      mockGetSupabaseAdminClient.mockReturnValue({
        from: (table: string) => {
          if (table === "nurse_specializations") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: current37Row, error: null }),
                }),
              }),
              upsert: (row: Record<string, unknown>) => {
                capturedUpsertRows.push(row);
                return {
                  select: () => ({
                    single: async () => ({ data: row, error: null }),
                  }),
                };
              },
            };
          }
          return {
            update: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }),
          };
        },
      });

      const { POST: restorePost } = await import("@/app/api/admin/nurse-specializations/restore/route");
      const req = new NextRequest("http://localhost/api/admin/nurse-specializations/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ species_key: "equine", ranges_only: true }),
      });
      const res = await restorePost(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.rangesOnly).toBe(true);
      expect(data.labRangeCount).toBeGreaterThanOrEqual(195);
      expect(capturedUpsertRows).toHaveLength(1);
      const capturedUpsertRow = capturedUpsertRows[0];
      expect(capturedUpsertRow.behavior_prompt).toBe(customPrompt);
      expect(capturedUpsertRow.image_url).toBe("https://example.com/custom-sarah.png");
      expect((capturedUpsertRow.metadata as Record<string, unknown>)?.custom_flag).toBe(true);
      const restoredLabRanges = capturedUpsertRow.lab_reference_ranges as Record<string, string>;
      expect(restoredLabRanges["Tracheal Wash - Neutrophil %"]).toBe("0–20%");
      expect(restoredLabRanges.Eosinophils).toBe("0.00–0.80 × 10⁹/L");
      expect(restoredLabRanges["Custom Equine Biomarker"]).toBe("10–25 U/L");
    });

    it("GET /api/admin/nurse-specializations auto-upgrades a legacy 37-range Equine seed row to 203 ranges non-destructively (preserving custom display_name and behavior_prompt)", async () => {
      mockRequireAdmin.mockResolvedValue({ user: { id: "admin-1" }, role: "admin" });

      const legacy37Row = {
        species_key: "equine",
        display_name: "Sarah Mitchell",
        behavior_prompt: "CUSTOM EQUINE NURSE PROMPT — DO NOT TOUCH",
        lab_reference_ranges: {
          PCV: "32–53%",
          WBC: "5.4–14.3 × 10⁹/L",
          BUN: "2.5–8.9 mmol/L",
          Hemoglobin: "110–190 g/L",
          "TP (peritoneal)": "< 20 g/L",
          "WBC (peritoneal)": "< 5 × 10⁹/L",
          "Custom Marco Assay": "1–5 U/L",
        },
        vital_reference_ranges: { "Heart Rate": "28–44 bpm" },
      };

      expect(isLegacyEquineSeedLabRanges(legacy37Row.lab_reference_ranges)).toBe(true);
      expect(isLegacyEquineSeedLabRanges(DEFAULT_EQUINE_NURSE.lab_reference_ranges)).toBe(false);
      // Admin-edited subset without the legacy peritoneal seed keys is NOT auto-overwritten
      expect(isLegacyEquineSeedLabRanges({ PCV: "32–53%", WBC: "5–11 × 10⁹/L" })).toBe(false);

      const capturedUpdates: Array<Record<string, unknown>> = [];
      mockGetSupabaseAdminClient.mockReturnValue({
        from: (table: string) => {
          if (table === "nurse_specializations") {
            return {
              select: () => ({
                order: async () => ({ data: [legacy37Row], error: null }),
              }),
              update: (patch: Record<string, unknown>) => {
                capturedUpdates.push(patch);
                return {
                  eq: () => ({
                    select: () => ({
                      single: async () => ({
                        data: { ...legacy37Row, ...patch },
                        error: null,
                      }),
                    }),
                  }),
                };
              },
            };
          }
          return {};
        },
      });

      const { GET: listSpecsGet } = await import("@/app/api/admin/nurse-specializations/route");
      const req = new NextRequest("http://localhost/api/admin/nurse-specializations");
      const res = await listSpecsGet(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(capturedUpdates).toHaveLength(1);
      expect(mockRefreshSpecializedNurseCases).toHaveBeenCalledWith(expect.anything(), "equine");
      const upgraded = data.specializations[0];
      expect(upgraded.behavior_prompt).toBe("CUSTOM EQUINE NURSE PROMPT — DO NOT TOUCH");
      expect(Object.keys(upgraded.lab_reference_ranges).length).toBeGreaterThanOrEqual(200);
      expect(upgraded.lab_reference_ranges["Tracheal Wash - Neutrophil %"]).toBe("0–20%");
      expect(upgraded.lab_reference_ranges["Custom Marco Assay"]).toBe("1–5 U/L");
      expect(upgraded.lab_reference_ranges["TP (peritoneal)"]).toBeUndefined();
    });
  });

  describe("2 & 3. Blood Haematology WBC completeness & Tracheal Wash compartment isolation", () => {
    it("strictly isolates blood reference ranges from Tracheal Wash, BALF, CSF, and Urinalysis", () => {
      const fullRanges = DEFAULT_EQUINE_NURSE.lab_reference_ranges;
      const bloodOnlyRanges = {
        Neutrophils: "2.3–7.5 × 10⁹/L",
        Lymphocytes: "1.5–5.3 × 10⁹/L",
        Eosinophils: "0–0.8 × 10⁹/L",
        Glucose: "4.0–7.0 mmol/L",
      };

      expect(detectLabCompartment("Neutrophils", "Haematology")).toBe("blood");
      expect(detectLabCompartment("Neutrophils", "Tracheal wash")).toBe("tracheal_wash");
      expect(detectLabCompartment("Glucose", "CSF")).toBe("csf");

      // Tracheal wash cytology matches Tracheal Wash % ranges, NEVER blood 10^9/L
      expect(
        findMatchingReferenceEntry("Neutrophils", fullRanges, [], "Tracheal wash", "42%")?.range,
      ).toBe("0–20%");
      expect(
        findMatchingReferenceEntry("Eosinophils", fullRanges, [], "Tracheal wash", "20%")?.range,
      ).toBe("0–4%");
      expect(
        findMatchingReferenceEntry("Mucus", fullRanges, [], "Tracheal wash", "Moderate"),
      ).toBeNull();

      // Even if DB has ONLY blood ranges, Tracheal Wash MUST NOT receive blood reference ranges!
      expect(
        findMatchingReferenceEntry("Neutrophils", bloodOnlyRanges, [], "Tracheal wash", "42%"),
      ).toBeNull();

      // Blood lookup NEVER picks up fluid ranges
      expect(findMatchingReferenceEntry("Neutrophils", fullRanges, [], "Haematology")?.range).toBe(
        "2.50–6.90 × 10⁹/L",
      );
      expect(findMatchingReferenceEntry("Glucose", fullRanges, [], "Biochemistry")?.range).toBe(
        "4.0–7.0 mmol/L",
      );
      expect(findMatchingReferenceEntry("Glucose", fullRanges, [], "CSF")?.range).toBe(
        "1.5–4 mmol/L",
      );
    });

    it("never parses Tracheal Wash % rows as blood overrides and never suppresses blood Neutrophils/Lymphocytes/Eosinophils when TW is present", () => {
      const mixedDoc = `
Haematology
neutrophils 9.63 × 10⁹/L; lymphocytes within the selected interval; monocytes just above it; eosinophils within range. summ of these should give WBC value

Tracheal wash cytology
Neutrophils: 42%
Lymphocytes: 14%
Macrophages: 24%
Eosinophils: 20%
`;
      const overrides = parseAuthorLabDirectives({
        text: mixedDoc,
        caseId: "peggy-1",
        labReferenceRanges: DEFAULT_EQUINE_NURSE.lab_reference_ranges,
      });
      const neut = overrides.find((o) => o.aliasKey === "neutrophils");
      expect(neut?.value).toBe("9.63 × 10⁹/L");
      expect(overrides.some((o) => o.value.includes("%"))).toBe(false);

      // Simulate CBC when Tracheal Wash cytology items already exist
      const existingTwItems = [
        {
          key: "diag:tracheal_wash:neutrophils",
          label: "Neutrophils",
          value: "42%",
          source: "diagnostic" as const,
          category: "Tracheal wash",
        },
        {
          key: "diag:tracheal_wash:lymphocytes",
          label: "Lymphocytes",
          value: "14%",
          source: "diagnostic" as const,
          category: "Tracheal wash",
        },
        {
          key: "diag:tracheal_wash:eosinophils",
          label: "Eosinophils",
          value: "20%",
          source: "diagnostic" as const,
          category: "Tracheal wash",
        },
      ];
      const sim = resolveUnrecordedWithNormalSimulation({
        caseId: "peggy-1",
        speciesKey: "equine",
        nurse: {
          speciesKey: "equine",
          labReferenceRanges: DEFAULT_EQUINE_NURSE.lab_reference_ranges,
          vitalReferenceRanges: DEFAULT_EQUINE_NURSE.vital_reference_ranges,
        },
        userText: "Please show haematology",
        existingItems: existingTwItems,
        unrecordedLabels: [],
        requestedPhysKeys: [],
        requestedDiagKeys: ["cbc"],
        isGeneralBloodwork: false,
        physAllowed: false,
        diagAllowed: true,
      });
      const simLabels = sim.simulatedItems.map((i) => i.label);
      expect(simLabels).toContain("Neutrophils");
      expect(simLabels).toContain("Lymphocytes");
      expect(simLabels).toContain("Monocytes");
      expect(simLabels).toContain("Eosinophils");
      expect(simLabels).toContain("WBC");

      // Reconcile WBC uses ONLY blood items, never fluid items
      const combined = [
        ...existingTwItems,
        {
          key: "diag:neutrophils",
          label: "Neutrophils",
          value: "9.63 × 10⁹/L",
          source: "diagnostic" as const,
          simulated: false,
        },
        {
          key: "diag:lymphocytes",
          label: "Lymphocytes",
          value: "3.00 × 10⁹/L",
          source: "diagnostic" as const,
          simulated: true,
        },
        {
          key: "diag:monocytes",
          label: "Monocytes",
          value: "0.70 × 10⁹/L",
          source: "diagnostic" as const,
          simulated: false,
        },
        {
          key: "diag:eosinophils",
          label: "Eosinophils",
          value: "0.30 × 10⁹/L",
          source: "diagnostic" as const,
          simulated: true,
        },
        {
          key: "diag:wbc",
          label: "WBC",
          value: "7.50 × 10⁹/L",
          source: "diagnostic" as const,
          simulated: true,
        },
      ];
      reconcileWbcWithDifferential(combined, DEFAULT_EQUINE_NURSE.lab_reference_ranges);
      const wbc = combined.find((i) => i.key === "diag:wbc");
      expect(wbc?.value).toBe("13.63 × 10⁹/L");
    });

    it("POST /api/live/findings keeps Haematology WBC complete (all 4 diff lines + WBC) and gives Tracheal Wash its own values & % ranges without cross-leak", async () => {
      const peggyCase = {
        id: "case-peggy-compartments",
        title: "Peggy Coughing Pony",
        species: "equine",
        difficulty: "Medium",
        physical_exam_findings: "Heart rate: 40 bpm",
        diagnostic_findings: `
Tracheal Wash Cytology:
Neutrophils: 42%
Lymphocytes: 14%
Macrophages: 24%
Eosinophils: 20%
Mucus: Moderate mucoid exudate
`,
        details: "",
        description: "",
        condition: "Chronic cough",
        settings: {
          selected_persona_roles: ["veterinarian", "veterinary-nurse"],
          persona_instructions: {
            "veterinary-nurse":
              "Haematology\nneutrophils 9.63 × 10⁹/L; lymphocytes within the selected interval; monocytes just above it; eosinophils within range. summ of these should give WBC value",
          },
        },
      };
      const db = makeMockCaseDb(peggyCase);
      mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

      // A. Ask ONLY for Haematology -> full WBC differential, ZERO Tracheal Wash leak!
      const haemRes = await findingsPost(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: peggyCase.id,
            stageId: "st-lab",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
            userText: "Can I have the haematology results please? That's all.",
            latestUserText: "Can I have the haematology results please? That's all.",
          }),
        }),
      );
      expect(haemRes.status).toBe(200);
      const haemData = await haemRes.json();
      const haemItems = haemData.items as Array<{
        label: string;
        value: string;
        panelId?: string;
        referenceRange?: string;
        abnormalFlag?: string;
      }>;

      expect(haemItems.filter((i) => i.panelId === "tracheal_wash")).toEqual([]);
      const cbcOnly = haemItems.filter((i) => i.panelId === "haematology");
      expect(cbcOnly.find((i) => i.label === "Neutrophils")).toMatchObject({
        value: "9.63 × 10⁹/L",
        referenceRange: "2.50–6.90 × 10⁹/L",
        abnormalFlag: "high",
      });
      expect(cbcOnly.find((i) => i.label === "Lymphocytes")).toBeDefined();
      expect(cbcOnly.find((i) => i.label === "Monocytes")).toMatchObject({
        referenceRange: "0.20–0.60 × 10⁹/L",
        abnormalFlag: "high",
      });
      expect(cbcOnly.find((i) => i.label === "Eosinophils")).toMatchObject({
        referenceRange: "0.00–0.80 × 10⁹/L",
      });
      expect(cbcOnly.find((i) => i.label === "WBC")).toBeDefined();

      // B. Ask for BOTH Haematology AND Tracheal Wash -> BOTH panels intact with their own compartment ranges!
      const bothRes = await findingsPost(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: peggyCase.id,
            stageId: "st-lab",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
            userText: "Please show haematology and tracheal wash",
            latestUserText: "Please show haematology and tracheal wash",
            enforceWorkupOrder: false,
          }),
        }),
      );
      expect(bothRes.status).toBe(200);
      const bothData = await bothRes.json();
      const allItems = bothData.items as Array<{
        label: string;
        value: string;
        panelId?: string;
        referenceRange?: string;
      }>;

      const bloodRows = allItems.filter((i) => i.panelId === "haematology");
      expect(bloodRows.find((i) => i.label === "Neutrophils")?.value).toBe("9.63 × 10⁹/L");
      expect(bloodRows.find((i) => i.label === "Lymphocytes")).toBeDefined();
      expect(bloodRows.find((i) => i.label === "Monocytes")).toBeDefined();
      expect(bloodRows.find((i) => i.label === "Eosinophils")).toBeDefined();

      const twRows = allItems.filter((i) => i.panelId === "tracheal_wash");
      expect(twRows.find((i) => i.label === "Neutrophils")).toMatchObject({
        value: "42%",
        referenceRange: "0–20%",
      });
      expect(twRows.find((i) => i.label === "Lymphocytes")).toMatchObject({
        value: "14%",
        referenceRange: "10–40%",
      });
      expect(twRows.find((i) => i.label === "Eosinophils")).toMatchObject({
        value: "20%",
        referenceRange: "0–4%",
      });
      expect(twRows.find((i) => i.label === "Mucus")?.referenceRange).toBeUndefined();
      // NEVER blood 10^9/L ranges on Tracheal Wash!
      for (const row of twRows) {
        expect(row.referenceRange ?? "").not.toContain("10⁹");
      }
    });
  });

  describe("4. FWEC & Modified Wisconsin-McMaster reject educator guidance and provenance notes", () => {
    it("strips References / Guidance / Image Provenance sections and rejects CANTER/Moredun guidance & teaching-case provenance entries", async () => {
      const peggyDetails = `
Stage 2: Initial investigations
Faecal worm egg count (Modified Wisconsin-McMaster): 0 epg (no strongyle or Parascaris eggs detected)

References & Source Verification
CANTER guidance on faecal egg counts: egg shedding, limitations for estimating burden and attributing disease, immature stages and detection of ascarid eggs. This supports test interpretation, not a fabricated patient result.
Modified Wisconsin-McMaster faecal egg count: Anoplocephala stage teaching case, yearling case, strongyle negative fecal egg count with airway sample diagnosis. Its illustrated specimen is a male worm, so it does not validate the purpose of larval images as a stage and claim that only Baermann found it.
`;
      const stripped = stripNonClinicalMetadataSections(peggyDetails);
      expect(stripped).toContain("0 epg");
      expect(stripped).not.toContain("CANTER guidance");
      expect(stripped).not.toContain("illustrated specimen");

      // Even standalone without a section header, commentary/provenance filters catch both exact entries
      expect(
        isNonClinicalCommentaryOrMetadata(
          "Counter guidance on fecal egg counts",
          "add shedding, limitations for estimating burden and attributing disease, immature stages and detection of ascarid eggs",
        ),
      ).toBe(true);
      expect(
        isResourceOrUrlEntry(
          "Modified Wisconsin-McMaster fecal egg count",
          "Anoplocephala stage teaching case, yearling case, strongyle negative fecal egg count with airway sample diagnosis. Its illustrated specimen is a male worm, so it does not validate the purpose of larval images as a stage and claim that only Baermann found it.",
        ),
      ).toBe(true);

      // End-to-end POST /api/live/findings returns ONLY the genuine patient FWEC measurement
      const caseRow = {
        id: "case-peggy-fwec-meta",
        title: "Peggy",
        species: "equine",
        difficulty: "Medium",
        physical_exam_findings: "Heart rate: 38 bpm",
        diagnostic_findings: "",
        details: peggyDetails,
        description: "",
        condition: "Cough",
        settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
      };
      const db = makeMockCaseDb(caseRow);
      mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

      const res = await findingsPost(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: caseRow.id,
            stageId: "st-2",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
            userText: "Can I see the FWEC please?",
            latestUserText: "Can I see the FWEC please?",
          }),
        }),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      const items = data.items as Array<{ label: string; value: string; panelId?: string }>;
      expect(items).toHaveLength(1);
      expect(items[0].panelId).toBe("fwec");
      expect(items[0].value).toContain("0 epg");
      expect(items[0].value).not.toMatch(/guidance|limitations|teaching case|illustrated specimen/i);
    });
  });

  describe("5. Nurse over-release prevention (isAllLabsRequest, negations, handover deferrals, cross-release collisions)", () => {
    it("does not misfire isAllLabsRequest on everyday phrasing ('check ..., that's all', 'all of haematology', 'not all tests')", () => {
      expect(isAllLabsRequest("Show all results")).toBe(true);
      expect(isAllLabsRequest("Run all labs")).toBe(true);
      expect(isAllLabsRequest("Can we get all the diagnostic tests?")).toBe(true);
      expect(isAllLabsRequest("Show me everything")).toBe(true);

      expect(isAllLabsRequest("Can you check haematology and biochemistry? That's all, thanks.")).toBe(false);
      expect(isAllLabsRequest("Show me all the haematology values please")).toBe(false);
      expect(isAllLabsRequest("Let's not run all tests yet, just haematology")).toBe(false);
      expect(isAllLabsRequest("Everything looks good, can you check FWEC?")).toBe(false);
    });

    it("strips negated/deferred clauses in both direct Nurse requests and Tutor->Nurse handovers", async () => {
      expect(
        stripNegatedClauses(
          "Let's run haematology and FWEC now; we might consider a tracheal wash or BAL later if needed, and radiographs down the line.",
        ),
      ).toBe("Let's run haematology and FWEC now");

      const messages = [
        {
          id: "m1",
          role: "user",
          content:
            "I'd like haematology and FWEC first, not tracheal wash or BAL yet. Maybe radiographs later if needed.",
          stageIndex: 1,
          personaRoleKey: "veterinarian",
        },
      ] as unknown as Message[];
      const handover = extractPendingVetRequestQuery({
        messages,
        currentStageIndex: 1,
        alreadyHandedOverIds: new Set(),
      });
      expect(handover.query.toLowerCase()).toContain("haematology");
      expect(handover.query.toLowerCase()).toContain("fwec");
      expect(handover.query.toLowerCase()).not.toContain("tracheal wash");
      expect(handover.query.toLowerCase()).not.toContain("bal");
      expect(handover.query.toLowerCase()).not.toContain("radiograph");

      // Direct Nurse request with negation releases ONLY the requested test
      const caseRow = {
        id: "case-negation-guard",
        title: "Peggy",
        species: "equine",
        difficulty: "Medium",
        physical_exam_findings: "Heart rate: 40 bpm",
        diagnostic_findings:
          "FWEC: 0 epg\nBaermann test: Dictyocaulus larvae seen\nTracheal wash: 42% neutrophils\nThoracic radiographs: Mild bronchointerstitial pattern",
        details: "",
        description: "",
        condition: "Cough",
        settings: { selected_persona_roles: ["veterinarian", "veterinary-nurse"] },
      };
      const db = makeMockCaseDb(caseRow);
      mockRequireUser.mockResolvedValue({ user: { id: "u-1" }, role: "student", supabase: db, adminSupabase: db });

      const res = await findingsPost(
        new Request("http://localhost/api/live/findings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caseId: caseRow.id,
            stageId: "st-2",
            stageType: "laboratory",
            personaRoleKey: "veterinary-nurse",
            userText: "Please check FWEC, we don't need Baermann or tracheal wash yet — that's all.",
            latestUserText: "Please check FWEC, we don't need Baermann or tracheal wash yet — that's all.",
            enforceWorkupOrder: false,
          }),
        }),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      const panels = (data.items as Array<{ panelId?: string }>).map((i) => i.panelId);
      expect(panels).toEqual(["fwec"]);
    });

    it("eliminates verified physical & diagnostic cross-release synonym collisions", () => {
      // Physical lymph nodes must NOT trigger CBC
      expect(findMatchingSynonymKeys("Please check the submandibular lymph nodes", DIAG_SYNONYMS).has("cbc")).toBe(
        false,
      );
      // Urine output must NOT trigger Urinalysis
      expect(findMatchingSynonymKeys("Check urine output please", DIAG_SYNONYMS).has("urinalysis")).toBe(false);
      // Guttural pouch palpation must NOT trigger Endoscopy
      expect(
        findMatchingSynonymKeys("Please check guttural pouch palpation", DIAG_SYNONYMS).has("endoscopy"),
      ).toBe(false);
      // USG (urine specific gravity) must NOT trigger Ultrasound
      const usgKeys = findMatchingSynonymKeys("Please check USG", DIAG_SYNONYMS);
      expect(usgKeys.has("usg")).toBe(true);
      expect(usgKeys.has("ultrasound")).toBe(false);
      // Tracheal wash neutrophils must NOT trigger CBC
      const twNeutKeys = findMatchingSynonymKeys("Show tracheal wash neutrophils", DIAG_SYNONYMS);
      expect(twNeutKeys.has("tracheal_wash")).toBe(true);
      expect(twNeutKeys.has("cbc")).toBe(false);

      // Rectal temperature must NOT trigger Rectal exam/palpation
      expect(parseRequestedKeys("Check rectal temperature").canonical).toEqual(["temperature"]);
      expect(physicalEntryMatchesUserText("Rectal examination", "Check rectal temperature")).toBe(false);
      expect(physicalEntryMatchesUserText("Rectal palpation", "Check rectal temperature")).toBe(false);
      expect(physicalEntryMatchesUserText("Rectal temperature", "Check rectal temperature")).toBe(true);
      expect(physicalEntryMatchesUserText("Rectal examination", "Please do a rectal palpation")).toBe(true);

      // Faeces / manure test must NOT trigger Rectal palpation
      expect(parseRequestedKeys("Can we take a faeces sample?").canonical).not.toContain("rectal_palpation");
      expect(parseRequestedKeys("Check manure sample").canonical).not.toContain("rectal_palpation");

      // Physical modifier collisions stay isolated
      expect(parseRequestedKeys("Check skin tent").canonical).toEqual(["hydration"]);
      expect(parseRequestedKeys("Check submandibular pulse").canonical).toEqual(["pulse"]);
      expect(parseRequestedKeys("Check nostril flare").canonical).toEqual(["respiratory_effort"]);
      expect(parseRequestedKeys("Check hoof testers").canonical).toEqual(["gait"]);
      expect(parseRequestedKeys("Check abdominal effort").canonical).toEqual(["respiratory_effort"]);
      expect(parseRequestedKeys("Check pulse ox and jugular pulse").canonical).not.toContain("pulse");
      expect(physicalEntryMatchesUserText("Pulse", "Check pulse ox and jugular pulse")).toBe(false);
      expect(physicalEntryMatchesUserText("Cardiac auscultation", "What is the heart rate?")).toBe(false);
      expect(physicalEntryMatchesUserText("Heart rate", "What are the heart sounds?")).toBe(false);
      expect(parseRequestedKeys("Run lungworm test and muscle enzymes").canonical).toEqual([]);
    });
  });
});
