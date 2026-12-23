"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getFieldMeta } from "@/features/cases/fieldMeta";

const FIELD_LABEL_OVERRIDES: Record<string, string> = {
  description: "Learner-Facing Summary",
  owner_background: "Owner Personality & Context",
  get_history_feedback_prompt: "History Feedback AI Rules",
  owner_follow_up: "Owner Post-Exam Questions",
  get_owner_follow_up_feedback_prompt: "Diagnostic Planning Feedback AI Rules",
  owner_diagnosis: "Owner Diagnosis Reaction",
  get_owner_prompt: "Owner AI Behaviour",
  owner_follow_up_feedback: "Diagnostic Planning Rubric",
  details: "Full Clinical History",
  physical_exam_findings: "Physical Exam Findings",
  diagnostic_findings: "Lab & Diagnostic Results",
  get_physical_exam_prompt: "Nurse AI Behaviour",
  get_diagnostic_prompt: "Lab Technician AI Behaviour",
  get_owner_follow_up_prompt: "Owner Follow-Up AI Behaviour",
  get_owner_diagnosis_prompt: "Owner Diagnosis AI Behaviour",
  get_overall_feedback_prompt: "Final Case Summary AI Rules",
};

export function resolveAutoFillFieldLabel(field: string): string {
  return FIELD_LABEL_OVERRIDES[field] ?? getFieldMeta(field)?.label ?? field;
}

function buildInitialSelection(suggestions: Record<string, string | null>): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const [field, value] of Object.entries(suggestions)) {
    if (typeof value === "string" && value.trim().length > 0) {
      next[field] = true;
    }
  }
  return next;
}

function buildInitialDraftValues(suggestions: Record<string, string | null>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [field, value] of Object.entries(suggestions)) {
    if (typeof value === "string" && value.trim().length > 0) {
      next[field] = value;
    }
  }
  return next;
}

function computeExpandedRows(text: string): number {
  const lines = text.split("\n");
  const estimatedVisualLines = lines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil(line.length / 82)),
    0,
  );
  return Math.min(Math.max(estimatedVisualLines + 2, 12), 40);
}

export function resolveSelectedAutoFillValues(
  selectedFields: Record<string, boolean>,
  editedValues: Record<string, string> | undefined,
  originalSuggestions: Record<string, string | null>,
): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [field, isSelected] of Object.entries(selectedFields)) {
    if (!isSelected) continue;
    const rawValue =
      editedValues && Object.prototype.hasOwnProperty.call(editedValues, field)
        ? editedValues[field]
        : originalSuggestions[field];
    if (rawValue === null || rawValue === undefined) continue;
    const content = String(rawValue);
    if (content.trim().length > 0) {
      resolved[field] = content;
    }
  }
  return resolved;
}

export type AutoFillSuggestionsPanelProps = {
  suggestions: Record<string, string | null>;
  isLoading: boolean;
  onApply: (selected: Record<string, boolean>, editedValues: Record<string, string>) => void;
  onCancel: () => void;
};

