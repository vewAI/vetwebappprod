"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { isAllowedChatPersonaKey, classifyChatPersonaLabel } from "@/features/chat/utils/persona-guardrails";

export const PERSONA_DIRECTORY_READY_EVENT = "personaDirectoryReady";

/**
 * Persona metadata entry for owner, nurse, or other chat personas.
 */
export type PersonaEntry = {
  displayName?: string;
  portraitUrl?: string;
  voiceId?: string;
  sex?: "male" | "female" | "neutral";
  behaviorPrompt?: string;
  metadata?: Record<string, unknown>;
};

export type UsePersonaDirectoryResult = {
  /** Current persona directory (reactive state) */
  personaDirectory: Record<string, PersonaEntry>;
  /** Whether the directory has finished loading */
  isReady: boolean;
  /** Get persona metadata by role key (uses ref for stability) */
  getPersonaMetadata: (roleKey: string | null | undefined) => PersonaEntry | undefined;
  /** Update or insert persona entry */
  upsertPersona: (roleKey: string | null | undefined, entry: Partial<PersonaEntry>) => void;
  /** Wait for directory to be ready (useful for async flows) */
  waitForReady: () => Promise<void>;
};

/**
 * Normalize sex value to "male" | "female" | undefined
 */
function normalizeSex(value: string | undefined | null): "male" | "female" | "neutral" | undefined {
  if (!value) return undefined;
  const lower = String(value).toLowerCase().trim();
  if (lower === "male" || lower === "m") return "male";
  if (lower === "female" || lower === "f") return "female";
  if (lower === "neutral" || lower === "n") return "neutral";
  return undefined;
}

/**
 * Returns true when a role key represents a distinct additional persona class
 * that must never be collapsed onto one of the 4 legacy base keys (`owner`,
 * `veterinary-nurse`, `veterinarian`, `lab-technician`).
 */
function isStandaloneCustomRoleKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  return (
    lower === "producer" ||
    lower.startsWith("producer-") ||
    lower === "professor" ||
    lower.startsWith("professor-") ||
    lower === "veterinary-assistant" ||
    lower.startsWith("veterinary-assistant-")
  );
}

/**
 * Resolve a role key to its normalized directory key.
 * Exact custom keys (e.g. `producer-sarah-jenkins`, `professor-dr-evans`,
 * `veterinary-assistant-alex`, `owner-co-owner`) are preserved verbatim.
 */
function resolveDirectoryPersonaKey(key: string | null | undefined): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (isAllowedChatPersonaKey(trimmed)) return trimmed;
  if (isStandaloneCustomRoleKey(trimmed)) return trimmed;
  const classified = classifyChatPersonaLabel(trimmed);
  return classified ?? trimmed;
}

/**
 * Pure helper that builds the persona directory map from `/api/personas` rows.
 * Every row is ALWAYS indexed under its exact `role_key` so additional personas
 * (e.g. Yard Manager `producer-*`, Clinical Professor `professor-*`, Assistant
 * `veterinary-assistant-*`, or a second Owner/Vet/Nurse) never collide with or
 * overwrite the 4 standard base slots.
 */
