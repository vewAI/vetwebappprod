import { describe, expect, it } from "vitest";
import { DEFAULT_EQUINE_NURSE } from "@/features/personas/data/defaultNurseSpecializations";
import { applyExam, checkResults, prepareBlood, prepareExam, reviewedResults } from "../services/resultPreparation";
import { readStructuredFindings, withStructuredFindings } from "../models/structuredFindings";

const nurse = {
  speciesKey: "equine",
  labReferenceRanges: DEFAULT_EQUINE_NURSE.lab_reference_ranges,
  vitalReferenceRanges: DEFAULT_EQUINE_NURSE.vital_reference_ranges,
};
const cbc = { id: "cbc", title: "Haematology (Day 1)", content: "Leukogram: Mild neutrophilia and lymphopenia" };

describe("Educator result preparation", () => {
  it.each(["lymphopenia", "lymphocytopaenia", "lymphopaenia", "lymphocytopenia"])("prepares and saves an abnormal differential with %s", term => {
    const draft = prepareBlood({ ...cbc, content: cbc.content.replace("lymphopenia", term) }, nurse, "visit", true);
    expect(draft.errors).toEqual([]);
    const { rows, errors } = checkResults(draft.rows);
    expect(errors).toEqual([]);
    const value = (label: string) => parseFloat(rows.find(r => r.label === label)?.value ?? "");
    expect(value("Neutrophils")).toBeGreaterThan(6.9);
    expect(value("Lymphocytes")).toBeLessThan(1.5);
    expect(value("WBC")).toBeCloseTo(["Neutrophils", "Lymphocytes", "Eosinophils", "Monocytes"].reduce((sum, key) => sum + value(key), 0), 2);
    const reviewed = reviewedResults(rows);
    const [saved] = readStructuredFindings(withStructuredFindings({}, [{ ...cbc, ...reviewed }]));
    expect(saved.reviewed).toBe(true);
    expect(saved.rows?.map(r => r.value)).toEqual(rows.map(r => r.value));
    expect(saved.content).not.toContain("leukogram");
  });

  it("uses the nurse's own bundle and preserves specific results and relative instructions", () => {
    const draft = prepareBlood({ id: "chem", title: "Biochemistry", content: "CK: 15% above the reference range\nAST: normal\nGlucose: 8.1 mmol/L" },
      { labReferenceRanges: { CK: "10–100 U/L", AST: "20–80 U/L", Glucose: "3–7 mmol/L", Creatinine: "5–10 µmol/L" },
        bundledTests: { biochemistry: ["CK", "AST", "Glucose", "Creatinine"] } }, "visit", true);
    expect(draft.errors).toEqual([]);
    const checked = checkResults(draft.rows);
    expect(checked.errors).toEqual([]);
    expect(checked.rows).toMatchObject([
      { value: "115 U/L", status: "abnormal" }, { label: "AST", status: "normal" },
      { value: "8.1 mmol/L" }, { label: "Creatinine", status: "normal" },
    ]);
  });

  it("does not infer missing differentials from a single WBC, uncertainty, or a missing range", () => {
    const single = prepareBlood({ ...cbc, content: "WBC: normal" }, nurse, "visit2", false);
    expect(single.rows.map(r => r.label)).toEqual(["WBC"]);
    for (const content of ["No lymphopenia", "Possible neutrophilia", "Do not generate numbers"]) {
      expect(prepareBlood({ ...cbc, content }, nurse, "visit", false).errors.length).toBeGreaterThan(0);
    }
    expect(prepareBlood(cbc, { labReferenceRanges: { WBC: "1–3" } }, "visit", true).errors.length).toBeGreaterThan(0);
  });

  it("distinguishes unspecified normal chemistry from a limited repeat and keeps thousands separators", () => {
    const block = { id: "chem", title: "Biochemistry (Day 1)",
      content: "- Glucose: 11 mmol/L\n- CK: Approximately 15% above the reference interval.\n- Other biochemistry: Unremarkable." };
    const full = prepareBlood(block, nurse, "day1", true);
    expect(full.errors).toEqual([]);
    expect(checkResults(full.rows).errors).toEqual([]);
    expect(full.rows.find(r => r.label === "CK")?.value).toBe("402.5 IU/L");
    const repeat = prepareBlood({ ...block, title: "Biochemistry (Day 2)",
      content: "- CK: 15,222 U/L\n- AST: 1,389 U/L\n- Creatinine and urea: Within normal limits." }, nurse, "day2", false);
    expect(repeat.errors).toEqual([]);
    expect(checkResults(repeat.rows).errors).toEqual([]);
    expect(repeat.rows).toMatchObject([{ value: "15,222 U/L" }, { value: "1,389 U/L" },
      { label: "Creatinine" }, { label: "urea" }]);
  });

  it("retains known rows alongside text directives and refuses to discard unknown prose", () => {
    const mixed = { ...cbc, rows: [{ label: "PCV", value: "42%" }], content: "PCV: 42%\n" + cbc.content };
    const draft = prepareBlood(mixed, nurse, "visit", false);
    expect(draft.errors).toEqual([]);
    expect(draft.rows.map(r => r.label)).toEqual(["PCV", "Neutrophils", "Lymphocytes"]);
    expect(prepareBlood({ ...mixed, content: mixed.content + "\nCheck manually" }, nurse, "visit", false).errors).toHaveLength(1);
  });

  it("blocks malformed or incompatible units", () => {
    for (const value of ["2,5", "1-2 mmol/L", "2 bpm"]) {
      expect(checkResults([{ label: "Glucose", referenceRange: "1–3 mmol/L", value }]).errors.length).toBeGreaterThan(0);
    }
  });

  it("keeps authored totals and flags inconsistent differential counts", () => {
    const draft = prepareBlood({ ...cbc, content: "WBC: 7 × 10⁹/L\nNeutrophils: 6 × 10⁹/L\nLymphocytes: 3 × 10⁹/L" }, nurse, "visit", false);
    const checked = checkResults(draft.rows);
    expect(checked.rows[0].value).toBe("7 × 10⁹/L");
    expect(checked.errors.join(" ")).toMatch(/sum/);
  });

  it("replaces only explicit numeric vital instructions", () => {
    const source = "- Heart rate: normal\n- Temperature: 38.1 °C\n- Muscle palpation: tender\n- Unknown: normal";
    const draft = prepareExam(source, nurse, "visit");
    expect(draft.rows).toHaveLength(1);
    expect(draft.skipped).toEqual(["Unknown"]);
    expect(applyExam(source, draft.rows)).toBe(source.replace("normal", draft.rows[0].value));
  });
});
