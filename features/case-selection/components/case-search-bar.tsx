"use client";

import { useId, useState } from "react";
import { RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { ACTIVE_FILTER_CLASS } from "@/features/navigation/components/select";
import {
  ALL_SEARCH_SCOPES,
  countActiveAdvancedFilters,
  createDefaultCaseSearchFilters,
  hasAnyActiveSearchFilter,
  type CaseDifficultyFilter,
  type CaseSearchDateField,
  type CaseSearchFilters,
  type CaseSearchScopeKey,
} from "@/features/case-selection/utils/caseSearch";
import { cn } from "@/lib/utils";

const SCOPE_OPTIONS: Array<{
  key: CaseSearchScopeKey;
  label: string;
  isBroad?: boolean;
}> = [
  { key: "condition", label: "Diagnosis / Condition" },
  { key: "tags", label: "Tags" },
  { key: "title", label: "Title" },
  { key: "description", label: "Summary" },
  { key: "author", label: "Author" },
  { key: "institution", label: "Institution" },
  { key: "fullText", label: "Full case text", isBroad: true },
];

export function CaseSearchBar({
  filters,
  onChange,
  availableTags,
  className,
}: {
  filters: CaseSearchFilters;
  onChange: (next: CaseSearchFilters | ((prev: CaseSearchFilters) => CaseSearchFilters)) => void;
  availableTags: string[];
  className?: string;
}) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const searchInputId = useId();
  const panelId = useId();
  const institutionInputId = useId();
  const authorInputId = useId();
  const difficultySelectId = useId();
  const dateFieldSelectId = useId();
  const dateFromInputId = useId();
  const dateToInputId = useId();

  const activeAdvancedCount = countActiveAdvancedFilters(filters);
  const hasAnyFilter = hasAnyActiveSearchFilter(filters);

  const toggleScope = (scope: CaseSearchScopeKey) => {
    onChange((prev) => {
      const nextScopes = prev.scopes.includes(scope)
        ? prev.scopes.filter((s) => s !== scope)
        : ALL_SEARCH_SCOPES.filter((s) => s === scope || prev.scopes.includes(s));
      return { ...prev, scopes: nextScopes };
    });
  };

  const toggleTag = (tag: string) => {
    const lower = tag.toLowerCase();
    onChange((prev) => {
      const exists = prev.selectedTags.some((t) => t.toLowerCase() === lower);
      const nextTags = exists
        ? prev.selectedTags.filter((t) => t.toLowerCase() !== lower)
        : [...prev.selectedTags, tag];
      return { ...prev, selectedTags: nextTags };
    });
  };

  const resetAll = () => {
    onChange(createDefaultCaseSearchFilters());
  };

  return (
    <div role="search" aria-label="Search cases" className={cn("w-full text-start", className)}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={searchInputId} className="text-sm font-medium text-muted-foreground">
          Search cases
        </label>
        {hasAnyFilter && (
          <button
            type="button"
            data-testid="case-search-clear-all"
            onClick={resetAll}
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:text-brand-400"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            Clear search &amp; filters
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-gray-400 dark:text-gray-500"
            aria-hidden="true"
          />
          <input
            id={searchInputId}
            name="case-search"
            type="search"
            value={filters.query}
            onChange={(event) => {
              const query = event.target.value;
              onChange((prev) => ({ ...prev, query }));
            }}
            placeholder="Search by diagnosis, tag, title, author, or institution..."
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
            data-testid="case-keyword-search-input"
            className={cn(
              "h-11 w-full appearance-none rounded-lg border border-gray-300 bg-white py-2.5 pr-9 pl-10 text-sm text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:ring-3 focus:ring-brand-500/10 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800",
              filters.query.trim() && ACTIVE_FILTER_CLASS,
            )}
          />
          {filters.query && (
            <button
              type="button"
              aria-label="Clear search query"
              data-testid="case-search-clear-query"
              onClick={() => onChange((prev) => ({ ...prev, query: "" }))}
              className="absolute top-1/2 right-2.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-gray-800 dark:hover:text-gray-200"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <button
          type="button"
          aria-expanded={advancedOpen}
          aria-controls={panelId}
          data-testid="case-search-advanced-toggle"
          onClick={() => setAdvancedOpen((prev) => !prev)}
          className={cn(
            "inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 shadow-theme-xs transition-colors hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800",
            (advancedOpen || activeAdvancedCount > 0) && ACTIVE_FILTER_CLASS,
          )}
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          <span>Advanced</span>
          {activeAdvancedCount > 0 && (
            <span
              data-testid="case-search-advanced-count"
              className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 py-0.5 text-[11px] font-semibold text-white"
            >
              {activeAdvancedCount}
            </span>
          )}
        </button>
      </div>

      {advancedOpen && (
        <div
          id={panelId}
          data-testid="case-search-advanced-panel"
          className="mt-2.5 space-y-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900"
        >
          <fieldset>
            <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Search keywords in
            </legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {SCOPE_OPTIONS.map((opt) => {
                const checked = filters.scopes.includes(opt.key);
                const checkboxId = `${panelId}-scope-${opt.key}`;
                return (
                  <label
                    key={opt.key}
                    htmlFor={checkboxId}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 text-sm text-gray-700 dark:text-gray-200",
                      opt.isBroad && "border-l border-gray-200 pl-3 text-gray-600 dark:border-gray-700 dark:text-gray-300",
                    )}
                  >
                    <input
                      id={checkboxId}
                      type="checkbox"
                      name={`scope-${opt.key}`}
                      checked={checked}
                      data-testid={`search-scope-${opt.key}`}
                      onChange={() => toggleScope(opt.key)}
                      className="h-4 w-4 rounded border-gray-300 accent-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:border-gray-600"
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
            {filters.scopes.length === 0 && (
              <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
                Select at least one field above to match keyword queries.
              </p>
            )}
          </fieldset>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor={institutionInputId}
                className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
              >
                Institution
              </label>
              <input
                id={institutionInputId}
                name="filter-institution"
                type="text"
                value={filters.institution}
                onChange={(event) => {
                  const institution = event.target.value;
                  onChange((prev) => ({ ...prev, institution }));
                }}
                placeholder="e.g. Nottingham"
                autoCorrect="off"
                spellCheck={false}
                data-testid="advanced-institution-input"
                className={cn(
                  "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                  filters.institution.trim() && ACTIVE_FILTER_CLASS,
                )}
              />
            </div>

            <div>
              <label
                htmlFor={authorInputId}
                className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
              >
                Author
              </label>
              <input
                id={authorInputId}
                name="filter-author"
                type="text"
                value={filters.author}
                onChange={(event) => {
                  const author = event.target.value;
                  onChange((prev) => ({ ...prev, author }));
                }}
                placeholder="e.g. Marco"
                autoCorrect="off"
                spellCheck={false}
                data-testid="advanced-author-input"
                className={cn(
                  "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                  filters.author.trim() && ACTIVE_FILTER_CLASS,
                )}
              />
            </div>

            <div>
              <label
                htmlFor={difficultySelectId}
                className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
              >
                Difficulty
              </label>
              <select
                id={difficultySelectId}
                name="filter-difficulty"
                value={filters.difficulty}
                onChange={(event) => {
                  const difficulty = event.target.value as CaseDifficultyFilter;
                  onChange((prev) => ({ ...prev, difficulty }));
                }}
                data-testid="advanced-difficulty-select"
                className={cn(
                  "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                  filters.difficulty !== "all" && ACTIVE_FILTER_CLASS,
                )}
              >
                <option value="all">All Difficulties</option>
                <option value="Easy">Easy</option>
                <option value="Medium">Medium</option>
                <option value="Hard">Hard</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor={dateFieldSelectId}
                className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
              >
                Date type
              </label>
              <select
                id={dateFieldSelectId}
                name="filter-date-field"
                value={filters.dateField}
                onChange={(event) => {
                  const dateField = event.target.value as CaseSearchDateField;
                  onChange((prev) => ({ ...prev, dateField }));
                }}
                data-testid="advanced-date-field-select"
                className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white"
              >
                <option value="created">Date created</option>
                <option value="edited">Date edited</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={dateFromInputId}
                className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
              >
                From date
              </label>
              <input
                id={dateFromInputId}
                name="filter-date-from"
                type="date"
                value={filters.dateFrom}
                onChange={(event) => {
                  const dateFrom = event.target.value;
                  onChange((prev) => ({ ...prev, dateFrom }));
                }}
                data-testid="advanced-date-from-input"
                className={cn(
                  "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                  filters.dateFrom && ACTIVE_FILTER_CLASS,
                )}
              />
            </div>

            <div>
              <label
                htmlFor={dateToInputId}
                className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
              >
                To date
              </label>
              <input
                id={dateToInputId}
                name="filter-date-to"
                type="date"
                value={filters.dateTo}
                onChange={(event) => {
                  const dateTo = event.target.value;
                  onChange((prev) => ({ ...prev, dateTo }));
                }}
                data-testid="advanced-date-to-input"
                className={cn(
                  "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                  filters.dateTo && ACTIVE_FILTER_CLASS,
                )}
              />
            </div>
          </div>

          {availableTags.length > 0 && (
            <fieldset>
              <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Tags
              </legend>
              <div className="flex flex-wrap gap-1.5" data-testid="advanced-tags-list">
                {availableTags.map((tag) => {
                  const selected = filters.selectedTags.some((t) => t.toLowerCase() === tag.toLowerCase());
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`advanced-tag-${tag.toLowerCase()}`}
                      onClick={() => toggleTag(tag)}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
                        selected
                          ? "border-brand-500 bg-brand-100 text-brand-800 dark:border-brand-600 dark:bg-brand-500/20 dark:text-brand-200"
                          : "border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700",
                      )}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
        </div>
      )}
    </div>
  );
}