export function buildPersonaDirectoryMap(personas: readonly any[]): Record<string, PersonaEntry> {
  const next: Record<string, PersonaEntry> = {};
  const legacyAliasCandidates: Array<{ rawKey: string; normalizedKey: string; entry: PersonaEntry }> = [];

  for (const row of personas) {
    const rawKey = typeof row?.role_key === "string" ? row.role_key.trim() : "";
    if (!rawKey) continue;

    const metadata =
      row && typeof row.metadata === "object" && row.metadata !== null
        ? (row.metadata as Record<string, unknown>)
        : {};
    const identity =
      metadata && typeof metadata.identity === "object"
        ? (metadata.identity as { fullName?: string; voiceId?: string; sex?: string })
        : undefined;

    const candidateDisplayName = typeof row?.display_name === "string" ? row.display_name : identity?.fullName;
    const candidatePortraitUrl = typeof row?.image_url === "string" ? row.image_url : undefined;
    const candidateVoiceId =
      typeof metadata?.voiceId === "string"
        ? (metadata.voiceId as string)
        : typeof identity?.voiceId === "string"
          ? identity.voiceId
          : undefined;
    const candidateSex =
      normalizeSex(typeof row?.sex === "string" ? row.sex : undefined) ??
      normalizeSex(typeof metadata?.sex === "string" ? (metadata.sex as string) : undefined) ??
      normalizeSex(typeof identity?.sex === "string" ? identity.sex : undefined);
    const candidateBehaviorPrompt =
      typeof row?.behavior_prompt === "string" ? row.behavior_prompt : undefined;

    // Pass 1: Always index by exact role_key (preferring first / case-owned row values).
    const existingExact = next[rawKey];
    const exactEntry: PersonaEntry = {
      displayName: existingExact?.displayName ?? candidateDisplayName,
      portraitUrl: existingExact?.portraitUrl ?? candidatePortraitUrl,
      voiceId: existingExact?.voiceId ?? candidateVoiceId,
      sex: existingExact?.sex ?? candidateSex,
      behaviorPrompt: existingExact?.behaviorPrompt ?? candidateBehaviorPrompt,
      metadata: existingExact?.metadata ?? metadata,
    };
    next[rawKey] = exactEntry;

    // Queue legacy base-key aliases (e.g. single-vet `veterinarian-aaron-smith` → `veterinarian`),
    // strictly excluding standalone additional persona classes (`producer*`, `professor*`,
    // `veterinary-assistant*`) so a Yard Manager never creates or overwrites `owner`.
    if (!isAllowedChatPersonaKey(rawKey) && !isStandaloneCustomRoleKey(rawKey)) {
      const normalizedKey = classifyChatPersonaLabel(rawKey);
      if (normalizedKey && normalizedKey !== rawKey) {
        legacyAliasCandidates.push({ rawKey, normalizedKey, entry: exactEntry });
      }
    }
  }

  // Pass 2: Populate missing base keys ONLY when no exact base row exists
  // (e.g. legacy cases with a single `veterinarian-aaron-smith` row and no base `veterinarian`).
  for (const { normalizedKey, entry } of legacyAliasCandidates) {
    if (!next[normalizedKey]) {
      next[normalizedKey] = entry;
    }
  }

  return next;
}

/**
 * Hook to manage persona directory loading and caching.
 *
 * Loads personas ONCE per caseId and provides stable accessors.
 * This prevents repeated API calls and UI flickering.
 */
