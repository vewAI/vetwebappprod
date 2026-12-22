import { type StructuredFindingBlock, type StructuredFindingRow, findingNarrative, structuredFindingText, statusFromFindingRows } from "../models/structuredFindings";
import {
  expandLeukogram, extractUnitFromRange, findMatchingReferenceEntry, parseAuthorLabDirectives,
  reconcileWbcWithDifferential, resolveBloodDirective, simulateRelativeValueFromRange,
  type NurseReferenceProfile, type AuthorLabOverride,
} from "@/features/live/services/normalRangeSimulator";
import { detectUnitFamily, evaluateAbnormalFlag, splitInlineReferenceRange } from "@/features/live/utils/resultPanelGrouping";
import { getDefaultBundledTests, normalizeBundleKey } from "@/features/personas/utils/bundledTests";

type Direction = NonNullable<AuthorLabOverride["direction"]>;
export type Proposal = StructuredFindingRow & {
  direction?: Direction;
  fixed?: boolean;
  line?: number;
  prefix?: string;
};
export type Draft = { rows: Proposal[]; errors: string[]; skipped: string[] };

export function bloodPanel(title: string) {
  const cbc = /\b(?:ha?ematology|cbc|complete blood count|ha?emogram)\b/i.test(title);
  const chemistry = /\b(?:biochem\w*|(?:serum )?chemistry|metabolic panel)\b/i.test(title);
  if (cbc === chemistry || /\b(?:urine|fluid|cytology|wash|BALF?)\b/i.test(title)) return;
  return cbc ? "haematology" : "biochemistry";
}

const wbc = /^(?:wbc\b|white (?:blood )?cell|total leu[ck]ocyte)/i;
const normal = /^(?:wnl|normal|within (?:the )?(?:normal|reference|selected) (?:range|interval|limits?))\.?$/i;
const qualitativeOnly = /\b(?:qualitative(?:ly)? only|report only|do not (?:generate|assign)|no (?:numerical|numeric) values)\b/i;

export function prepareBlood(block: StructuredFindingBlock, nurse: NurseReferenceProfile, seed: string, complete: boolean): Draft {
  const ranges = nurse.labReferenceRanges;
  const panel = bloodPanel(block.title);
  const text = block.rows?.length ? findingNarrative(block) : block.content;
  const errors: string[] = [], skipped: string[] = [];
  const rows = new Map<string, Proposal>();
  if (!panel || !ranges || !Object.keys(ranges).length) return { rows: [], errors: ["Check the panel title and species nurse reference intervals."], skipped };
  if (qualitativeOnly.test(text)) return { rows: [], errors: ["This report specifies qualitative results only. Keep the report as written."], skipped };

  function add(row: Proposal) {
    const key = (findMatchingReferenceEntry(row.label, ranges)?.label ?? row.label).toLowerCase();
    if (rows.has(key)) errors.push("Check duplicate instructions for " + row.label);
    else rows.set(key, row);
  }

  const sources = [...(block.rows ?? []), ...text.split(/\r?\n|;/).map(line => {
    const clean = line.replace(/^\s*[-*•]\s*/, "").trim();
    const pair = clean.match(/^([^:]+):\s*(.+)$/);
    return pair ? { label: pair[1].trim(), ...splitInlineReferenceRange(pair[2]) } : { label: "", value: clean };
  })];
  for (const source of sources) {
    const { label, value, referenceRange } = source;
    const line = label ? label + ": " + value : value;
    if (!line.trim()) continue;
    if (/^(?:all )?(?:other|remaining) (?:biochemistry|ha?ematology|parameters|results|values)$/i.test(label)
        && (normal.test(value) || /^unremarkable\.?$/i.test(value))) {
      if (!complete) errors.push("Choose the complete panel to include the other normal results.");
      continue;
    }
    if (normal.test(value) && /\s+and\s+/i.test(label)) {
      for (const name of label.split(/\s+and\s+/i)) {
        const interval = findMatchingReferenceEntry(name, ranges)?.range;
        if (!interval) errors.push("Missing interval for " + name);
        else add({ label: name, referenceRange: interval, direction: "normal",
          value: simulateRelativeValueFromRange(interval, "normal", seed + name) });
      }
      continue;
    }
    const ref = label ? findMatchingReferenceEntry(label, ranges) : null;
    const range = referenceRange || ref?.range;
    const directive = resolveBloodDirective(value, range, seed + label);
    if (label && directive && range && !bloodPanel(label)) {
      add({ label, value: directive, referenceRange: range, direction: normal.test(value) ? "normal" : "above", fixed: !normal.test(value) });
      continue;
    }
    if (label && /^[<>≤≥~≈]?\s*\d/.test(value) && !/%\s*(?:above|higher|below)/i.test(value)) {
      const unit = extractUnitFromRange(range);
      const measured = unit && /^\d+(?:\.\d+)?$/.test(value) ? value + " " + unit : value;
      add({ label, value: measured, referenceRange: range });
      continue;
    }
    if (/^(?:(?:generate|simulate|populate)\s+)?(?:(?:all|other|remaining|rest|the|of|values?|results?|parameters?|analytes?|are|as|to|be)\s+)*(?:normal|wnl|within (?:the )?(?:normal|reference|selected) (?:interval|range|limits?))\.?$/i.test(line)) {
      if (!complete) errors.push("Choose the complete panel to generate unspecified normal results.");
      continue;
    }
    for (const statement of expandLeukogram(line)) {
      const parsed = parseAuthorLabDirectives({ text: statement, labReferenceRanges: ranges, caseId: seed });
      if (!parsed.length) errors.push("Check wording or reference interval — " + statement);
      for (const item of parsed) {
        add({ label: item.label, value: item.value, referenceRange: item.referenceRange, direction: item.direction,
          fixed: /%|percent/i.test(statement) });
      }
    }
  }
  if (complete) {
    const bundles = nurse.bundledTests && Object.keys(nurse.bundledTests).length ? nurse.bundledTests : getDefaultBundledTests();
    const tests = Object.entries(bundles).filter(([name]) => normalizeBundleKey(name) === panel).flatMap(([, tests]) => tests);
    if (!tests.length) errors.push("The species nurse has no tests configured in this bundle.");
    for (const name of tests) {
      const ref = findMatchingReferenceEntry(name, ranges);
      if (!ref || !/\d/.test(ref.range)) { skipped.push(name); continue; }
      if (rows.has(ref.label.toLowerCase())) continue;
      if (/ha?ematocrit|^hct$/i.test(ref.label) && rows.has("pcv")) continue;
      add({ label: ref.label, referenceRange: ref.range, direction: "normal",
        value: simulateRelativeValueFromRange(ref.range, "normal", seed + ref.label) });
    }
  }
  return { rows: [...rows.values()], errors, skipped };
}

