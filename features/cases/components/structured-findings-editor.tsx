"use client";

import React, { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  createEmptyFindingBlock,
  formatFindingRow,
  matchStructuredFindings,
  normalizeStructuredFindings,
  parseDiagnosticFindingsText,
  serializeStructuredFindingsToText,
  structuredFindingText,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";

type StructuredFindingsEditorProps = {
  blocks: StructuredFindingBlock[];
  onChange: (blocks: StructuredFindingBlock[]) => void;
  /** Legacy concatenated text, shown in the split panel as a starting point. */
  legacyText?: string;
  readOnly?: boolean;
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
  legacyText = "",
  readOnly = false,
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

  const cleanBlocks = useMemo(() => normalizeStructuredFindings(blocks), [blocks]);

  const update = (index: number, patch: Partial<StructuredFindingBlock>) => {
    const next = cleanBlocks.map((block, i) => (i === index ? { ...block, ...patch } : block));
    onChange(next);
  };

  const remove = (index: number) => {
    onChange(cleanBlocks.filter((_, i) => i !== index));
  };

  const add = () => {
    onChange([...cleanBlocks, createEmptyFindingBlock(cleanBlocks.length + 1)]);
  };

  const split = (text: string) => {
    const parsed = parseDiagnosticFindingsText(text);
    if (parsed.length === 0) return;
    onChange(parsed);
    setSplitOpen(false);
  };

  const splitPreview = splitOpen
    ? parseDiagnosticFindingsText(splitText || legacyText).length
    : 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block font-medium" htmlFor="structured-findings-first-title">
          {label}
          {badge}
        </label>
        {!readOnly && (
          <div className="flex flex-wrap gap-2">
            {onAutoImport && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onAutoImport}
                disabled={autoImportDisabled || autoImportLoading}
              >
                {autoImportLoading ? "Importing..." : "Import from Case Record"}
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => setSplitOpen((prev) => !prev)}>
              {splitOpen ? "Close splitter" : "Split from pasted text"}
            </Button>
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

      {cleanBlocks.length === 0 && (
        <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
          No test chunks yet. Add one per test (for example Haematology, Biochemistry, Abdominal Ultrasound) so the
          nurse releases only what the student requests.
        </p>
      )}

      {cleanBlocks.map((block, index) => (
        <div key={`${block.id}-${index}`} className="space-y-2 rounded-lg border border-border bg-card p-3">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor={`finding-title-${index}`}>
                Test heading
              </label>
              <Input
                id={`finding-title-${index}`}
                value={block.title}
                readOnly={readOnly}
                placeholder="Haematology (CBC)"
                onChange={(e) => update(index, { title: e.target.value })}
              />
            </div>
            {!readOnly && (
              <Button type="button" size="sm" variant="outline" onClick={() => remove(index)}>
                Remove
              </Button>
            )}
          </div>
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
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                Structured rows ({block.rows.length})
                {block.compartment ? ` — compartment: ${block.compartment}` : ""}
                {block.status ? ` — status: ${block.status}` : ""}
              </p>
              <ul className="space-y-0.5 text-xs">
                {block.rows.map((row, rowIndex) => (
                  <li key={`${block.id}-row-${rowIndex}`} className="flex flex-wrap gap-2">
                    <span>{formatFindingRow(row)}</span>
                    {row.status ? (
                      <span className="text-muted-foreground">[{row.status}]</span>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-[11px] text-muted-foreground">
                The live panel reads these rows first. Editing the text clears them.
              </p>
            </div>
          ) : null}
          {structuredFindingText(block) ? (
            <p className="text-[11px] text-muted-foreground">
              Stored as <code>{block.id || "(id set on save)"}</code> — only this card is released when the student asks
              for “{block.title || "this test"}”.
            </p>
          ) : null}
        </div>
      ))}

      {help && (
        <p id={helpId} className="mt-1 text-sm text-muted-foreground">
          {help}
        </p>
      )}
    </div>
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
