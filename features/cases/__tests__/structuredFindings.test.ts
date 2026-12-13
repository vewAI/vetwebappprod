import { describe, expect, it } from "vitest";
import {
  computeFindingStatus,
  isGenericSingleFindingBlock,
  matchStructuredFindings,
  normalizeStructuredFindings,
  parseDiagnosticFindingsText,
  readStructuredFindings,
  serializeStructuredFindingsToText,
  slugifyFindingId,
  structuredFindingEntries,
  statusFromFindingRows,
  structuredFindingText,
  withStructuredFindings,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";

const PASTED = `Haematology (CBC)
WBC 9.8 x10^9/L (5.5-12.5)
Neutrophils 6.1 x10^9/L (2.5-7.0)

Biochemistry
Creatinine 210 umol/L (60-180)
Urea 8.4 mmol/L (2.5-6.5)

Abdominal ultrasound
Moderate amount of free abdominal fluid; small intestinal wall mildly thickened.`;

describe("structured diagnostic findings", () => {
  it("splits pasted/legacy diagnostic text into one block per test heading", () => {
    const blocks = parseDiagnosticFindingsText(PASTED);

    expect(blocks.map((block) => block.title)).toEqual([
      "Haematology (CBC)",
      "Biochemistry",
      "Abdominal ultrasound",
    ]);
    expect(blocks.map((block) => block.id)).toEqual(["haematology_cbc", "biochemistry", "abdominal_ultrasound"]);
    expect(blocks[0].content).toContain("WBC 9.8 x10^9/L");
    expect(blocks[2].content).toContain("free abdominal fluid");
    // Values never move into a different block.
    expect(blocks[1].content).not.toContain("WBC");
    expect(blocks[1].content).not.toContain("ultrasound");
  });

  it("splits markdown headings and 'Heading: value' lines, and keeps a single generic block when no heading exists", () => {
    const markdown = parseDiagnosticFindingsText("## Haematology\nWBC 9.8\n\n## Biochemistry\nCreatinine 210");
    expect(markdown).toHaveLength(2);
    expect(markdown[0].id).toBe("haematology");

    const labelled = parseDiagnosticFindingsText("Haematology: WBC 9.8\nBiochemistry: Creatinine 210");
    expect(labelled).toHaveLength(2);
    expect(labelled[1].content).toBe("Creatinine 210");

    const flat = parseDiagnosticFindingsText("All results were within normal limits.");
    expect(flat).toHaveLength(1);
    expect(isGenericSingleFindingBlock(flat)).toBe(true);
  });

  it("keeps imported boilerplate, report sub-sections and table rows inside the test block", () => {
    const blocks = parseDiagnosticFindingsText(
      [
        "Arterial blood gas",
        "Key structured highlights",
        "\t•\tPaO2: 72 mmHg (ref 89–115)",
        "",
        "Interpretive note only if asked",
        "\t•\tHypoxaemia present",
        "\n⸻\n",
        "Rectal biopsy results",
        "Histology report",
        "Tissue processed routinely.",
        "Microscopic description",
        "Mild lymphoplasmacytic proctitis.",
        "",
        "CBC",
        "Parameter\tResult\tReference range",
        "PCV\t38%\t32–52%",
        "| WBC | 8.3 | 5.5–12.5 |",
      ].join("\n"),
    );

    expect(blocks.map((block) => block.title)).toEqual([
      "Arterial blood gas",
      "Rectal biopsy results",
      "CBC",
    ]);
    // The labels stay inside their own block, never as standalone cards.
    expect(blocks[0].content).toContain("PaO2: 72 mmHg");
    expect(blocks[0].content).toContain("Hypoxaemia present");
    expect(blocks[0].content).not.toContain("Key structured highlights");
    expect(blocks[0].content).not.toContain("Interpretive note only if asked");
    expect(blocks[1].content).toContain("Tissue processed routinely.");
    expect(blocks[1].content).toContain("Mild lymphoplasmacytic proctitis.");
    // Table rows are data, not headings.
    expect(blocks[2].content).toContain("Parameter\tResult\tReference range");
    expect(blocks[2].content).toContain("PCV\t38%\t32–52%");
    expect(blocks[2].content).toContain("| WBC | 8.3 | 5.5–12.5 |");
  });

  it("drops authoring lines from the stored block content", () => {
    const blocks = parseDiagnosticFindingsText(
      [
        "Lung biopsy culture",
        "Trigger phrases: lung tissue culture, biopsy culture",
        "Availability: Advanced diagnostics only, after biopsy is performed",
        "",
        "•\tFungal culture: no growth",
        "EHV-1 immunoperoxidase on lung tissue",
        "•\tNegative",
        "",
        "Interpretive note only if asked",
        "•\tDoes not support EHV-1 involvement",
      ].join("\n"),
    );

    expect(blocks.map((block) => block.title)).toEqual([
      "Lung biopsy culture",
      "EHV-1 immunoperoxidase on lung tissue",
    ]);
    expect(blocks[0].content).not.toContain("Trigger phrases");
    expect(blocks[0].content).not.toContain("Availability");
    expect(blocks[0].content).toContain("Fungal culture: no growth");
    expect(blocks[1].content).not.toContain("Interpretive note");
    expect(blocks[1].content).toContain("Does not support EHV-1 involvement");
  });

  it("keeps test names that carry numbers as headings", () => {
    const blocks = parseDiagnosticFindingsText(
      ["BALF PCR for EHV-5", "\t•\tPositive", "", "EHV-1 immunoperoxidase on lung tissue", "\t•\tNegative"].join(
        "\n",
      ),
    );
    expect(blocks.map((block) => block.title)).toEqual([
      "BALF PCR for EHV-5",
      "EHV-1 immunoperoxidase on lung tissue",
    ]);
  });

  it("round-trips through settings JSON and keeps diagnostic_findings text readable", () => {
    const blocks = parseDiagnosticFindingsText(PASTED);
    const settings = withStructuredFindings({ selected_persona_roles: ["veterinary-nurse"] }, blocks);

    expect(settings.selected_persona_roles).toEqual(["veterinary-nurse"]);
    const read = readStructuredFindings(settings);
    expect(read.map((block) => block.id)).toEqual(["haematology_cbc", "biochemistry", "abdominal_ultrasound"]);

    const text = serializeStructuredFindingsToText(read);
    expect(text).toContain("Biochemistry\nCreatinine 210 umol/L (60-180)");
    expect(isGenericSingleFindingBlock(read)).toBe(false);

    // Re-parsing the concatenated text recovers the same test headings.
    expect(parseDiagnosticFindingsText(text).map((block) => block.id)).toEqual([
      "haematology_cbc",
      "biochemistry",
      "abdominal_ultrasound",
    ]);
  });

  it("drops the settings key when there are no blocks and rejects malformed entries", () => {
    expect(withStructuredFindings({ keep: true }, [])).toEqual({ keep: true });
    expect(normalizeStructuredFindings([null, 3, { title: "", content: "" }, { title: "Urinalysis", content: "SG 1.030" }])).toEqual([
      { id: "urinalysis", title: "Urinalysis", content: "SG 1.030" },
    ]);
    expect(readStructuredFindings(undefined)).toEqual([]);
    expect(slugifyFindingId("Haematology (CBC)")).toBe("haematology_cbc");
  });

  it("releases only the requested test block, never every block", () => {
    const blocks = parseDiagnosticFindingsText(PASTED);

    const biochem = matchStructuredFindings(blocks, "Can I see the biochemistry results please?");
    expect(biochem.map((block) => block.id)).toEqual(["biochemistry"]);

    const cbc = matchStructuredFindings(blocks, "what were the CBC values");
    expect(cbc.map((block) => block.id)).toEqual(["haematology_cbc"]);

    const ultrasound = matchStructuredFindings(blocks, "anything on the abdominal ultrasound?");
    expect(ultrasound.map((block) => block.id)).toEqual(["abdominal_ultrasound"]);

    // Unrelated request releases nothing.
    expect(matchStructuredFindings(blocks, "hello, how is the patient doing?")).toEqual([]);

    // Analyte-only request finds the block that owns it.
    const analyte = matchStructuredFindings(blocks, "was creatinine high?");
    expect(analyte.map((block) => block.id)).toEqual(["biochemistry"]);
  });

  it("computes a row status from its value and range, and nothing when it cannot", () => {
    expect(computeFindingStatus("38%", "32–52%")).toBe("normal");
    expect(computeFindingStatus("13.3 × 10⁹/L", "5.5–12.5 × 10⁹/L")).toBe("abnormal");
    expect(computeFindingStatus("25 U/L", "<30 U/L")).toBe("normal");
    expect(computeFindingStatus("present", "32–52%")).toBeUndefined();
    expect(computeFindingStatus("38%", "")).toBeUndefined();
  });

  it("derives the block status from its rows", () => {
    expect(statusFromFindingRows([{ label: "PCV", value: "38%", status: "normal" }])).toBe("normal");
    expect(
      statusFromFindingRows([
        { label: "PCV", value: "38%", status: "normal" },
        { label: "WBC", value: "13.3", status: "abnormal" },
      ]),
    ).toBe("abnormal");
    // One row without a status means the block cannot claim to be normal.
    expect(statusFromFindingRows([{ label: "PCV", value: "38%" }])).toBeUndefined();
    expect(statusFromFindingRows([])).toBeUndefined();
  });

  it("keeps fluid report sub-sections in one block and turns a tab table into rows", () => {
    const blocks = parseDiagnosticFindingsText(
      [
        "CBC",
        "Parameter\tResult\tReference range",
        "PCV\t38%\t32–52%",
        "WBC\t13.3 × 10⁹/L\t5.5–12.5 × 10⁹/L",
        "",
        "PERITONEAL FLUID ANALYSIS",
        "Gross appearance",
        "\t•\tColour: pale yellow",
        "Total protein",
        "\t•\tTotal protein: 5.7 g/L",
        "Cell count",
        "\t•\tTNCC: 0.48 × 10⁹/L",
        "Cytology",
        "\t•\tNeutrophils: 44%",
      ].join("\n"),
    );

    // Total protein / Cell count / Cytology stay inside the fluid report.
    expect(blocks.map((block) => block.title)).toEqual(["CBC", "PERITONEAL FLUID ANALYSIS"]);

    const cbc = blocks[0];
    expect(cbc.compartment).toBe("blood");
    expect(cbc.status).toBe("abnormal");
    expect(cbc.rows).toEqual([
      { label: "PCV", value: "38%", referenceRange: "32–52%", status: "normal" },
      {
        label: "WBC",
        value: "13.3 × 10⁹/L",
        referenceRange: "5.5–12.5 × 10⁹/L",
        status: "abnormal",
      },
    ]);
    // The authored text stays readable for legacy readers.
    expect(cbc.content).toContain("PCV\t38%\t32–52%");

    const fluid = blocks[1];
    expect(fluid.compartment).toBe("peritoneal_fluid");
    expect(fluid.rows).toBeUndefined();
    expect(fluid.content).toContain("Total protein: 5.7 g/L");
    expect(fluid.content).toContain("Neutrophils: 44%");
  });

  it("labels time-course table rows with their unit", () => {
    const [block] = parseDiagnosticFindingsText(
      ["ORAL GLUCOSE ABSORPTION TEST", "Time (minutes)\tGlucose (mmol/L)", "0\t6.6", "30\t7.1"].join(
        "\n",
      ),
    );

    expect(block.rows).toEqual([
      { label: "0 min", value: "6.6 mmol/L" },
      { label: "30 min", value: "7.1 mmol/L" },
    ]);
    // No reference range, so no status is guessed.
    expect(block.status).toBeUndefined();
  });

  it("builds rows from bullet lines that carry a reference range", () => {
    const [block] = parseDiagnosticFindingsText(
      [
        "Arterial blood gas",
        "Key structured highlights",
        "•\tPaO2: 72 mmHg (ref 89–115)",
        "•\tPaCO2: 32.4 mmHg (ref 37–49)",
        "•\tpH: 7.48 (ref 7.36–7.44)",
      ].join("\n"),
    );

    expect(block.title).toBe("Arterial blood gas");
    expect(block.rows).toEqual([
      { label: "PaO2", value: "72 mmHg", referenceRange: "89–115", status: "abnormal" },
      { label: "PaCO2", value: "32.4 mmHg", referenceRange: "37–49", status: "abnormal" },
      { label: "pH", value: "7.48", referenceRange: "7.36–7.44", status: "abnormal" },
    ]);
    expect(block.status).toBe("abnormal");
    // The authored line stays in the text for legacy readers.
    expect(block.content).toContain("PaO2: 72 mmHg (ref 89–115)");
  });

  it("leaves bullet lines without a range as text only", () => {
    const [block] = parseDiagnosticFindingsText(
      [
        "CBC / inflammatory profile",
        "•\tPCV: 38%",
        "•\tFibrinogen: 800 mg/dL (ref 100–400)",
        "•\tAlbumin: within normal limits",
      ].join("\n"),
    );

    expect(block.rows).toEqual([
      { label: "Fibrinogen", value: "800 mg/dL", referenceRange: "100–400", status: "abnormal" },
    ]);
    expect(block.status).toBe("abnormal");
    expect(block.content).toContain("PCV: 38%");
    expect(block.content).toContain("Albumin: within normal limits");
  });

  it("keeps rows, compartment and status, and reads rows before content", () => {
    const stored = withStructuredFindings(
      {},
      [
        {
          id: "biochemistry",
          title: "Biochemistry",
          content: "stale text",
          compartment: "Blood",
          status: "abnormal",
          rows: [
            { label: "Creatinine", value: "210 umol/L", referenceRange: "60-180", status: "abnormal" },
            { label: "Urea", value: "8.4 mmol/L", referenceRange: "2.5-6.5", abnormalFlag: true },
          ],
        },
      ],
    );
    const [block] = readStructuredFindings(stored);

    expect(block.compartment).toBe("blood");
    expect(block.status).toBe("abnormal");
    expect(block.rows).toHaveLength(2);
    // Rows win over the stale text.
    expect(structuredFindingText(block)).toBe("Creatinine: 210 umol/L (60-180)\nUrea: 8.4 mmol/L (2.5-6.5)");
    expect(serializeStructuredFindingsToText([block])).toContain("Biochemistry\nCreatinine: 210 umol/L (60-180)");
    expect(serializeStructuredFindingsToText([block])).not.toContain("stale text");

    const entries = structuredFindingEntries([block]);
    expect(entries.map((entry) => entry.label)).toEqual(["Creatinine", "Urea"]);
    expect(entries[0].referenceRange).toBe("60-180");
  });

  it("builds readable content for a rows-only block and falls back to content without rows", () => {
    const [rowsOnly] = normalizeStructuredFindings([
      { title: "Haematology", rows: [{ label: "PCV", value: "38%", referenceRange: "32–52%" }] },
    ]);
    expect(rowsOnly.content).toBe("PCV: 38% (32–52%)");
    expect(rowsOnly.id).toBe("haematology");

    const [textOnly] = normalizeStructuredFindings([{ title: "Urinalysis", content: "SG 1.030" }]);
    expect(textOnly.rows).toBeUndefined();
    expect(structuredFindingText(textOnly)).toBe("SG 1.030");
    expect(structuredFindingEntries([textOnly]).map((entry) => entry.label)).toEqual(["SG"]);

    // A block with neither rows nor text is not stored, and malformed rows are cleaned.
    expect(withStructuredFindings({}, [{ id: "empty", title: "Empty", content: "" }])).toEqual({});
    const [mixed] = normalizeStructuredFindings([
      { title: "Biochemistry", rows: [null, { label: "", value: "" }, { label: "Glucose", value: "5.1", status: "high" }] },
    ]);
    expect(mixed.rows).toEqual([{ label: "Glucose", value: "5.1" }]);
  });

  it("matches bundles and aliases deterministically", () => {
    const blocks: StructuredFindingBlock[] = [
      { id: "haematology", title: "Haematology (CBC)", content: "WBC 9.8" },
      { id: "biochemistry", title: "Biochemistry", content: "Creatinine 210" },
      { id: "fwec", title: "Faecal worm egg count", content: "0 epg" },
    ];

    expect(matchStructuredFindings(blocks, "can I have the bloodwork?").map((b) => b.id)).toEqual([
      "haematology",
      "biochemistry",
    ]);
    expect(matchStructuredFindings(blocks, "FWEC please").map((b) => b.id)).toEqual(["fwec"]);
    expect(matchStructuredFindings(blocks, "fecal egg count").map((b) => b.id)).toEqual(["fwec"]);
  });
});
