"use client";

import React, { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AlertTriangle, Check, FlaskConical, GraduationCap, Stethoscope, User } from "lucide-react";
import { getAccessToken } from "@/lib/auth-headers";
import { VOICE_PRESETS } from "@/features/speech/services/voiceMap";
import { PersonaEditor, type PersonaConfig } from "@/features/personas/components/PersonaEditor";
import {
  extractPersonaClass,
  isLibraryPersonaRow,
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

export interface CustomCasePersonaConfig {
  roleKey: SelectableCasePersonaRole;
  personaClass: PersonaClassId;
  displayName: string;
  sex: "male" | "female" | "neutral";
  voiceId: string;
  imageUrl: string;
  behaviorPrompt: string;
  sourcePersonaId?: string;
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
  voiceValidationError,
  readOnly = false,
}: CasePersonaSelectorProps) {
  const [libraryPersonas, setLibraryPersonas] = useState<LibraryPersonaRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function loadLibrary() {
      try {
        const token = await getAccessToken().catch(() => null);
        const res = await fetch("/api/global-personas", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => ({ personas: [] }));
        if (!cancelled && Array.isArray(data.personas)) {
          setLibraryPersonas(data.personas.filter((p: LibraryPersonaRow) => isLibraryPersonaRow(p)));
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

  const getTakenVoicesExcluding = (excludeRole: SelectableCasePersonaRole): string[] => {
    const voices: string[] = [];
    if (excludeRole !== "owner" && isSelected("owner") && ownerConfig.voiceId) {
      voices.push(ownerConfig.voiceId);
    }
    if (excludeRole !== "veterinary-nurse" && isSelected("veterinary-nurse") && nurseConfig.voiceId) {
      voices.push(nurseConfig.voiceId);
    }
    if (excludeRole !== "veterinarian" && isSelected("veterinarian") && vetConfig.voiceId) {
      voices.push(vetConfig.voiceId);
    }
    if (excludeRole !== "lab-technician" && isSelected("lab-technician") && techConfig.voiceId) {
      voices.push(techConfig.voiceId);
    }
    return voices;
  };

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
      imageUrl: found.image_url ?? current.imageUrl ?? "",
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
      <div>
        <h2 className="text-xl font-semibold">Case Personas</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Choose which AI personas participate in this case. You can include any combination — for example, a Veterinarian only (e.g. Aaron Smith), Owner + Nurse, or Owner + Vet.
        </p>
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

      {selectedRoles.length === 0 && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-400/60 rounded-md text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
          <p>Select at least one persona above (e.g. Client / Owner, Veterinary Nurse, or Veterinarian / Tutor) to participate in this case.</p>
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
