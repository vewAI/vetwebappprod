"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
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

export type AutoFillSuggestionsPanelProps = {
  suggestions: Record<string, string | null>;
  isLoading: boolean;
  onApply: (selected: Record<string, boolean>) => void;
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
  const [expandedFields, setExpandedFields] = useState<Record<string, boolean>>({});
  const lastSuggestionsRef = useRef(suggestions);

  useEffect(() => {
    if (lastSuggestionsRef.current !== suggestions) {
      lastSuggestionsRef.current = suggestions;
      setSelected(buildInitialSelection(suggestions));
      setExpandedFields({});
    }
  }, [suggestions]);

  const selectedCount = populatedEntries.reduce(
    (count, [field]) => (selected[field] ? count + 1 : count),
    0,
  );
  const allSelected = populatedEntries.length > 0 && selectedCount === populatedEntries.length;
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
    for (const [field] of populatedEntries) {
      filteredSelection[field] = Boolean(selected[field]);
    }
    onApply(filteredSelection);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      {populatedEntries.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5 text-xs text-muted-foreground">
          <span>
            {selectedCount} of {populatedEntries.length} fields selected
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
          populatedEntries.map(([field, suggestion]) => {
            const isExpanded = Boolean(expandedFields[field]);
            const label = resolveAutoFillFieldLabel(field);

            return (
              <div
                key={field}
                className="space-y-2.5 rounded-lg border border-border bg-muted/40 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      id={`select-${field}`}
                      checked={Boolean(selected[field])}
                      onChange={(e) =>
                        setSelected((prev) => ({
                          ...prev,
                          [field]: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                    />
                    <label
                      htmlFor={`select-${field}`}
                      className="cursor-pointer truncate text-sm font-medium text-foreground"
                    >
                      {label}
                    </label>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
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

                <div
                  data-testid={`autofill-preview-${field}`}
                  className={
                    isExpanded
                      ? "rounded-md border border-slate-200 bg-white p-3.5 font-sans text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground dark:border-slate-700 dark:bg-slate-900"
                      : "max-h-60 overflow-y-auto rounded-md border border-slate-200 bg-white p-3.5 font-sans text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground dark:border-slate-700 dark:bg-slate-900"
                  }
                >
                  {suggestion}
                </div>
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
          disabled={isLoading || selectedCount === 0}
        >
          {isLoading ? "Generating..." : `Apply Selected (${selectedCount})`}
        </Button>
      </div>
    </div>
  );
}
