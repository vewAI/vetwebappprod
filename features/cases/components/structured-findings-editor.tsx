"use client";

import React, { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ResultMediaPicker, type ResultLibrary } from "./result-media-picker";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  computeFindingStatus,
  formatFindingRow,
  hasFindingContent,
  matchStructuredFindings,
  parseDiagnosticFindingsText,
  serializeStructuredFindingsToText,
  slugifyFindingId,
  statusFromFindingRows,
  structuredFindingText,
  type StructuredFindingBlock,
  type StructuredFindingRow,
} from "@/features/cases/models/structuredFindings";
import { stripInitialQualifierForStudent } from "@/features/live/utils/resultPanelGrouping";

export type StructuredFindingStageOption = {
  index: number;
  title: string;
};

type StructuredFindingsEditorProps = {
  library?: ResultLibrary;
  blocks: StructuredFindingBlock[];
  onChange: (blocks: StructuredFindingBlock[]) => void;
  /** Legacy concatenated text, shown in the split panel as a starting point. */
  legacyText?: string;
  /** Optional list of case stages to allow optional stage-gating of serial/repeat tests. */
  stages?: readonly StructuredFindingStageOption[];
  readOnly?: boolean;
  /** Optional callback to unlock Edit mode on read-only pages (e.g. /case-viewer) when clicking Add. */
  onRequestEdit?: () => void;
  label?: string;
  help?: string;
  helpId?: string;
  badge?: React.ReactNode;
  /** Optional action to extract clean per-test cards directly from the case record. */
  onAutoImport?: () => void;
  autoImportLoading?: boolean;
  autoImportDisabled?: boolean;
  autoImportMessage?: string | null;
  autoImportError?: string | null;
};

/**
 * Per-test chunk editor for `cases.settings.structured_findings`.
 * Each card is one diagnostic test so the live nurse can release only the
 * test the student asked for.
 */