// Reuse the same differential calculation as the live service. A supplied
// total is immutable until the educator edits it in the preview.
export function checkResults(input: Proposal[]) {
  const rows = input.map(r => ({ ...r }));
  const errors: string[] = [];
  const total = rows.find(r => wbc.test(r.label));
  if (total) {
    const items = rows.map(r => ({ ...r, key: r.label, source: "diagnostic" as const, simulated: r === total }));
    const result = items[rows.indexOf(total)];
    reconcileWbcWithDifferential(items);
    if (result.value !== total.value) {
      const fullDifferential = ["neutrophil", "lymphocyte", "monocyte", "eosinophil"].every(name =>
        rows.some(r => r.label.toLowerCase().startsWith(name)));
      const sum = Number.parseFloat(result.value);
      const count = Number.parseFloat(total.value);
      if (fullDifferential && total.direction && !total.fixed) total.value = result.value;
      else if (sum > count || (fullDifferential && sum !== count))
        errors.push("Absolute differential counts sum to " + result.value + ". Check the WBC and individual counts.");
    }
  }
  for (const r of rows) {
    const flag = evaluateAbnormalFlag(r.value, r.referenceRange);
    const expected = r.direction?.endsWith("above") ? "high" : r.direction?.endsWith("below") ? "low" : r.direction;
    const numeric = r.value.trim().match(/^[<>≤≥~≈]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(.*)$/);
    const unit = extractUnitFromRange(r.referenceRange);
    if (!numeric || !r.referenceRange || !/^(?:[<>≤≥]\s*\d|[+-]?\d+(?:\.\d+)?\s*(?:[–—-]|to)\s*[+-]?\d)/i.test(r.referenceRange))
      errors.push(r.label + " needs a numerical result and reference interval.");
    else if (/^[.,\d–—-]/.test(numeric[1]) || (unit && numeric[1] !== unit &&
        (!detectUnitFamily(unit) || detectUnitFamily(numeric[1]) !== detectUnitFamily(unit))))
      errors.push("Check the number and units for " + r.label + " (" + unit + ").");
    else if (expected && flag !== expected) errors.push(r.label + " must be " + expected + " for this case.");
    r.status = flag === "normal" ? "normal" : "abnormal";
    r.abnormalFlag = r.status === "abnormal";
  }
  return { rows, errors };
}

export function reviewedResults(proposals: Proposal[]): Partial<StructuredFindingBlock> {
  const rows = proposals.map(({ label, value, referenceRange, status, abnormalFlag }) =>
    ({ label, value, referenceRange, status, abnormalFlag }));
  return { rows, content: structuredFindingText({ rows, content: "" }), reviewed: true, status: statusFromFindingRows(rows) };
}

export function prepareExam(text: string, nurse: NurseReferenceProfile, seed: string): Draft {
  const rows: Proposal[] = [], skipped: string[] = [];
  const aliases: Record<string, string> = { hr: "heart rate", rr: "respiratory rate", crt: "capillary refill time", "rectal temperature": "temperature" };
  text.split("\n").forEach((line, index) => {
    const pair = line.match(/^(\s*[-*•]?\s*([^:]+):\s*)(.+)$/);
    if (!pair || !normal.test(pair[3].trim())) return;
    const label = pair[2].trim();
    const key = aliases[label.toLowerCase()] || label.toLowerCase();
    const range = Object.entries(nurse.vitalReferenceRanges ?? {}).find(([name]) => name.toLowerCase() === key)?.[1];
    if (!range || !extractUnitFromRange(range) || /scale|ideal/i.test(range)) { skipped.push(label); return; }
    rows.push({ line: index, prefix: pair[1], label, referenceRange: range, direction: "normal",
      value: simulateRelativeValueFromRange(range, "normal", seed + label) });
  });
  return { rows, skipped, errors: rows.length ? [] : ["Use a line such as “- Heart rate: normal” with a matching numerical nurse interval. Other findings stay as written."] };
}

export function applyExam(text: string, rows: Proposal[]) {
  const lines = text.split("\n");
  for (const row of rows) if (row.line !== undefined) lines[row.line] = row.prefix + row.value;
  return lines.join("\n");
}