export function usePersonaDirectory(caseId: string): UsePersonaDirectoryResult {
  const [personaDirectory, setPersonaDirectory] = useState<Record<string, PersonaEntry>>({});
  const [isReady, setIsReady] = useState(false);

  // Refs for stable access without re-renders
  const directoryRef = useRef<Record<string, PersonaEntry>>({});
  const readyResolveRef = useRef<(() => void) | null>(null);
  const readyPromiseRef = useRef<Promise<void> | null>(null);

  const emitReadyEvent = useCallback((entryCount: number) => {
    if (typeof window === "undefined") return;
    try {
      window.dispatchEvent(
        new CustomEvent(PERSONA_DIRECTORY_READY_EVENT, {
          detail: {
            caseId,
            entryCount,
            at: Date.now(),
          },
        }),
      );
    } catch (err) {
      // non-blocking
    }
  }, [caseId]);

  // Keep ref in sync with state
  useEffect(() => {
    directoryRef.current = personaDirectory;
  }, [personaDirectory]);

  // Initialize ready promise
  useEffect(() => {
    readyPromiseRef.current = new Promise<void>((resolve) => {
      readyResolveRef.current = resolve;
    });
  }, [caseId]);

  // Load personas on caseId change
  useEffect(() => {
    let cancelled = false;
    setIsReady(false);
    setPersonaDirectory({});
    directoryRef.current = {};

    // Reset ready promise
    readyPromiseRef.current = new Promise<void>((resolve) => {
      readyResolveRef.current = resolve;
    });

    async function loadPersonaDirectory() {
      try {
        const token = await (async () => {
          try {
            const { getAccessToken } = await import("@/lib/auth-headers");
            return await getAccessToken();
          } catch {
            return null;
          }
        })();

        const fetchOpts: RequestInit = token ? { headers: { Authorization: `Bearer ${token}` } } : {};

        let response = await fetch(`/api/personas?caseId=${encodeURIComponent(caseId)}`, fetchOpts);

        let personasToProcess: any[] | undefined;

        // If case-specific personas fail, fall back to global personas
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            try {
              console.warn(`/api/personas returned ${response.status} — attempting /api/global-personas fallback`);
              const globalResp = await fetch(`/api/global-personas`, fetchOpts);
              if (globalResp.ok) {
                const globalPayload = await globalResp.json().catch(() => ({ personas: [] }));
                personasToProcess = Array.isArray(globalPayload?.personas) ? globalPayload.personas : [];
              } else {
                console.warn(`/api/global-personas also returned ${globalResp.status}; using empty directory`);
                personasToProcess = [];
              }
            } catch (globalErr) {
              console.warn("Fallback to global personas failed", globalErr);
              personasToProcess = [];
            }
          } else {
            throw new Error(`Failed to load personas: ${response.status}`);
          }
        }

        // Parse response if not already set from fallback
        if (typeof personasToProcess === "undefined") {
          const payload = await response.json().catch(() => ({ personas: [] }));
          personasToProcess = Array.isArray(payload?.personas) ? payload.personas : [];
        }

        const personas = personasToProcess || [];
        const next = buildPersonaDirectoryMap(personas);

        for (const [key, entry] of Object.entries(next)) {
          console.debug("personaDirectory load", {
            key,
            sex: entry.sex,
            displayName: entry.displayName,
            portraitUrl: entry.portraitUrl ? "[present]" : "[missing]",
          });
        }

        if (!cancelled) {
          setPersonaDirectory(next);
          directoryRef.current = next;
          setIsReady(true);
          readyResolveRef.current?.();
          readyResolveRef.current = null;
          emitReadyEvent(Object.keys(next).length);
        }
      } catch (err) {
        console.warn("Failed to load persona directory", err);
        if (!cancelled) {
          setIsReady(true);
          readyResolveRef.current?.();
          readyResolveRef.current = null;
          emitReadyEvent(0);
        }
      }
    }

    void loadPersonaDirectory();
    return () => {
      cancelled = true;
    };
  }, [caseId, emitReadyEvent]);

  // Stable getter that uses ref (doesn't cause re-renders on read)
  const getPersonaMetadata = useCallback((roleKey: string | null | undefined): PersonaEntry | undefined => {
    if (!roleKey) return undefined;
    const trimmed = roleKey.trim();
    if (!trimmed) return undefined;
    if (directoryRef.current[trimmed]) return directoryRef.current[trimmed];
    if (isStandaloneCustomRoleKey(trimmed)) return undefined;
    const normalized = resolveDirectoryPersonaKey(trimmed);
    if (!normalized) return undefined;
    return directoryRef.current[normalized];
  }, []);

  // Upsert function to add/update persona entries
  const upsertPersona = useCallback((roleKey: string | null | undefined, entry: Partial<PersonaEntry>) => {
    const trimmed = typeof roleKey === "string" ? roleKey.trim() : "";
    if (!trimmed) return;
    const targetKey = isStandaloneCustomRoleKey(trimmed) || trimmed.includes("-")
      ? trimmed
      : (resolveDirectoryPersonaKey(trimmed) ?? trimmed);

    setPersonaDirectory((prev) => {
      const existing = prev[targetKey] ?? {};
      const updated = {
        ...prev,
        [targetKey]: {
          ...existing,
          ...entry,
        },
      };
      directoryRef.current = updated;
      return updated;
    });
  }, []);

  // Wait for ready (useful for async flows that need persona data)
  const waitForReady = useCallback(async (): Promise<void> => {
    if (isReady) return;
    if (readyPromiseRef.current) {
      await readyPromiseRef.current;
    }
  }, [isReady]);

  return {
    personaDirectory,
    isReady,
    getPersonaMetadata,
    upsertPersona,
    waitForReady,
  };
}

export default usePersonaDirectory;