export function AutoFillSuggestionsPanel({
  suggestions,
  isLoading,
  onApply,
  onCancel,
}: AutoFillSuggestionsPanelProps) {
  const populatedEntries = useMemo(
    () =>
      Object.entries(suggestions).filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === "string" && entry[1].trim().length > 0,
      ),
    [suggestions],
  );

  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    buildInitialSelection(suggestions),
  );
  const [draftValues, setDraftValues] = useState<Record<string, string>>(() =>
    buildInitialDraftValues(suggestions),
  );
  const [expandedFields, setExpandedFields] = useState<Record<string, boolean>>({});
  const lastSuggestionsRef = useRef(suggestions);

  useEffect(() => {
    if (lastSuggestionsRef.current !== suggestions) {
      lastSuggestionsRef.current = suggestions;
      setSelected(buildInitialSelection(suggestions));
      setDraftValues(buildInitialDraftValues(suggestions));
      setExpandedFields({});
    }
  }, [suggestions]);

  const checkedCount = populatedEntries.reduce(
    (count, [field]) => (selected[field] ? count + 1 : count),
    0,
  );
  const applicableSelectedCount = populatedEntries.reduce((count, [field, original]) => {
    if (!selected[field]) return count;
    const current = Object.prototype.hasOwnProperty.call(draftValues, field)
      ? draftValues[field]
      : original;
    return current.trim().length > 0 ? count + 1 : count;
  }, 0);

  const allSelected = populatedEntries.length > 0 && checkedCount === populatedEntries.length;
  const allExpanded =
    populatedEntries.length > 0 &&
    populatedEntries.every(([field]) => Boolean(expandedFields[field]));

  const toggleAllSelected = () => {
    const nextValue = !allSelected;
    const next: Record<string, boolean> = {};
    for (const [field] of populatedEntries) {
      next[field] = nextValue;
    }
    setSelected(next);
  };

  const toggleAllExpanded = () => {
    const nextValue = !allExpanded;
    const next: Record<string, boolean> = {};
    for (const [field] of populatedEntries) {
      next[field] = nextValue;
    }
    setExpandedFields(next);
  };

  const handleApply = () => {
    const filteredSelection: Record<string, boolean> = {};
    const filteredValues: Record<string, string> = {};
    for (const [field, original] of populatedEntries) {
      const isChecked = Boolean(selected[field]);
      filteredSelection[field] = isChecked;
      filteredValues[field] = Object.prototype.hasOwnProperty.call(draftValues, field)
        ? draftValues[field]
        : original;
    }
    onApply(filteredSelection, filteredValues);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      {populatedEntries.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5 text-xs text-muted-foreground">
          <span>
            {checkedCount} of {populatedEntries.length} fields selected
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={toggleAllExpanded}
            >
              {allExpanded ? "Collapse all" : "Expand all"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={toggleAllSelected}
            >
              {allSelected ? "Deselect all" : "Select all"}
            </Button>
          </div>
        </div>
      )}

      <div
        className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1"
        data-testid="autofill-suggestions-list"
      >
        {populatedEntries.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No suggestions were generated for the remaining empty fields.
          </p>
        ) : (
          populatedEntries.map(([field, originalSuggestion]) => {
            const isSelected = Boolean(selected[field]);
            const isExpanded = Boolean(expandedFields[field]);
            const label = resolveAutoFillFieldLabel(field);
            const currentValue = Object.prototype.hasOwnProperty.call(draftValues, field)
              ? draftValues[field]
              : originalSuggestion;
            const isModified = currentValue !== originalSuggestion;
            const isBlankWhileSelected = isSelected && currentValue.trim().length === 0;

            return (
              <div
                key={field}
                className={
                  isSelected
                    ? "space-y-2.5 rounded-lg border border-border bg-muted/40 p-4 transition-opacity"
                    : "space-y-2.5 rounded-lg border border-border/70 bg-muted/20 p-4 opacity-75 transition-opacity"
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      id={`select-${field}`}
                      checked={isSelected}
                      onChange={(e) => {
                        const nextChecked = e.target.checked;
                        setSelected((prev) => ({
                          ...prev,
                          [field]: nextChecked,
                        }));
                      }}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                    />
                    <label
                      htmlFor={`select-${field}`}
                      className="cursor-pointer truncate text-sm font-medium text-foreground"
                    >
                      {label}
                    </label>
                    {!isSelected && (
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        Skipped
                      </span>
                    )}
                    {isModified && (
                      <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Edited
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {isModified && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                        title="Restore original AI suggestion"
                        onClick={() =>
                          setDraftValues((prev) => ({
                            ...prev,
                            [field]: originalSuggestion,
                          }))
                        }
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedFields((prev) => ({
                          ...prev,
                          [field]: !prev[field],
                        }))
                      }
                    >
                      {isExpanded ? (
                        <>
                          Collapse
                          <ChevronUp className="h-3.5 w-3.5" />
                        </>
                      ) : (
                        <>
                          Expand
                          <ChevronDown className="h-3.5 w-3.5" />
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                <textarea
                  id={`suggestion-text-${field}`}
                  aria-label={`${label} suggestion`}
                  data-testid={`autofill-preview-${field}`}
                  value={currentValue}
                  spellCheck
                  rows={isExpanded ? computeExpandedRows(currentValue) : 7}
                  onChange={(e) => {
                    const nextValue = e.target.value;
                    setDraftValues((prev) => ({
                      ...prev,
                      [field]: nextValue,
                    }));
                  }}
                  className={
                    isExpanded
                      ? "w-full resize-y rounded-md border border-slate-200 bg-white p-3.5 font-sans text-sm leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-slate-700 dark:bg-slate-900"
                      : "h-44 min-h-[10rem] w-full resize-y overflow-y-auto rounded-md border border-slate-200 bg-white p-3.5 font-sans text-sm leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-slate-700 dark:bg-slate-900"
                  }
                />

                {isBlankWhileSelected && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    This field is empty and will be skipped unless you enter text or click Reset.
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-border pt-3">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isLoading}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={handleApply}
          disabled={isLoading || applicableSelectedCount === 0}
        >
          {isLoading ? "Generating..." : `Apply Selected (${applicableSelectedCount})`}
        </Button>
      </div>
    </div>
  );
}
