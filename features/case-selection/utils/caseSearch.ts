import type { Case } from "@/features/case-selection/models/case";

export type CaseSearchScopeKey =
  | "condition"
  | "tags"
  | "title"
  | "description"
  | "author"
  | "institution"
  | "fullText";

export const DEFAULT_SEARCH_SCOPES: readonly CaseSearchScopeKey[] = [
  "condition",
  "tags",
  "title",
  "description",
  "author",
  "institution",
];

export const ALL_SEARCH_SCOPES: readonly CaseSearchScopeKey[] = [
  ...DEFAULT_SEARCH_SCOPES,
  "fullText",
];

export type CaseSearchDateField = "created" | "edited";

export type CaseDifficultyFilter = "all" | "Easy" | "Medium" | "Hard";

export type CaseSearchFilters = {
  query: string;
  scopes: CaseSearchScopeKey[];
  selectedTags: string[];
  difficulty: CaseDifficultyFilter;
  author: string;
  institution: string;
  dateField: CaseSearchDateField;
  dateFrom: string;
  dateTo: string;
};

export function createDefaultCaseSearchFilters(): CaseSearchFilters {
  return {
    query: "",
    scopes: [...DEFAULT_SEARCH_SCOPES],
    selectedTags: [],
    difficulty: "all",
    author: "",
    institution: "",
    dateField: "created",
    dateFrom: "",
    dateTo: "",
  };
}

export function isDefaultSearchScopes(scopes: readonly CaseSearchScopeKey[]): boolean {
  return (
    scopes.length === DEFAULT_SEARCH_SCOPES.length &&
    DEFAULT_SEARCH_SCOPES.every((scope) => scopes.includes(scope))
  );
}

export function countActiveAdvancedFilters(filters: CaseSearchFilters): number {
  let count = 0;
  if (!isDefaultSearchScopes(filters.scopes)) count += 1;
  if (filters.difficulty !== "all") count += 1;
  if (filters.author.trim()) count += 1;
  if (filters.institution.trim()) count += 1;
  if (filters.dateFrom || filters.dateTo) count += 1;
  if (filters.selectedTags.length > 0) count += 1;
  return count;
}

export function hasAnyActiveSearchFilter(filters: CaseSearchFilters): boolean {
  return filters.query.trim().length > 0 || countActiveAdvancedFilters(filters) > 0;
}

const londonIsoDateFormatter = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Europe/London",
});

/** Converts an ISO timestamp into a YYYY-MM-DD calendar date in Europe/London. */
export function toLondonDateKey(timestamp?: string): string | null {
  if (!timestamp) return null;
  const ms = Date.parse(timestamp);
  if (Number.isNaN(ms)) return null;
  return londonIsoDateFormatter.format(new Date(ms));
}

export function extractAvailableTags(cases: readonly Case[]): string[] {
  const seen = new Map<string, string>();
  for (const item of cases) {
    if (!Array.isArray(item.tags)) continue;
    for (const raw of item.tags) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (!seen.has(lower)) {
        seen.set(lower, trimmed);
      }
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

function buildFullTextCorpus(caseItem: Case): string {
  const parts: string[] = [];
  if (caseItem.ownerBackground) parts.push(caseItem.ownerBackground);
  if (caseItem.physicalExamFindings) parts.push(caseItem.physicalExamFindings);
  if (caseItem.diagnosticFindings) parts.push(caseItem.diagnosticFindings);
  if (caseItem.learningObjectives) parts.push(caseItem.learningObjectives);
  if (caseItem.knowledgeBase) parts.push(caseItem.knowledgeBase);
  if (typeof caseItem.details === "string") {
    parts.push(caseItem.details);
  } else if (caseItem.details && typeof caseItem.details === "object") {
    try {
      parts.push(JSON.stringify(caseItem.details));
    } catch {
      // ignore unserializable details
    }
  }
  if (Array.isArray(caseItem.structuredFindings)) {
    for (const block of caseItem.structuredFindings) {
      if (block.title) parts.push(block.title);
      if (block.content) parts.push(block.content);
    }
  }
  return parts.join(" ").toLowerCase();
}

function buildScopedSearchText(caseItem: Case, scopes: readonly CaseSearchScopeKey[]): string {
  const activeScopes = scopes.length > 0 ? scopes : DEFAULT_SEARCH_SCOPES;
  const chunks: string[] = [];

  for (const scope of activeScopes) {
    switch (scope) {
      case "condition":
        if (caseItem.condition) chunks.push(caseItem.condition);
        break;
      case "tags":
        if (Array.isArray(caseItem.tags) && caseItem.tags.length > 0) {
          chunks.push(caseItem.tags.join(" "));
        }
        break;
      case "title":
        if (caseItem.title) chunks.push(caseItem.title);
        break;
      case "description":
        if (caseItem.description) chunks.push(caseItem.description);
        break;
      case "author":
        if (caseItem.authorName) chunks.push(caseItem.authorName);
        break;
      case "institution":
        if (caseItem.institutionName) chunks.push(caseItem.institutionName);
        break;
      case "fullText":
        chunks.push(buildFullTextCorpus(caseItem));
        break;
    }
  }

  return chunks.join(" ").toLowerCase();
}

export function matchesCaseSearch(caseItem: Case, filters: CaseSearchFilters): boolean {
  if (filters.difficulty !== "all" && caseItem.difficulty !== filters.difficulty) {
    return false;
  }

  const authorFilter = filters.author.trim().toLowerCase();
  if (authorFilter && !(caseItem.authorName ?? "").toLowerCase().includes(authorFilter)) {
    return false;
  }

  const institutionFilter = filters.institution.trim().toLowerCase();
  if (institutionFilter && !(caseItem.institutionName ?? "").toLowerCase().includes(institutionFilter)) {
    return false;
  }

  if (filters.selectedTags.length > 0) {
    const caseTagsLower = new Set(
      (caseItem.tags ?? [])
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    );
    const matchesAllTags = filters.selectedTags.every((tag) => caseTagsLower.has(tag.trim().toLowerCase()));
    if (!matchesAllTags) return false;
  }

  if (filters.dateFrom || filters.dateTo) {
    const targetTimestamp = filters.dateField === "edited" ? caseItem.updatedAt : caseItem.createdAt;
    const dateKey = toLondonDateKey(targetTimestamp);
    if (!dateKey) return false;
    if (filters.dateFrom && dateKey < filters.dateFrom) return false;
    if (filters.dateTo && dateKey > filters.dateTo) return false;
  }

  const tokens = filters.query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length > 0) {
    if (filters.scopes.length === 0) return false;
    const haystack = buildScopedSearchText(caseItem, filters.scopes);
    if (!tokens.every((token) => haystack.includes(token))) {
      return false;
    }
  }

  return true;
}

export function filterCasesBySearch(cases: readonly Case[], filters: CaseSearchFilters): Case[] {
  if (!hasAnyActiveSearchFilter(filters)) {
    return [...cases];
  }
  return cases.filter((caseItem) => matchesCaseSearch(caseItem, filters));
}