export function StructuredFindingsEditor({
  blocks,
  onChange,
  library,
  legacyText = "",
  stages = [],
  readOnly = false,
  onRequestEdit,
  label = "Lab & Diagnostic Results (Answer Key)",
  help,
  helpId,
  badge,
  onAutoImport,
  autoImportLoading = false,
  autoImportDisabled = false,
  autoImportMessage = null,
  autoImportError = null,
}: StructuredFindingsEditorProps) {
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitText, setSplitText] = useState("");
  const pendingFocusIndexRef = useRef<number | null>(null);

  const draftBlocks = Array.isArray(blocks) ? blocks : [];

  useEffect(() => {
    const targetIdx = pendingFocusIndexRef.current;
    if (targetIdx === null) return;
    pendingFocusIndexRef.current = null;
    const input = document.getElementById(`finding-title-${targetIdx}`);
    if (input instanceof HTMLElement) {
      if (typeof input.scrollIntoView === "function") {
        input.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      input.focus();
    }
  }, [draftBlocks.length]);

  const update = (index: number, patch: Partial<StructuredFindingBlock>) => {
    const next = draftBlocks.map((block, i) => (i === index ? { ...block, ...patch } : block));
    onChange(next);
  };

  const updateTitle = (index: number, nextTitle: string) => {
    const current = draftBlocks[index];
    if (!current) return;
    const currentSlug = current.title.trim() ? slugifyFindingId(current.title) : "";
    const shouldSyncId =
      !current.id ||
      /^test_\d+$/i.test(current.id) ||
      current.id === "diagnostic_results" ||
      current.id === currentSlug;
    const nextId = shouldSyncId
      ? nextTitle.trim()
        ? slugifyFindingId(nextTitle)
        : ""
      : current.id;
    update(index, { title: nextTitle, id: nextId });
  };

  const remove = (index: number) => {
    if (readOnly && onRequestEdit) {
      onRequestEdit();
    }
    onChange(draftBlocks.filter((_, i) => i !== index));
  };

  const add = () => {
    if (readOnly && onRequestEdit) {
      onRequestEdit();
    }
    pendingFocusIndexRef.current = draftBlocks.length;
    onChange([...draftBlocks, { id: "", title: "", content: "" }]);
  };

  const canModifyBoxes = !readOnly || Boolean(onRequestEdit);

  /**
   * Writes rows back and keeps `content` in step, so a legacy reader shows the
   * reviewed values and the live panel (which reads rows first) cannot drift.
   */
  const applyRows = (index: number, rows: StructuredFindingRow[]) => {
    const block = draftBlocks[index];
    if (!block) return;
    // Imported tables can include independent prose. Replace only the old
    // table/row text, including when the final row is removed.
    const previous = block.rows ?? [];
    const formatted = new Set(previous.map(formatFindingRow));
    const labels = new Set(previous.map(row => row.label.trim().toLowerCase()));
    const narrative = block.content.split(/\r?\n/).filter(line => {
      const clean = line.trim().replace(/^[•·*-]\s*/, "");
      if (formatted.has(clean)) return false;
      if (/^[|\s:-]+$/.test(clean) && clean.includes("|")) return false;
      const [first, second] = clean.replace(/^\|\s*/, "").split(/[:\t|]/);
      if (second === undefined) return true;
      const name = first.trim().toLowerCase();
      if (labels.has(name) || labels.has(name + " min")) return false;
      return !/^(?:parameters?|analytes?|tests?|items?|measurements?|time|duration)$/i.test(name)
        || !/[\t|]/.test(line);
    }).join("\n").trim();
    const table = structuredFindingText({ content: "", rows });
    update(index, {
      content: [table, narrative].filter(Boolean).join("\n"),
      rows: rows.length ? rows : undefined,
      status: rows.length ? statusFromFindingRows(rows) : undefined,
    });
  };

  const updateRow = (index: number, rowIndex: number, patch: Partial<StructuredFindingRow>) => {
    const rows = (draftBlocks[index]?.rows ?? []).map((row, i) => {
      if (i !== rowIndex) return row;
      const next = { ...row, ...patch };
      return { ...next, status: computeFindingStatus(next.value, next.referenceRange) };
    });
    applyRows(index, rows);
  };

  const removeRow = (index: number, rowIndex: number) => {
    applyRows(
      index,
      (draftBlocks[index]?.rows ?? []).filter((_, i) => i !== rowIndex),
    );
  };

  const addRow = (index: number) => {
    applyRows(index, [...(draftBlocks[index]?.rows ?? []), { label: "New value", value: "" }]);
  };

  const canReplaceCards = () => !draftBlocks.some(block => block.mediaIds?.length) ||
    window.confirm("Replacing all test cards will unlink their images and videos. The files will stay in the Media Library. Continue?");

  const split = (text: string) => {
    const parsed = parseDiagnosticFindingsText(text);
    if (parsed.length === 0 || !canReplaceCards()) return;
    onChange(parsed);
    setSplitOpen(false);
  };

  const splitPreview = splitOpen
    ? parseDiagnosticFindingsText(splitText || legacyText).length
    : 0;

  return (
    <fieldset disabled={library?.uploading} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block font-medium" htmlFor="structured-findings-first-title">
          {label}
          {badge}
        </label>
        {canModifyBoxes && (
          <div className="flex flex-wrap gap-2">
            {!readOnly && onAutoImport && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => { if (canReplaceCards()) onAutoImport(); }}
                disabled={autoImportDisabled || autoImportLoading}
              >
                {autoImportLoading ? "Importing..." : "Import from Case Record"}
              </Button>
            )}
            {!readOnly && (
              <Button type="button" size="sm" variant="outline" onClick={() => setSplitOpen((prev) => !prev)}>
                {splitOpen ? "Close splitter" : "Split from pasted text"}
              </Button>
            )}
            <Button type="button" size="sm" onClick={add}>
              + Add Test Result
            </Button>
          </div>
        )}
      </div>
      {autoImportError ? <p className="text-sm text-red-600">{autoImportError}</p> : null}
      {autoImportMessage ? <p className="text-sm text-emerald-700 dark:text-emerald-400">{autoImportMessage}</p> : null}

      {!readOnly && splitOpen && (
        <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
          <p className="text-xs text-muted-foreground">
            Paste the lab or imaging results. Each recognised test heading becomes its own card.
          </p>
          <Textarea
            value={splitText}
            onChange={(e) => setSplitText(e.target.value)}
            rows={6}
            placeholder={legacyText || "Haematology (CBC)\nWBC 9.8 x10^9/L (5.5-12.5)\n\nBiochemistry\nCreatinine 210 umol/L (60-180)"}
            className="w-full"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" onClick={() => split(splitText)} disabled={!splitText.trim()}>
              Split into test cards
            </Button>
            {legacyText.trim() && (
              <Button type="button" size="sm" variant="outline" onClick={() => split(legacyText)}>
                Split current saved text
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              {splitPreview > 0 ? `${splitPreview} test card(s) detected.` : "No test heading detected yet."}
            </span>
          </div>
        </div>
      )}

      {draftBlocks.length === 0 && (
        <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
          No test chunks yet. Add one per test (for example Haematology, Biochemistry, Baermann Test, Abdominal Ultrasound) so the
          nurse releases only what the student requests.
        </p>
      )}

      {library && !readOnly && draftBlocks.length > 0 && (
        <p className="text-xs text-muted-foreground">
          For repeat tests, use separate headings such as “Initial endoscopy” and “Endoscopy #2”.
          Attach each file to its own test and set the earliest stage for the repeat.
        </p>
      )}
      {draftBlocks.map((block, index) => {
        const studentFacingTitle = block.title.trim()
          ? stripInitialQualifierForStudent(block.title)
          : "";
        const hidesInitialSpoiler =
          Boolean(studentFacingTitle) && studentFacingTitle !== block.title.trim();
        const showStageSelect = stages.length > 0 || block.availableFromStage !== undefined;
        return (
        <div key={index} className="space-y-2 rounded-lg border border-border bg-card p-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[200px] flex-1">
              <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor={`finding-title-${index}`}>
                Test heading
              </label>
              <Input
                id={`finding-title-${index}`}
                value={block.title}
                readOnly={readOnly}
                placeholder="e.g. Baermann Test, Haematology (CBC), Initial nasopharyngeal swab"
                onChange={(e) => updateTitle(index, e.target.value)}
              />
            </div>
            {showStageSelect && (
              <div className="w-full sm:w-56">
                <label
                  className="mb-1 block text-xs font-medium text-muted-foreground"
                  htmlFor={`finding-stage-${index}`}
                >
                  Available from stage (optional)
                </label>
                <select
                  id={`finding-stage-${index}`}
                  value={block.availableFromStage !== undefined ? String(block.availableFromStage) : ""}
                  disabled={readOnly}
                  onChange={(e) => {
                    const raw = e.target.value;
                    update(index, {
                      availableFromStage: raw === "" ? undefined : Math.max(0, Number(raw)),
                    });
                  }}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="">Any diagnostic stage (default)</option>
                  {stages.map((st) => (
                    <option key={st.index} value={String(st.index)}>
                      Stage {st.index + 1}: {st.title}
                    </option>
                  ))}
                  {block.availableFromStage !== undefined &&
                    !stages.some((st) => st.index === block.availableFromStage) && (
                      <option value={String(block.availableFromStage)}>
                        Stage {block.availableFromStage + 1}
                      </option>
                    )}
                </select>
              </div>
            )}
            {canModifyBoxes && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Remove test ${block.title.trim() || index + 1}`}
                className="text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:border-red-800 dark:hover:bg-red-950/40"
                onClick={() => remove(index)}
              >
                Remove
              </Button>
            )}
          </div>
          {hidesInitialSpoiler && (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
              Student-facing label: <strong>{studentFacingTitle}</strong> (“Initial” / “First” / “Baseline” is hidden from students).
            </p>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor={`finding-content-${index}`}>
              Results content
            </label>
            <Textarea
              id={`finding-content-${index}`}
              value={block.content}
              readOnly={readOnly}
              rows={5}
              placeholder="WBC 9.8 x10^9/L (5.5-12.5)&#10;Creatinine 210 umol/L (60-180)"
              onChange={(e) =>
                // Edited text replaces the stored rows so the two never disagree.
                update(index, { content: e.target.value, rows: undefined })
              }
              className="w-full"
            />
          </div>
          {block.rows && block.rows.length > 0 ? (
            <div className="rounded-md border border-border bg-muted/30 p-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Structured rows ({block.rows.length})
                  {block.compartment ? ` — compartment: ${block.compartment}` : ""}
                  {block.status ? ` — status: ${block.status}` : ""}
                </p>
                {!readOnly && (
                  <Button type="button" size="sm" variant="outline" onClick={() => addRow(index)}>
                    + Add row
                  </Button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-xs">
                  <thead>
                    <tr className="text-left text-[11px] font-medium text-foreground/70">
                      <th className="pb-1 pr-2 font-medium">Test / label</th>
                      <th className="pb-1 pr-2 font-medium">Value</th>
                      <th className="pb-1 pr-2 font-medium">Reference range</th>
                      <th className="pb-1 pr-2 font-medium">Status</th>
                      {!readOnly && (
                        <th className="pb-1 font-medium">
                          <span className="sr-only">Remove row</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={`${block.id}-row-${rowIndex}`} className="align-top">
                        <td className="py-0.5 pr-2">
                          <Input
                            value={row.label}
                            readOnly={readOnly}
                            aria-label={`Row ${rowIndex + 1} label in ${block.title || "this test"}`}
                            onChange={(e) => updateRow(index, rowIndex, { label: e.target.value })}
                            className="h-8 text-xs"
                          />
                        </td>
                        <td className="py-0.5 pr-2">
                          <Input
                            value={row.value}
                            readOnly={readOnly}
                            aria-label={`Row ${rowIndex + 1} value in ${block.title || "this test"}`}
                            onChange={(e) => updateRow(index, rowIndex, { value: e.target.value })}
                            className="h-8 text-xs"
                          />
                        </td>
                        <td className="py-0.5 pr-2">
                          <Input
                            value={row.referenceRange ?? ""}
                            readOnly={readOnly}
                            aria-label={`Row ${rowIndex + 1} reference range in ${block.title || "this test"}`}
                            onChange={(e) =>
                              updateRow(index, rowIndex, {
                                referenceRange: e.target.value.trim() ? e.target.value : undefined,
                              })
                            }
                            className="h-8 text-xs"
                          />
                        </td>
                        <td className="py-1.5 pr-2 text-muted-foreground">{row.status ?? "—"}</td>
                        {!readOnly && (
                          <td className="py-0.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              aria-label={`Remove row ${rowIndex + 1} from ${block.title || "this test"}`}
                              onClick={() => removeRow(index, rowIndex)}
                            >
                              ×
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {readOnly
                  ? "The live panel reads these values first."
                  : "Check these values before you save; the live panel reads them first. Editing the text clears them."}
              </p>
            </div>
          ) : null}
          {library && (
            <ResultMediaPicker library={library} title={block.title} ids={block.mediaIds ?? []}
              readOnly={readOnly} onLink={mediaIds => update(index, { mediaIds })} />
          )}
          {hasFindingContent(block) ? (
            <p className="text-[11px] text-muted-foreground">
              Stored as{" "}
              <code>
                {block.id || (block.title.trim() ? slugifyFindingId(block.title) : "(set test heading above)")}
              </code>{" "}
              — only this card is released when the student asks for “{block.title.trim() || "this test"}”
              {block.availableFromStage !== undefined
                ? ` (from Stage ${block.availableFromStage + 1} onwards)`
                : ""}
              .
            </p>
          ) : null}
        </div>
        );
      })}

      {canModifyBoxes && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="button" size="sm" onClick={add} className="w-full sm:w-auto">
            + Add another test
          </Button>
          {readOnly && (
            <span className="text-xs text-muted-foreground">
              Unlocks edit mode so you can add and save a new test box.
            </span>
          )}
        </div>
      )}

      {help && (
        <p id={helpId} className="mt-1 text-sm text-muted-foreground">
          {help}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Read-only variant used where the case form expects plain text.
 * Keeps a readable serialized version available for legacy readers.
 */
export function StructuredFindingsSummary({ blocks }: { blocks: StructuredFindingBlock[] }) {
  const text = serializeStructuredFindingsToText(blocks);
  if (!text) return null;
  return <pre className="whitespace-pre-wrap break-words text-sm">{text}</pre>;
}

/** Convenience helper for panels that need to preview what a request would release. */
export function previewStructuredRelease(blocks: StructuredFindingBlock[], requestText: string): string {
  const matched = matchStructuredFindings(blocks, requestText);
  return serializeStructuredFindingsToText(matched);
}
