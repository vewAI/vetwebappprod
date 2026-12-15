"use client";

import React, { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { extractFindingsEntries, type ExamWarning } from "@/features/cases/utils/physicalExamFindings";
import { normalizeResultRowLabelAndValue } from "@/features/live/utils/resultPanelGrouping";

export function PhysicalExamPreview({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const warnings: ExamWarning[] = [];
  const rows = open ? extractFindingsEntries(text, warnings).map(({ label, value }) =>
    normalizeResultRowLabelAndValue(value ? label : "Physical examination", value || label, "physical")
  ).filter(row => row !== null) : [];

  return (
    <div className="mt-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" aria-expanded={open}
          aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? "Hide Preview" : "Preview Results"}
        </Button>
        <span className="text-muted-foreground">One per line, e.g. <code>- Heart rate: 48 bpm</code></span>
      </div>
      <div id={id} hidden={!open} className="mt-2 max-h-72 overflow-auto rounded-md border">
        {warnings.length > 0 && (
          <ul className="space-y-1 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            {warnings.map(({ line, message }) => <li key={line + message}>Line {line} — {message}</li>)}
          </ul>
        )}
        {rows.length ? (
          <table className="w-full table-fixed text-left">
            <caption className="sr-only">Authored physical examination results</caption>
            <thead className="bg-muted">
              <tr><th className="w-1/3 p-2" scope="col">Parameter</th><th className="p-2" scope="col">Result</th></tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-t align-top break-words">
                  <th className="p-2 font-medium" scope="row">{row.label}</th>
                  <td className="p-2">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="p-3">Enter physical examination findings to preview them here.</p>}
      </div>
    </div>
  );
}
