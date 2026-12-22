"use client";

import React, { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { PersonaPicture } from "./PersonaPicture";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AlertTriangle, Check, FlaskConical, GraduationCap, Plus, Stethoscope, Trash2, User, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAccessToken } from "@/lib/auth-headers";
import { VOICE_PRESETS } from "@/features/speech/services/voiceMap";
import { PersonaEditor, type PersonaConfig } from "@/features/personas/components/PersonaEditor";
import {
  buildCustomPersonaRoleKey,
  extractPersonaClass,
  isLibraryPersonaRow,
  PERSONA_CLASSES,
  PERSONA_CLASS_BY_ID,
  type PersonaClassId,
} from "@/features/personas/models/personaClass";
import {
  findDistinctAlternativeVoice,
  normalizeVoiceId,
} from "@/features/personas/utils/personaVoiceValidation";
import type { LibraryPersonaRow } from "@/features/personas/components/PersonaLibrarySection";

export type SelectableCasePersonaRole =
  | "owner"
  | "veterinary-nurse"
  | "veterinarian"
  | "lab-technician";

export const BASE_CASE_PERSONA_ROLES = new Set<string>([
  "owner",
  "veterinary-nurse",
  "veterinarian",
  "lab-technician",
]);

export interface CustomCasePersonaConfig {
  roleKey: string;
  personaClass: PersonaClassId;
  displayName: string;
  sex: "male" | "female" | "neutral";
  voiceId: string;
  imageUrl: string;
  behaviorPrompt: string;
  sourcePersonaId?: string;
  /** UI-only flag: false right after clicking "+ Add a Persona" until the educator picks Step 1 (Persona Type). */
  typeSelected?: boolean;
}

/**
 * Generates a unique `roleKey` for an additional case persona (e.g. `producer-john-davies`)
 * that never collides with the 4 standard base slots or any other persona on the case.
 */
export function buildAdditionalPersonaRoleKey(
  personaClass: PersonaClassId,
  displayName: string,
  takenRoleKeys: readonly string[] = [],
): string {
  const taken = new Set<string>([...BASE_CASE_PERSONA_ROLES, ...takenRoleKeys.filter(Boolean)]);
  const base = buildCustomPersonaRoleKey(personaClass, displayName);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) {
    n += 1;
  }
  return `${base}-${n}`;
}

export function createEmptyAdditionalPersonaConfig(
  takenRoleKeys: readonly string[] = [],
  takenVoiceIds: readonly string[] = [],
): CustomCasePersonaConfig {
  const voiceId = findDistinctAlternativeVoice([...takenVoiceIds], "neutral", "george");
  return {
    roleKey: buildAdditionalPersonaRoleKey("producer", "", takenRoleKeys),
    personaClass: "producer",
    displayName: "",
    sex: "neutral",
    voiceId,
    imageUrl: "",
    behaviorPrompt: "",
    typeSelected: false,
  };
}

export const SELECTABLE_CASE_PERSONAS: Array<{
  role: SelectableCasePersonaRole;
  label: string;
  shortDesc: string;
  libraryClasses: PersonaClassId[];
}> = [
  {
    role: "owner",
    label: "Client / Owner",
    shortDesc: "Animal owner or caretaker",
    libraryClasses: ["owner", "producer"],
  },
  {
    role: "veterinary-nurse",
    label: "Veterinary Nurse",
    shortDesc: "Species-specialized clinical nurse",
    libraryClasses: ["veterinary-nurse"],
  },
  {
    role: "veterinarian",
    label: "Veterinarian / Tutor",
    shortDesc: "Colleague vet, specialist, or tutor",
    libraryClasses: ["veterinarian", "professor"],
  },
  {
    role: "lab-technician",
    label: "Lab Tech / Assistant",
    shortDesc: "Diagnostic tech or clinic assistant",
    libraryClasses: ["lab-technician", "veterinary-assistant"],
  },
];

export function createDefaultCustomPersonaConfig(
  role: "veterinarian" | "lab-technician"
): CustomCasePersonaConfig {
  if (role === "veterinarian") {
    return {
      roleKey: "veterinarian",
      personaClass: "veterinarian",
      displayName: "",
      sex: "male",
      voiceId: "george",
      imageUrl: "",
      behaviorPrompt: "",
    };
  }
  return {
    roleKey: "lab-technician",
    personaClass: "lab-technician",
    displayName: "",
    sex: "female",
    voiceId: "charlotte",
    imageUrl: "",
    behaviorPrompt: "",
  };
}

