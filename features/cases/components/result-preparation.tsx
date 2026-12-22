"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { StructuredFindingBlock } from "../models/structuredFindings";
import { evaluateAbnormalFlag } from "@/features/live/utils/resultPanelGrouping";
import { simulateRelativeValueFromRange, type NurseReferenceProfile } from "@/features/live/services/normalRangeSimulator";
import {
  applyExam, bloodPanel, checkResults, prepareBlood, prepareExam, reviewedResults, type Draft,
} from "../services/resultPreparation";

type Props = { nurse?: NurseReferenceProfile | null } & (
  | { block: StructuredFindingBlock; onApply: (patch: Partial<StructuredFindingBlock>) => void }
  | { text: string; onApply: (text: string) => void }
);

export function ResultPreparation(props: Extract<Props, { block: StructuredFindingBlock }>): React.ReactNode;
export function ResultPreparation(props: Extract<Props, { text: string }>): React.ReactNode;
export function ResultPreparation(props: Props) {
  const block = "block" in props ? props.block : null;
  if (block && !bloodPanel(block.title)) return null;
  const source = "text" in props ? props.text : props.block;
  if (!source) return null;
  // Discard an open preview if the author changes the source or switches specimens.
  return <Preview key={JSON.stringify([source, props.nurse?.speciesKey])} {...props} />;
}

function Preview(props: Props) {
  const { nurse } = props;
  const [draft, setDraft] = useState<Draft>();
  const [complete, setComplete] = useState(false);
  const block = "block" in props ? props.block : null;
  const generate = (fill: boolean) => {
    const seed = crypto.randomUUID();
    setComplete(fill);
    const next = "block" in props
      ? prepareBlood(props.block, nurse ?? {}, seed, fill)
      : prepareExam(props.text, nurse ?? {}, seed);
    // Changing the bundle option must not undo corrections already made.
    if (draft) next.rows = next.rows.map(row => draft.rows.find(prev => prev.label === row.label) ?? row);
    setDraft(next);
  };

  if (!draft) return <div className="flex flex-wrap items-center gap-2 text-xs">
    {block?.reviewed && <span className="font-medium text-emerald-700">Reviewed specimen · saved rows only</span>}
    <Button type="button" size="sm" variant="outline" onClick={() => generate(false)}>Generate and validate results</Button>
  </div>;

  const checked = checkResults(draft.rows);
  const errors = [...draft.errors, ...checked.errors];
  const change = (index: number, value: string) => {
    setDraft({ ...draft, rows: draft.rows.map((r, i) => i === index ? { ...r, value, fixed: true } : r) });
  };
  return <section className="my-2 space-y-3 rounded-lg border border-teal-600/50 bg-background p-3 text-sm" aria-label="Result preview">
    <div className="font-semibold">Review proposed results · {nurse?.speciesKey || "Check species nurse"}</div>
    <p className="text-xs">Check the values, units and intervals before applying. Save the case or stage to keep them.</p>
    {block && <label className="flex items-center gap-2">
      <input type="checkbox" checked={complete} onChange={e => generate(e.target.checked)} />
      Complete the {bloodPanel(block.title)} bundle with normal values for unspecified tests
    </label>}
    {draft.skipped.length > 0 && <p className="text-amber-700">No usable interval. Left unchanged or omitted — {draft.skipped.join(", ")}</p>}
    {checked.rows.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-xs">
      <thead><tr><th>Test</th><th>Result</th><th>Reference interval</th><th>Check</th><th>Source</th></tr></thead>
      <tbody>{checked.rows.map((row, i) => {
        const flag = evaluateAbnormalFlag(row.value, row.referenceRange);
        const derived = row.value !== draft.rows[i].value;
        return <tr key={i} className="border-t">
          <th className="pr-2" scope="row">{row.label}</th>
          <td className="p-1"><Input className="min-w-36" aria-label={"Proposed " + row.label} value={row.value}
            onChange={e => change(i, e.target.value)} /></td>
          <td className="px-2">{row.referenceRange || "Missing"}</td>
          <td className={flag === "normal" ? "" : "font-semibold text-orange-700 dark:text-orange-300"}>{flag}</td>
          <td>{derived ? "Calculated total" : !row.direction ? "Authored" : row.fixed ? "Specified" :
            <Button type="button" size="sm" variant="ghost" aria-label={"Regenerate " + row.label} onClick={() => {
              const value = simulateRelativeValueFromRange(row.referenceRange!, row.direction!, crypto.randomUUID());
              setDraft({ ...draft, rows: draft.rows.map((r, j) => i === j ? { ...r, value } : r) });
            }}>Regenerate</Button>}</td>
        </tr>;
      })}</tbody>
    </table></div>}
    {errors.length > 0 && <ul role="alert" className="list-inside list-disc text-destructive">{errors.map((error, i) => <li key={i}>{error}</li>)}</ul>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" disabled={!!errors.length || !checked.rows.length} onClick={() => {
        if ("block" in props) props.onApply(reviewedResults(checked.rows));
        else props.onApply(applyExam(props.text, checked.rows));
        setDraft(undefined);
      }}>Apply reviewed results</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setDraft(undefined)}>Cancel</Button>
    </div>
  </section>;
}

// Each outcome already has its own text field. Only replace the selected
// heading's body, preserving other panels and the author's surrounding text.
export function RepeatTestPreparation({ text, nurse, onApply }: {
  text: string; nurse?: NurseReferenceProfile | null; onApply: (value: string) => void;
}) {
  const sections = text.split(/(?=^(?:ha?ematology|cbc|biochemistry|chemistry)[ \t]*:?[ \t]*$)/im);
  return <>{sections.map((section, i) => {
    const [title, ...lines] = section.split("\n");
    if (!bloodPanel(title) || !lines.length) return null;
    return <div key={i} className="mt-1 text-xs">{title}
      <ResultPreparation nurse={nurse} block={{ id: String(i), title, content: lines.join("\n") }}
        onApply={patch => onApply(sections.map((part, j) => j === i ? title + "\n" + patch.content + "\n" : part).join(""))} />
    </div>;
  })}</>;
}
