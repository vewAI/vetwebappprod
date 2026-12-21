"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Case } from "@/features/case-selection/models/case";
import { ACTIVE_FILTER_CLASS } from "@/features/navigation/components/select";
import { cn } from "@/lib/utils";

export type CaseStatusKey = "published" | "draft" | "archived";

export const ALL_CASE_STATUSES: readonly CaseStatusKey[] = ["published", "draft", "archived"];
export const DEFAULT_CASE_STATUSES: readonly CaseStatusKey[] = ["published", "draft"];

export function getCaseStatus(caseItem: Pick<Case, "isPublished" | "isArchived">): CaseStatusKey {
  if (caseItem.isArchived) return "archived";
  if (caseItem.isPublished) return "published";
  return "draft";
}

export function isDefaultCaseStatusSelection(selected: readonly CaseStatusKey[]): boolean {
  return (
    selected.length === DEFAULT_CASE_STATUSES.length &&
    DEFAULT_CASE_STATUSES.every((status) => selected.includes(status))
  );
}

export function formatCaseStatusTriggerLabel(
  selected: readonly CaseStatusKey[],
  counts: Record<CaseStatusKey, number>,
): string {
  const hasPub = selected.includes("published");
  const hasDraft = selected.includes("draft");
  const hasArch = selected.includes("archived");
  const total =
    (hasPub ? counts.published : 0) +
    (hasDraft ? counts.draft : 0) +
    (hasArch ? counts.archived : 0);

  if (hasPub && hasDraft && hasArch) return `All Cases (${total})`;
  if (hasPub && hasDraft && !hasArch) return `Active Cases (${total})`;
  if (hasPub && !hasDraft && !hasArch) return `Published (${total})`;
  if (!hasPub && hasDraft && !hasArch) return `Unpublished / Drafts (${total})`;
  if (!hasPub && !hasDraft && hasArch) return `Archived (${total})`;
  if (!hasPub && hasDraft && hasArch) return `Drafts & Archived (${total})`;
  if (hasPub && !hasDraft && hasArch) return `Published & Archived (${total})`;
  return "No Status Selected (0)";
}

const STATUS_OPTIONS: Array<{
  key: CaseStatusKey;
  label: string;
  description: string;
}> = [
  {
    key: "published",
    label: "Published",
    description: "Live cases visible to students",
  },
  {
    key: "draft",
    label: "Unpublished (Drafts)",
    description: "Active drafts only (excludes archived)",
  },
  {
    key: "archived",
    label: "Archived",
    description: "Retired cases kept separate from active drafts",
  },
];

export function CaseStatusFilter({
  selected,
  counts,
  onChange,
  className,
}: {
  selected: CaseStatusKey[];
  counts: Record<CaseStatusKey, number>;
  onChange: (next: CaseStatusKey[]) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const toggleStatus = (key: CaseStatusKey) => {
    const next = selected.includes(key)
      ? selected.filter((item) => item !== key)
      : ALL_CASE_STATUSES.filter((item) => item === key || selected.includes(item));
    onChange(next);
  };

  const applyPreset = (preset: readonly CaseStatusKey[]) => {
    onChange([...preset]);
  };

  const isCustomFilter = !isDefaultCaseStatusSelection(selected);
  const summaryLabel = formatCaseStatusTriggerLabel(selected, counts);

  const isPresetActive = (preset: readonly CaseStatusKey[]) =>
    selected.length === preset.length && preset.every((k) => selected.includes(k));

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Filter cases by status"
        data-testid="case-status-filter-trigger"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-start text-sm text-gray-800 shadow-theme-xs transition-colors focus:border-brand-300 focus:ring-3 focus:ring-brand-500/10 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:focus:border-brand-800",
          isCustomFilter && ACTIVE_FILTER_CLASS,
          open && "border-brand-400 ring-3 ring-brand-500/10",
        )}
      >
        <span className="truncate">{summaryLabel}</span>
        <svg
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
          className={cn(
            "shrink-0 text-gray-500 transition-transform duration-150 dark:text-gray-400",
            open && "rotate-180",
          )}
        >
          <path
            d="M4.79175 7.39584L10.0001 12.6042L15.2084 7.39585"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div
          id={panelId}
          data-testid="case-status-filter-panel"
          className="absolute right-0 z-40 mt-1.5 w-max min-w-full sm:min-w-[330px] max-w-[calc(100vw-2rem)] rounded-lg border border-gray-200 bg-white p-3 text-start shadow-lg dark:border-gray-700 dark:bg-gray-900"
        >
          <div
            data-testid="status-quick-select-row"
            className="flex flex-nowrap items-center gap-1.5 pb-2 whitespace-nowrap"
          >
            <span className="mr-0.5 shrink-0 text-[11px] font-medium text-gray-500 dark:text-gray-400">
              Quick select:
            </span>
            <button
              type="button"
              data-testid="status-preset-active"
              onClick={() => applyPreset(DEFAULT_CASE_STATUSES)}
              className={cn(
                "shrink-0 rounded-md border px-2.5 py-0.5 text-xs font-medium transition-colors",
                isPresetActive(DEFAULT_CASE_STATUSES)
                  ? "border-brand-400 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                  : "border-gray-200 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800",
              )}
            >
              Active
            </button>
            <button
              type="button"
              data-testid="status-preset-published"
              onClick={() => applyPreset(["published"])}
              className={cn(
                "shrink-0 rounded-md border px-2.5 py-0.5 text-xs font-medium transition-colors",
                isPresetActive(["published"])
                  ? "border-brand-400 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                  : "border-gray-200 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800",
              )}
            >
              Published
            </button>
            <button
              type="button"
              data-testid="status-preset-all"
              onClick={() => applyPreset(ALL_CASE_STATUSES)}
              className={cn(
                "shrink-0 rounded-md border px-2.5 py-0.5 text-xs font-medium transition-colors",
                isPresetActive(ALL_CASE_STATUSES)
                  ? "border-brand-400 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                  : "border-gray-200 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800",
              )}
            >
              All
            </button>
          </div>

          <hr aria-hidden="true" className="mb-2 border-gray-100 dark:border-gray-800" />

          <fieldset className="space-y-1">
            <legend className="sr-only">Case statuses to display</legend>
            {STATUS_OPTIONS.map((opt) => {
              const checked = selected.includes(opt.key);
              return (
                <label
                  key={opt.key}
                  className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/70"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    data-testid={`status-checkbox-${opt.key}`}
                    onChange={() => toggleStatus(opt.key)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-brand-600 focus:ring-2 focus:ring-brand-500/30 dark:border-gray-600"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-sm font-medium text-gray-800 dark:text-white/90">
                      <span>{opt.label}</span>
                      <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[11px] font-normal tabular-nums text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                        {counts[opt.key]}
                      </span>
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {opt.description}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        </div>
      )}
    </div>
  );
}