interface CasePersonaSelectorProps {
  caseId: string;
  species: string;
  selectedRoles: SelectableCasePersonaRole[];
  onToggleRole: (role: SelectableCasePersonaRole) => void;
  ownerConfig: Partial<PersonaConfig>;
  onOwnerChange: (config: PersonaConfig) => void;
  nurseConfig: Partial<PersonaConfig>;
  onNurseChange: (config: PersonaConfig) => void;
  nurseSpecialization: Record<string, unknown> | null;
  vetConfig: CustomCasePersonaConfig;
  onVetChange: (config: CustomCasePersonaConfig) => void;
  techConfig: CustomCasePersonaConfig;
  onTechChange: (config: CustomCasePersonaConfig) => void;
  /** Unlimited additional personas beyond the 4 standard slots (e.g. Yard Manager / Producer, second Vet, Professor, Assistant). */
  additionalPersonas?: CustomCasePersonaConfig[];
  onAdditionalPersonasChange?: (next: CustomCasePersonaConfig[]) => void;
  /** Optional callback to unlock Edit mode on read-only pages (e.g. /case-viewer) when clicking Add or Remove. */
  onRequestEdit?: () => void;
  voiceValidationError?: string;
  readOnly?: boolean;
}

export function CasePersonaSelector({
  caseId,
  species,
  selectedRoles,
  onToggleRole,
  ownerConfig,
  onOwnerChange,
  nurseConfig,
  onNurseChange,
  nurseSpecialization,
  vetConfig,
  onVetChange,
  techConfig,
  onTechChange,
  additionalPersonas = [],
  onAdditionalPersonasChange,
  onRequestEdit,
  voiceValidationError,
  readOnly = false,
}: CasePersonaSelectorProps) {
  const [libraryPersonas, setLibraryPersonas] = useState<LibraryPersonaRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function loadLibrary() {
      try {
        const token = await getAccessToken().catch(() => null);
        const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch("/api/global-personas", { headers });
        const merged: LibraryPersonaRow[] = [];
        if (res.ok) {
          const data = await res.json().catch(() => ({ personas: [] }));
          if (Array.isArray(data.personas)) {
            merged.push(...data.personas.filter((p: LibraryPersonaRow) => isLibraryPersonaRow(p)));
          }
        }
        // Also fetch configured species nurses so selecting Type = "Veterinary Nurse" lists them in Step 2
        try {
          const nurseRes = await fetch("/api/admin/nurse-specializations", { headers });
          if (nurseRes.ok) {
            const nurseData = await nurseRes.json().catch(() => ({}));
            const nurses = Array.isArray(nurseData?.specializations)
              ? nurseData.specializations
              : Array.isArray(nurseData?.nurses)
                ? nurseData.nurses
                : Array.isArray(nurseData)
                  ? nurseData
                  : [];
            for (const n of nurses) {
              if (!n || typeof n !== "object") continue;
              const rec = n as Record<string, unknown>;
              const id = String(rec.id ?? rec.species_key ?? rec.speciesKey ?? "");
              const displayName = String(rec.display_name ?? rec.displayName ?? "").trim();
              const speciesKey = String(rec.species_key ?? rec.speciesKey ?? "").trim();
              if (!id || !displayName) continue;
              const syntheticId = `nurse-spec:${id}`;
              if (merged.some((m) => m.id === syntheticId)) continue;
              merged.push({
                id: syntheticId,
                role_key: `veterinary-nurse-${speciesKey || id}`,
                display_name: speciesKey ? `${displayName} (${speciesKey} Nurse)` : displayName,
                status: "ready",
                prompt: null,
                image_url: typeof (rec.image_url ?? rec.imageUrl) === "string" ? String(rec.image_url ?? rec.imageUrl) : null,
                behavior_prompt:
                  typeof (rec.behavior_prompt ?? rec.behaviorPrompt) === "string"
                    ? String(rec.behavior_prompt ?? rec.behaviorPrompt)
                    : "",
                metadata: {
                  personaClass: "veterinary-nurse",
                  sex: rec.sex ?? "female",
                  voiceId: rec.voice_id ?? rec.voiceId ?? "nova",
                  speciesKey,
                },
                generated_by: "manual",
              });
            }
          }
        } catch {
          // non-blocking for non-admin users
        }
        if (!cancelled) {
          setLibraryPersonas(merged);
        }
      } catch {
        // non-blocking
      }
    }
    void loadLibrary();
    return () => {
      cancelled = true;
    };
  }, []);

  const isSelected = (role: SelectableCasePersonaRole) => selectedRoles.includes(role);
  const canModifyAdditional = Boolean(onAdditionalPersonasChange) && (!readOnly || Boolean(onRequestEdit));
  const totalSelectedCount = selectedRoles.length + additionalPersonas.length;

  const getTakenVoicesExcluding = (excludeKey: string): string[] => {
    const voices: string[] = [];
    if (excludeKey !== "owner" && isSelected("owner") && ownerConfig.voiceId) {
      voices.push(ownerConfig.voiceId);
    }
    if (excludeKey !== "veterinary-nurse" && isSelected("veterinary-nurse") && nurseConfig.voiceId) {
      voices.push(nurseConfig.voiceId);
    }
    if (excludeKey !== "veterinarian" && isSelected("veterinarian") && vetConfig.voiceId) {
      voices.push(vetConfig.voiceId);
    }
    if (excludeKey !== "lab-technician" && isSelected("lab-technician") && techConfig.voiceId) {
      voices.push(techConfig.voiceId);
    }
    additionalPersonas.forEach((ap, idx) => {
      const slotKey = `additional:${idx}`;
      if (excludeKey !== slotKey && excludeKey !== ap.roleKey && ap.voiceId) {
        voices.push(ap.voiceId);
      }
    });
    return voices;
  };

  const handleAddPersona = () => {
    if (!onAdditionalPersonasChange) return;
    if (readOnly && onRequestEdit) {
      onRequestEdit();
    }
    const existingKeys = additionalPersonas.map((p) => p.roleKey);
    const takenVoices = getTakenVoicesExcluding("");
    const nextItem = createEmptyAdditionalPersonaConfig(existingKeys, takenVoices);
    onAdditionalPersonasChange([...additionalPersonas, nextItem]);
  };

  const handleUpdateAdditionalPersona = (index: number, nextItem: CustomCasePersonaConfig) => {
    if (!onAdditionalPersonasChange) return;
    onAdditionalPersonasChange(
      additionalPersonas.map((item, idx) => (idx === index ? nextItem : item)),
    );
  };

  const handleRemoveAdditionalPersona = (index: number) => {
    if (!onAdditionalPersonasChange) return;
    if (readOnly && onRequestEdit) {
      onRequestEdit();
    }
    onAdditionalPersonasChange(additionalPersonas.filter((_, idx) => idx !== index));
  };

  const ownerLibraryOptions = libraryPersonas.filter((row) => {
    const cls = extractPersonaClass(row.role_key, row.metadata);
    return cls === "owner" || cls === "producer";
  });

  const vetLibraryOptions = libraryPersonas.filter((row) => {
    const cls = extractPersonaClass(row.role_key, row.metadata);
    return cls === "veterinarian" || cls === "professor";
  });

  const techLibraryOptions = libraryPersonas.filter((row) => {
    const cls = extractPersonaClass(row.role_key, row.metadata);
    return cls === "lab-technician" || cls === "veterinary-assistant";
  });

  const applyLibrarySelection = (
    rowId: string,
    options: LibraryPersonaRow[],
    current: CustomCasePersonaConfig,
    onChange: (next: CustomCasePersonaConfig) => void
  ) => {
    const found = options.find((r) => r.id === rowId);
    if (!found) return;
    const meta = (found.metadata ?? {}) as Record<string, unknown>;
    const identity = (meta.identity ?? {}) as Record<string, unknown>;
    const rawSex = String(meta.sex ?? identity.sex ?? current.sex ?? "neutral").toLowerCase();
    const sex: "male" | "female" | "neutral" =
      rawSex === "male" || rawSex === "female" ? rawSex : "neutral";
    let voiceId = String(meta.voiceId ?? identity.voiceId ?? (sex === "female" ? "alice" : "george"));
    const taken = getTakenVoicesExcluding(current.roleKey);
    if (taken.some((t) => normalizeVoiceId(t) === normalizeVoiceId(voiceId))) {
      voiceId = findDistinctAlternativeVoice(taken, sex, voiceId);
    }
    onChange({
      ...current,
      personaClass: extractPersonaClass(found.role_key, meta),
      displayName: found.display_name ?? current.displayName,
      sex,
      voiceId,
      imageUrl: found.image_url ?? "",
      behaviorPrompt: found.behavior_prompt ?? current.behaviorPrompt ?? "",
      sourcePersonaId: `global:${found.id}`,
    });
  };

  const renderRoleIcon = (role: SelectableCasePersonaRole) => {
    switch (role) {
      case "owner":
        return <User className="h-4 w-4" />;
      case "veterinary-nurse":
        return <Stethoscope className="h-4 w-4" />;
      case "veterinarian":
        return <GraduationCap className="h-4 w-4" />;
      case "lab-technician":
        return <FlaskConical className="h-4 w-4" />;
    }
  };

  return (
    <div id="case-personas-section" className="rounded-lg border border-border p-6 bg-card space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Case Personas</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Choose which AI personas participate in this case. Toggle any standard role below or click{" "}
            <strong>Add a Persona</strong> to include as many additional personas as you need (e.g. Yard Manager, specialist vet, co-owner, or tutor).
          </p>
        </div>
        {canModifyAdditional && (
          <Button
            type="button"
            size="sm"
            onClick={handleAddPersona}
            data-testid="add-case-persona-btn"
          >
            <UserPlus className="mr-1.5 h-4 w-4" />
            Add a Persona
          </Button>
        )}
      </div>

      {/* Role Selector Toggles */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {SELECTABLE_CASE_PERSONAS.map((item) => {
          const active = isSelected(item.role);
          return (
            <button
              key={item.role}
              type="button"
              role="checkbox"
              aria-checked={active}
              disabled={readOnly}
              onClick={() => {
                if (!readOnly) onToggleRole(item.role);
              }}
              className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                active
                  ? "border-primary bg-primary/8 text-foreground"
                  : "border-border bg-background/50 text-muted-foreground hover:bg-muted/40"
              } ${readOnly ? "opacity-80 cursor-default hover:bg-transparent" : ""}`}
            >
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/40 bg-background"
                }`}
              >
                {active && <Check className="h-3.5 w-3.5" />}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  {renderRoleIcon(item.role)}
                  {item.label}
                </span>
                <span className="block text-xs text-muted-foreground mt-0.5">
                  {item.shortDesc}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {totalSelectedCount === 0 && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-400/60 rounded-md text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
          <p>Select at least one persona above or click Add a Persona (e.g. Yard Manager, Client / Owner, Veterinary Nurse, or Veterinarian / Tutor) to participate in this case.</p>
        </div>
      )}

      {voiceValidationError && (
        <div className="flex items-start gap-2.5 p-3.5 bg-destructive/15 border border-destructive/30 rounded-md text-sm text-destructive font-medium">
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Voice Conflict Detected</p>
            <p className="text-xs mt-0.5">{voiceValidationError}</p>
          </div>
        </div>
      )}

      {/* Render editors ONLY for selected personas */}
      {selectedRoles.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          {isSelected("owner") && (
            <div>
              <h3 className="font-medium mb-3 text-lg">Animal Owner / Caretaker</h3>
              <PersonaEditor
                role="owner"
                caseId={caseId}
                value={ownerConfig}
                onChange={onOwnerChange}
                readOnly={readOnly}
                takenVoiceIds={getTakenVoicesExcluding("owner")}
                otherPersonaRoleName="another selected persona"
                libraryOptions={ownerLibraryOptions}
              />
            </div>
          )}

          {isSelected("veterinary-nurse") && (
            <div>
              <div className="flex items-center gap-2 mb-3">
                <h3 className="font-medium text-lg">Veterinary Nurse</h3>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                    nurseSpecialization
                      ? "bg-blue-100 text-blue-700"
                      : "bg-destructive/15 text-destructive"
                  }`}
                >
                  {nurseSpecialization
                    ? `Species Specialist (${species || String(nurseSpecialization.speciesKey ?? "Equine")})`
                    : `No nurse configured for ${species || "unspecified species"}`}
                </span>
              </div>
              {nurseSpecialization ? (
                <PersonaEditor
                  role="nurse"
                  caseId={caseId}
                  value={nurseConfig}
                  onChange={onNurseChange}
                  readOnly={true}
                  specializationData={nurseSpecialization}
                  takenVoiceIds={getTakenVoicesExcluding("veterinary-nurse")}
                  otherPersonaRoleName="another selected persona"
                />
              ) : (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive space-y-1.5">
                  <div className="font-semibold flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Species-Specialized Nurse Required
                  </div>
                  <p className="text-xs leading-relaxed">
                    No species-specialized nurse is configured for{" "}
                    <strong>{species || "this case's species"}</strong>. Because veterinary nurses provide
                    species-specific vital and laboratory reference ranges, an unspecialized nurse cannot be used.
                    Select a supported species, configure a nurse under{" "}
                    <strong>Admin → Personas → Nurses</strong>, or uncheck Veterinary Nurse.
                  </p>
                </div>
              )}
            </div>
          )}

          {isSelected("veterinarian") && (
            <CustomPersonaCard
              title="Veterinarian / Clinical Tutor"
              badgeLabel={PERSONA_CLASS_BY_ID[vetConfig.personaClass]?.label ?? "Veterinarian"}
              config={vetConfig}
              onChange={onVetChange}
              libraryOptions={vetLibraryOptions}
              onPickLibrary={(id) => applyLibrarySelection(id, vetLibraryOptions, vetConfig, onVetChange)}
              takenVoiceIds={getTakenVoicesExcluding("veterinarian")}
              placeholderName="e.g. Aaron Smith"
              readOnly={readOnly}
            />
          )}

          {isSelected("lab-technician") && (
            <CustomPersonaCard
              title="Lab Technician / Assistant"
              badgeLabel={PERSONA_CLASS_BY_ID[techConfig.personaClass]?.label ?? "Lab Technician"}
              config={techConfig}
              onChange={onTechChange}
              libraryOptions={techLibraryOptions}
              onPickLibrary={(id) => applyLibrarySelection(id, techLibraryOptions, techConfig, onTechChange)}
              takenVoiceIds={getTakenVoicesExcluding("lab-technician")}
              placeholderName="e.g. Alex Taylor"
              readOnly={readOnly}
            />
          )}
        </div>
      )}
      {/* Additional Personas (indefinite count: Yard Manager, second Vet, Assistant, etc.) */}
      {(additionalPersonas.length > 0 || canModifyAdditional) && (
        <div className="space-y-4 pt-4 border-t border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold">
                Additional Personas {additionalPersonas.length > 0 ? `(${additionalPersonas.length})` : ""}
              </h3>
              <p className="text-xs text-muted-foreground">
                Add any number of extra personas — choose the Persona Type first, then select a saved individual from the Persona Library or customise them for this case.
              </p>
            </div>
          </div>

          {additionalPersonas.length > 0 && (
            <div className="grid gap-6 lg:grid-cols-2">
              {additionalPersonas.map((personaItem, index) => {
                const otherRoleKeys = additionalPersonas
                  .filter((_, idx) => idx !== index)
                  .map((p) => p.roleKey);
                return (
                  <AdditionalPersonaCard
                    key={index}
                    index={index}
                    config={personaItem}
                    libraryPersonas={libraryPersonas}
                    takenVoiceIds={getTakenVoicesExcluding(`additional:${index}`)}
                    otherRoleKeys={otherRoleKeys}
                    readOnly={readOnly}
                    canRemove={canModifyAdditional}
                    onChange={(next) => handleUpdateAdditionalPersona(index, next)}
                    onRemove={() => handleRemoveAdditionalPersona(index)}
                  />
                );
              })}
            </div>
          )}

          {canModifyAdditional && additionalPersonas.length > 0 && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleAddPersona}
                data-testid="add-another-persona-btn"
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Add another persona
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AdditionalPersonaCard({
  index,
  config,
  libraryPersonas,
  takenVoiceIds,
  otherRoleKeys,
  readOnly,
  canRemove,
  onChange,
  onRemove,
}: {
  index: number;
  config: CustomCasePersonaConfig;
  libraryPersonas: LibraryPersonaRow[];
  takenVoiceIds: string[];
  otherRoleKeys: string[];
  readOnly: boolean;
  canRemove: boolean;
  onChange: (next: CustomCasePersonaConfig) => void;
  onRemove: () => void;
}) {
  const isTypeChosen = config.typeSelected !== false;
  const classDef = PERSONA_CLASS_BY_ID[config.personaClass];
  const matchingLibrary = isTypeChosen
    ? libraryPersonas.filter(
        (row) => extractPersonaClass(row.role_key, row.metadata) === config.personaClass,
      )
    : [];

  const availableVoices = VOICE_PRESETS.filter((v) => {
    if (config.sex === "neutral") return true;
    return v.gender === config.sex || v.gender === "neutral";
  });

  const hasVoiceConflict =
    Boolean(config.voiceId) &&
    takenVoiceIds.some((t) => normalizeVoiceId(t) === normalizeVoiceId(config.voiceId));

  const selectedLibraryId = config.sourcePersonaId
    ? config.sourcePersonaId.replace(/^global:/, "")
    : "__custom__";

  const handleSelectType = (rawType: string) => {
    if (!rawType) return;
    const nextClass = rawType as PersonaClassId;
    const nextRoleKey = buildAdditionalPersonaRoleKey(
      nextClass,
      config.displayName,
      otherRoleKeys,
    );
    onChange({
      ...config,
      personaClass: nextClass,
      roleKey: nextRoleKey,
      sourcePersonaId: undefined,
      typeSelected: true,
    });
  };

  const handleSelectIndividual = (rawId: string) => {
    if (!rawId || rawId === "__custom__") {
      onChange({
        ...config,
        sourcePersonaId: undefined,
        typeSelected: true,
      });
      return;
    }
    const found = matchingLibrary.find((r) => r.id === rawId);
    if (!found) return;
    const meta = (found.metadata ?? {}) as Record<string, unknown>;
    const identity = (meta.identity ?? {}) as Record<string, unknown>;
    const rawSex = String(meta.sex ?? identity.sex ?? config.sex ?? "neutral").toLowerCase();
    const sex: "male" | "female" | "neutral" =
      rawSex === "male" || rawSex === "female" ? rawSex : "neutral";
    let voiceId = String(meta.voiceId ?? identity.voiceId ?? (sex === "female" ? "alice" : "george"));
    if (takenVoiceIds.some((t) => normalizeVoiceId(t) === normalizeVoiceId(voiceId))) {
      voiceId = findDistinctAlternativeVoice(takenVoiceIds, sex, voiceId);
    }
    const nextName = found.display_name || config.displayName;
    const nextClass = extractPersonaClass(found.role_key, meta);
    const nextRoleKey = buildAdditionalPersonaRoleKey(nextClass, nextName, otherRoleKeys);
    onChange({
      ...config,
      roleKey: nextRoleKey,
      personaClass: nextClass,
      displayName: nextName,
      sex,
      voiceId,
      imageUrl: found.image_url ?? "",
      behaviorPrompt: found.behavior_prompt ?? config.behaviorPrompt ?? "",
      sourcePersonaId: found.id.startsWith("nurse-spec:") ? found.id : `global:${found.id}`,
      typeSelected: true,
    });
  };

  const handleNameChange = (nextName: string) => {
    const nextRoleKey = buildAdditionalPersonaRoleKey(
      config.personaClass,
      nextName,
      otherRoleKeys,
    );
    onChange({
      ...config,
      displayName: nextName,
      roleKey: nextRoleKey,
    });
  };

  if (readOnly) {
    const voiceLabel =
      VOICE_PRESETS.find((v) => v.id === config.voiceId)?.label ?? config.voiceId ?? "Not set";
    return (
      <div className="space-y-3" data-testid={`additional-persona-card-${index}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <PersonaPicture name={config.displayName} url={config.imageUrl} />
            <h4 className="font-medium text-base truncate">
              {config.displayName || classDef?.label || `Additional Persona #${index + 1}`}
            </h4>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${
                classDef?.badgeClassName ?? "bg-muted text-muted-foreground"
              }`}
            >
              {classDef?.label ?? config.personaClass}
            </span>
          </div>
          {canRemove && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`Remove persona ${config.displayName || index + 1}`}
              className="text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:border-red-800 dark:hover:bg-red-950/40"
              onClick={onRemove}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              Remove
            </Button>
          )}
        </div>
        <div className="p-4 border rounded-lg bg-muted/30 space-y-2 text-sm">
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span className="capitalize">Gender: {config.sex || "neutral"}</span>
            <span>Voice: {voiceLabel}</span>
            <span>Role key: <code>{config.roleKey}</code></span>
          </div>
          {config.behaviorPrompt ? (
            <p className="text-xs text-muted-foreground whitespace-pre-wrap pt-1 border-t border-border/50">
              {config.behaviorPrompt}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground italic">No custom instructions set.</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="space-y-3 rounded-lg border border-border bg-muted/20 p-4"
      data-testid={`additional-persona-card-${index}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h4 className="font-medium text-base truncate">
            {config.displayName || (isTypeChosen ? classDef?.label : `New Persona #${index + 1}`)}
          </h4>
          {isTypeChosen && classDef && (
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${classDef.badgeClassName}`}>
              {classDef.shortLabel}
            </span>
          )}
        </div>
        {canRemove && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`Remove persona ${config.displayName || index + 1}`}
            className="text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:border-red-800 dark:hover:bg-red-950/40"
            onClick={onRemove}
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            Remove
          </Button>
        )}
      </div>

      {/* Step 1: Persona Type -> Step 2: Individual Persona from Library */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label htmlFor={`additional-persona-type-${index}`} className="text-xs font-medium">
            1. Persona Type
          </Label>
          <select
            id={`additional-persona-type-${index}`}
            value={isTypeChosen ? config.personaClass : ""}
            onChange={(e) => handleSelectType(e.target.value)}
            className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="" disabled>
              Select persona type...
            </option>
            {PERSONA_CLASSES.map((cls) => {
              const count = libraryPersonas.filter(
                (r) => extractPersonaClass(r.role_key, r.metadata) === cls.id,
              ).length;
              return (
                <option key={cls.id} value={cls.id}>
                  {cls.label}{count > 0 ? ` (${count} saved)` : ""}
                </option>
              );
            })}
          </select>
        </div>

        <div>
          <Label htmlFor={`additional-persona-individual-${index}`} className="text-xs font-medium">
            2. Select Individual Persona
          </Label>
          <select
            id={`additional-persona-individual-${index}`}
            value={isTypeChosen ? selectedLibraryId : ""}
            disabled={!isTypeChosen}
            onChange={(e) => handleSelectIndividual(e.target.value)}
            className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
          >
            {!isTypeChosen ? (
              <option value="">Choose a persona type first...</option>
            ) : (
              <>
                <option value="__custom__">
                  {matchingLibrary.length > 0
                    ? "Custom persona (enter details below)"
                    : "No saved personas of this type — enter custom details below"}
                </option>
                {matchingLibrary.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.display_name || row.role_key}
                  </option>
                ))}
              </>
            )}
          </select>
        </div>
      </div>

      {isTypeChosen && (
        <>
          <PersonaPicture name={config.displayName} url={config.imageUrl} onChange={imageUrl => onChange({ ...config, imageUrl })} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor={`additional-persona-name-${index}`} className="text-xs font-medium">
                Display Name
              </Label>
              <Input
                id={`additional-persona-name-${index}`}
                value={config.displayName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={
                  config.personaClass === "producer"
                    ? "e.g. Sarah Jenkins (Yard Manager)"
                    : `e.g. ${classDef?.label ?? "Persona"} name`
                }
                className="mt-1"
              />
            </div>

            <div>
              <Label htmlFor={`additional-persona-sex-${index}`} className="text-xs font-medium">
                Gender
              </Label>
              <select
                id={`additional-persona-sex-${index}`}
                value={config.sex}
                onChange={(e) => {
                  const nextSex = e.target.value as "male" | "female" | "neutral";
                  let nextVoice = nextSex === "female" ? "alice" : "george";
                  if (takenVoiceIds.some((t) => normalizeVoiceId(t) === normalizeVoiceId(nextVoice))) {
                    nextVoice = findDistinctAlternativeVoice(takenVoiceIds, nextSex, nextVoice);
                  }
                  onChange({ ...config, sex: nextSex, voiceId: nextVoice });
                }}
                className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="neutral">Neutral</option>
              </select>
            </div>
          </div>

          <div>
            <Label htmlFor={`additional-persona-voice-${index}`} className="text-xs font-medium">
              Voice
            </Label>
            <select
              id={`additional-persona-voice-${index}`}
              value={config.voiceId}
              onChange={(e) => onChange({ ...config, voiceId: e.target.value })}
              className={`mt-1 flex h-10 w-full rounded-md border bg-background px-3 py-2 text-sm ${
                hasVoiceConflict ? "border-destructive" : "border-input"
              }`}
            >
              {availableVoices.map((voice) => {
                const isTaken = takenVoiceIds.some(
                  (t) => normalizeVoiceId(t) === normalizeVoiceId(voice.id),
                );
                return (
                  <option key={voice.id} value={voice.id}>
                    {isTaken ? `${voice.label} (In use by another persona)` : voice.label}
                  </option>
                );
              })}
            </select>
            {hasVoiceConflict && (
              <p className="text-xs text-destructive mt-1">
                This voice is already in use by another selected persona. Please choose a different voice.
              </p>
            )}
          </div>

          <div>
            <Label htmlFor={`additional-persona-behavior-${index}`} className="text-xs font-medium">
              Case-Specific Role &amp; Behaviour Instructions
            </Label>
            <Textarea
              id={`additional-persona-behavior-${index}`}
              value={config.behaviorPrompt}
              onChange={(e) => onChange({ ...config, behaviorPrompt: e.target.value })}
              rows={4}
              placeholder={
                config.personaClass === "producer"
                  ? "Describe what this yard manager knows about the yard, biosecurity, turnout/isolation boxes, other horses, and how they interact with the student..."
                  : "Describe this persona's background, role in this case, and how they interact with the student..."
              }
              className="mt-1 text-sm"
            />
          </div>
        </>
      )}
    </div>
  );
}

function CustomPersonaCard({
  title,
  badgeLabel,
  config,
  onChange,
  libraryOptions,
  onPickLibrary,
  takenVoiceIds,
  placeholderName,
  readOnly = false,
}: {
  title: string;
  badgeLabel: string;
  config: CustomCasePersonaConfig;
  onChange: (next: CustomCasePersonaConfig) => void;
  libraryOptions: LibraryPersonaRow[];
  onPickLibrary: (libraryId: string) => void;
  takenVoiceIds: string[];
  placeholderName: string;
  readOnly?: boolean;
}) {
  const availableVoices = VOICE_PRESETS.filter((v) => {
    if (config.sex === "neutral") return true;
    return v.gender === config.sex || v.gender === "neutral";
  });

  const hasVoiceConflict =
    Boolean(config.voiceId) &&
    takenVoiceIds.some((t) => normalizeVoiceId(t) === normalizeVoiceId(config.voiceId));

  if (readOnly) {
    const voiceLabel =
      VOICE_PRESETS.find((v) => v.id === config.voiceId)?.label ?? config.voiceId ?? "Not set";
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <PersonaPicture name={config.displayName} url={config.imageUrl} />
          <h3 className="font-medium text-lg">{title}</h3>
          <span className="text-xs bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 px-2 py-0.5 rounded-full font-medium">
            {badgeLabel}
          </span>
        </div>
        <div className="p-4 border rounded-lg bg-muted/30 space-y-2 text-sm">
          <div className="font-semibold text-base">
            {config.displayName || title}
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span className="capitalize">Gender: {config.sex || "neutral"}</span>
            <span>Voice: {voiceLabel}</span>
          </div>
          {config.behaviorPrompt ? (
            <p className="text-xs text-muted-foreground whitespace-pre-wrap pt-1 border-t border-border/50">
              {config.behaviorPrompt}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground italic">No custom description set.</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="font-medium text-lg">{title}</h3>
        <span className="text-xs bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 px-2 py-0.5 rounded-full font-medium">
          {badgeLabel}
        </span>
      </div>

      <div className="p-4 border rounded-lg bg-muted/20 space-y-4">
        <PersonaPicture name={config.displayName} url={config.imageUrl} onChange={imageUrl => onChange({ ...config, imageUrl })} />
        {libraryOptions.length > 0 && (
          <div>
            <Label className="text-xs font-medium">Choose from Saved Personas Library</Label>
            <Select
              value={config.sourcePersonaId?.replace(/^global:/, "") ?? ""}
              onValueChange={onPickLibrary}
            >
              <SelectTrigger className="mt-1">
                <SelectValue placeholder={`Select a saved ${title.toLowerCase()} (e.g. Aaron Smith)...`} />
              </SelectTrigger>
              <SelectContent>
                {libraryOptions.map((row) => {
                  const cls = extractPersonaClass(row.role_key, row.metadata);
                  return (
                    <SelectItem key={row.id} value={row.id}>
                      {row.display_name || row.role_key} ({PERSONA_CLASS_BY_ID[cls]?.shortLabel ?? cls})
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label className="text-xs font-medium">Display Name</Label>
            <Input
              value={config.displayName}
              onChange={(e) => onChange({ ...config, displayName: e.target.value })}
              placeholder={placeholderName}
              className="mt-1"
            />
          </div>

          <div>
            <Label className="text-xs font-medium">Gender</Label>
            <Select
              value={config.sex}
              onValueChange={(v) => {
                const nextSex = v as "male" | "female" | "neutral";
                let nextVoice = nextSex === "female" ? "alice" : "george";
                if (takenVoiceIds.some((t) => normalizeVoiceId(t) === normalizeVoiceId(nextVoice))) {
                  nextVoice = findDistinctAlternativeVoice(takenVoiceIds, nextSex, nextVoice);
                }
                onChange({ ...config, sex: nextSex, voiceId: nextVoice });
              }}
            >
              <SelectTrigger className="mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="male">Male</SelectItem>
                <SelectItem value="female">Female</SelectItem>
                <SelectItem value="neutral">Neutral</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div>
          <Label className="text-xs font-medium">Voice</Label>
          <Select
            value={config.voiceId}
            onValueChange={(v) => onChange({ ...config, voiceId: v })}
          >
            <SelectTrigger className={`mt-1 ${hasVoiceConflict ? "border-destructive" : ""}`}>
              <SelectValue placeholder="Select voice" />
            </SelectTrigger>
            <SelectContent>
              {availableVoices.map((voice) => {
                const isTaken = takenVoiceIds.some(
                  (t) => normalizeVoiceId(t) === normalizeVoiceId(voice.id)
                );
                return (
                  <SelectItem key={voice.id} value={voice.id}>
                    {isTaken ? `${voice.label} (In use by another persona)` : voice.label}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          {hasVoiceConflict && (
            <p className="text-xs text-destructive mt-1">
              This voice is already in use by another selected persona. Please choose a different voice.
            </p>
          )}
        </div>

        <div>
          <Label className="text-xs font-medium">Persona Description / Role Prompt</Label>
          <Textarea
            value={config.behaviorPrompt}
            onChange={(e) => onChange({ ...config, behaviorPrompt: e.target.value })}
            rows={4}
            placeholder="Describe this persona's background, clinical role, and how they interact with the student..."
            className="mt-1 text-sm"
          />
        </div>
      </div>
    </div>
  );
}
