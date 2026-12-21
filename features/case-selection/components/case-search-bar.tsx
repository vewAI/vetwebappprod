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

function areFiltersEqual(a: CaseSearchFilters, b: CaseSearchFilters): boolean {
  return (
    a.query === b.query &&
    a.difficulty === b.difficulty &&
    a.author === b.author &&
    a.institution === b.institution &&
    a.dateField === b.dateField &&
    a.dateFrom === b.dateFrom &&
    a.dateTo === b.dateTo &&
    a.scopes.length === b.scopes.length &&
    a.scopes.every((s, idx) => s === b.scopes[idx]) &&
    a.selectedTags.length === b.selectedTags.length &&
    a.selectedTags.every((t, idx) => t === b.selectedTags[idx])
  );
}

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
  const [draft, setDraft] = useState<CaseSearchFilters>(filters);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const searchInputId = useId();
  const panelId = useId();
  const institutionInputId = useId();
  const authorInputId = useId();
  const difficultySelectId = useId();
  const dateCreatedRadioId = useId();
  const dateEditedRadioId = useId();
  const dateFromInputId = useId();
  const dateToInputId = useId();

  const activeAdvancedCount = countActiveAdvancedFilters(draft);
  const hasAnyFilter = hasAnyActiveSearchFilter(draft) || hasAnyActiveSearchFilter(filters);
  const hasPendingChanges = !areFiltersEqual(draft, filters);
  const dateLabelPrefix = draft.dateField === "edited" ? "Date edited" : "Date created";

  const applySearch = (next: CaseSearchFilters = draft) => {
    onChange({
      ...next,
      scopes: [...next.scopes],
      selectedTags: [...next.selectedTags],
    });
  };

  const toggleScope = (scope: CaseSearchScopeKey) => {
    setDraft((prev) => {
      const nextScopes = prev.scopes.includes(scope)
        ? prev.scopes.filter((s) => s !== scope)
        : ALL_SEARCH_SCOPES.filter((s) => s === scope || prev.scopes.includes(s));
      return { ...prev, scopes: nextScopes };
    });
  };

  const toggleTag = (tag: string) => {
    const lower = tag.toLowerCase();
    setDraft((prev) => {
      const exists = prev.selectedTags.some((t) => t.toLowerCase() === lower);
      const nextTags = exists
        ? prev.selectedTags.filter((t) => t.toLowerCase() !== lower)
        : [...prev.selectedTags, tag];
      return { ...prev, selectedTags: nextTags };
    });
  };

  const resetAll = () => {
    const fresh = createDefaultCaseSearchFilters();
    setDraft(fresh);
    applySearch(fresh);
  };

  const handleClearQuery = () => {
    const nextDraft = { ...draft, query: "" };
    setDraft(nextDraft);
    if (!hasPendingChanges || filters.query.trim().length > 0) {
      applySearch(nextDraft);
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    applySearch();
  };

  return (
    <div role="search" aria-label="Search cases" className={cn("w-full text-start", className)}>
      <form onSubmit={handleSubmit} noValidate>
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
              value={draft.query}
              onChange={(event) => {
                const query = event.target.value;
                setDraft((prev) => ({ ...prev, query }));
              }}
              placeholder="Search by diagnosis, tag, title, author, or institution..."
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
              data-testid="case-keyword-search-input"
              className={cn(
                "h-11 w-full appearance-none rounded-lg border border-gray-300 bg-white py-2.5 pr-9 pl-10 text-sm text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:ring-3 focus:ring-brand-500/10 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800",
                draft.query.trim() && ACTIVE_FILTER_CLASS,
              )}
            />
            {draft.query && (
              <button
                type="button"
                aria-label="Clear search query"
                data-testid="case-search-clear-query"
                onClick={handleClearQuery}
                className="absolute top-1/2 right-2.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-gray-800 dark:hover:text-gray-200"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="submit"
              data-testid="case-search-submit"
              className={cn(
                "inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 text-sm font-medium text-white shadow-theme-xs transition-colors hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:flex-none",
                hasPendingChanges && "ring-2 ring-brand-400 ring-offset-1 dark:ring-offset-gray-900",
              )}
            >
              <Search className="size-4" aria-hidden="true" />
              <span>Search</span>
            </button>

            <button
              type="button"
              aria-expanded={advancedOpen}
              aria-controls={panelId}
              data-testid="case-search-advanced-toggle"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              className={cn(
                "inline-flex h-11 flex-1 shrink-0 items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 shadow-theme-xs transition-colors hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:flex-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800",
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
                  const checked = draft.scopes.includes(opt.key);
                  const checkboxId = `${panelId}-scope-${opt.key}`;
                  return (
                    <label
                      key={opt.key}
                      htmlFor={checkboxId}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1.5 text-sm text-gray-700 dark:text-gray-200",
                        opt.isBroad &&
                          "border-l border-gray-200 pl-3 text-gray-600 dark:border-gray-700 dark:text-gray-300",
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
              {draft.scopes.length === 0 && (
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
                  value={draft.institution}
                  onChange={(event) => {
                    const institution = event.target.value;
                    setDraft((prev) => ({ ...prev, institution }));
                  }}
                  placeholder="e.g. Nottingham"
                  autoCorrect="off"
                  spellCheck={false}
                  data-testid="advanced-institution-input"
                  className={cn(
                    "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                    draft.institution.trim() && ACTIVE_FILTER_CLASS,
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
                  value={draft.author}
                  onChange={(event) => {
                    const author = event.target.value;
                    setDraft((prev) => ({ ...prev, author }));
                  }}
                  placeholder="e.g. Marco"
                  autoCorrect="off"
                  spellCheck={false}
                  data-testid="advanced-author-input"
                  className={cn(
                    "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                    draft.author.trim() && ACTIVE_FILTER_CLASS,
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
                  value={draft.difficulty}
                  onChange={(event) => {
                    const difficulty = event.target.value as CaseDifficultyFilter;
                    setDraft((prev) => ({ ...prev, difficulty }));
                  }}
                  data-testid="advanced-difficulty-select"
                  className={cn(
                    "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                    draft.difficulty !== "all" && ACTIVE_FILTER_CLASS,
                  )}
                >
                  <option value="all">All Difficulties</option>
                  <option value="Easy">Easy</option>
                  <option value="Medium">Medium</option>
                  <option value="Hard">Hard</option>
                </select>
              </div>
            </div>

            <fieldset className="rounded-lg border border-gray-200/80 bg-gray-50/60 p-3 dark:border-gray-800 dark:bg-gray-950/40">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Filter by date
              </legend>
              <div className="mb-3 flex flex-wrap items-center gap-4">
                <label
                  htmlFor={dateCreatedRadioId}
                  className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-200"
                >
                  <input
                    id={dateCreatedRadioId}
                    type="radio"
                    name="filter-date-field"
                    value="created"
                    checked={draft.dateField === "created"}
                    data-testid="advanced-date-field-created"
                    onChange={() =>
                      setDraft((prev) => ({ ...prev, dateField: "created" as CaseSearchDateField }))
                    }
                    className="h-4 w-4 accent-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  />
                  <span>Date created</span>
                </label>

                <label
                  htmlFor={dateEditedRadioId}
                  className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-200"
                >
                  <input
                    id={dateEditedRadioId}
                    type="radio"
                    name="filter-date-field"
                    value="edited"
                    checked={draft.dateField === "edited"}
                    data-testid="advanced-date-field-edited"
                    onChange={() =>
                      setDraft((prev) => ({ ...prev, dateField: "edited" as CaseSearchDateField }))
                    }
                    className="h-4 w-4 accent-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  />
                  <span>Date edited</span>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor={dateFromInputId}
                    data-testid="advanced-date-from-label"
                    className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
                  >
                    {dateLabelPrefix} — from
                  </label>
                  <input
                    id={dateFromInputId}
                    name="filter-date-from"
                    type="date"
                    value={draft.dateFrom}
                    onChange={(event) => {
                      const dateFrom = event.target.value;
                      setDraft((prev) => ({ ...prev, dateFrom }));
                    }}
                    data-testid="advanced-date-from-input"
                    className={cn(
                      "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                      draft.dateFrom && ACTIVE_FILTER_CLASS,
                    )}
                  />
                </div>

                <div>
                  <label
                    htmlFor={dateToInputId}
                    data-testid="advanced-date-to-label"
                    className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300"
                  >
                    {dateLabelPrefix} — to
                  </label>
                  <input
                    id={dateToInputId}
                    name="filter-date-to"
                    type="date"
                    value={draft.dateTo}
                    onChange={(event) => {
                      const dateTo = event.target.value;
                      setDraft((prev) => ({ ...prev, dateTo }));
                    }}
                    data-testid="advanced-date-to-input"
                    className={cn(
                      "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none dark:border-gray-700 dark:bg-gray-950 dark:text-white",
                      draft.dateTo && ACTIVE_FILTER_CLASS,
                    )}
                  />
                </div>
              </div>
            </fieldset>

            {availableTags.length > 0 && (
              <fieldset>
                <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  Tags
                </legend>
                <div className="flex flex-wrap gap-1.5" data-testid="advanced-tags-list">
                  {availableTags.map((tag) => {
                    const selected = draft.selectedTags.some((t) => t.toLowerCase() === tag.toLowerCase());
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

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
              <button
                type="button"
                data-testid="case-search-advanced-reset"
                onClick={resetAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                Reset filters
              </button>

              <button
                type="submit"
                data-testid="case-search-advanced-submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white shadow-theme-xs transition-colors hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              >
                <Search className="size-4" aria-hidden="true" />
                Search cases
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
