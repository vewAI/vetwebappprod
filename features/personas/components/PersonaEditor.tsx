"use client";

import React, { useEffect, useState, useCallback, useMemo } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PersonaPicture } from "./PersonaPicture";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/lib/supabase";
import { VOICE_PRESETS, type VoicePreset } from "@/features/speech/services/voiceMap";
import { speakRemote, stopActiveTtsPlayback } from "@/features/speech/services/ttsService";
import { Play, Square, Loader2, User, Mic, Pencil, ChevronDown, ChevronRight, Expand, AlertTriangle } from "lucide-react";
import type { PersonaSex } from "@/features/personas/models/persona";
import type { BundledTestsMap } from "@/features/personas/utils/bundledTests";
import { LabReferenceRangesTable } from "@/features/personas/components/LabReferenceRangesTable";
import { findDistinctAlternativeVoice, normalizeVoiceId } from "@/features/personas/utils/personaVoiceValidation";
import {
  CaseMentalStateFields,
  OwnerPersonalityFields,
} from "@/features/personas/components/OwnerBehaviorProfileFields";
import {
  extractOwnerPersonality,
  hasActiveOwnerBehaviorProfile,
  summarizeOwnerBehaviorProfile,
  type CaseMentalStateProfile,
  type OwnerPersonalityProfile,
} from "@/features/personas/utils/ownerBehaviorProfile";
import type { LibraryPersonaRow } from "@/features/personas/components/PersonaLibrarySection";

// Avatar templates fetched from existing case_personas
type AvatarTemplate = {
  id: string;
  imageUrl: string;
  displayName: string;
  sex?: PersonaSex | null;
  voiceId?: string;
};

// The persona configuration that gets saved
export type PersonaConfig = {
  imageUrl: string;
  displayName: string;
  sex: PersonaSex;
  voiceId: string;
  /** Reference to source persona (for copying data) */
  sourcePersonaId?: string;
  /** Custom behavior prompt that defines persona personality and responses */
  behaviorPrompt?: string;
  /** Layer 1: Enduring owner personality profile (inherited from library or configured per case) */
  ownerPersonality?: OwnerPersonalityProfile;
  /** Layer 2: Case-specific situational mental/emotional state for this encounter */
  caseMentalState?: CaseMentalStateProfile;
};

type PersonaEditorProps = {
  role: "owner" | "nurse";
  caseId: string;
  /** Current configuration */
  value: Partial<PersonaConfig>;
  /** Called when any field changes */
  onChange: (config: PersonaConfig) => void;
  /** Read-only mode (view mode) */
  readOnly?: boolean;
  /** Nurse specialization data for read-only display */
  specializationData?: Record<string, unknown> | null;
  /** Voice IDs already in use by other personas in this case */
  takenVoiceIds?: string[];
  /** Label for other persona in conflict messages (e.g. "Veterinary Nurse") */
  otherPersonaRoleName?: string;
  /** Optional reusable owner/producer personas from global_personas for quick selection */
  libraryOptions?: LibraryPersonaRow[];
};

/**
 * Comprehensive persona editor for case-viewer.
 * Allows admins to configure image, name, gender, and voice for a persona.
 * All selections persist to case_personas and are used for all attempts.
 */
export function PersonaEditor({
  role,
  caseId,
  value,
  onChange,
  readOnly,
  specializationData,
  takenVoiceIds,
  otherPersonaRoleName,
  libraryOptions,
}: PersonaEditorProps) {
  const [avatarTemplates, setAvatarTemplates] = useState<AvatarTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [genderFilter, setGenderFilter] = useState<"all" | "male" | "female">("all");
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [behaviorProfileOpen, setBehaviorProfileOpen] = useState<boolean>(() =>
    hasActiveOwnerBehaviorProfile({
      personality: value.ownerPersonality,
      mentalState: value.caseMentalState,
    }),
  );
  const [behaviorPromptOpen, setBehaviorPromptOpen] = useState(false);
  const [expandedPromptOpen, setExpandedPromptOpen] = useState(false);

  // Current config with defaults
  const config: PersonaConfig = {
    imageUrl: value.imageUrl ?? "",
    displayName: value.displayName ?? (role === "owner" ? "Pet Owner" : "Veterinary Nurse"),
    sex: value.sex ?? "female",
    voiceId: value.voiceId ?? (role === "owner" ? "shimmer" : "nova"),
    sourcePersonaId: value.sourcePersonaId,
    behaviorPrompt: value.behaviorPrompt,
    ownerPersonality: value.ownerPersonality,
    caseMentalState: value.caseMentalState,
  };

  const handleSelectLibraryOwner = (rowId: string) => {
    const found = libraryOptions?.find((r) => r.id === rowId);
    if (!found) return;
    const meta = (found.metadata ?? {}) as Record<string, unknown>;
    const identity = (meta.identity ?? {}) as Record<string, unknown>;
    const rawSex = String(meta.sex ?? identity.sex ?? config.sex ?? "neutral").toLowerCase();
    const nextSex: PersonaSex =
      rawSex === "male" || rawSex === "female" ? rawSex : "neutral";
    let nextVoice = String(
      meta.voiceId ?? identity.voiceId ?? (nextSex === "female" ? "alice" : "george"),
    );
    if (
      takenVoiceIds &&
      takenVoiceIds.some((taken) => normalizeVoiceId(taken) === normalizeVoiceId(nextVoice))
    ) {
      nextVoice = findDistinctAlternativeVoice(takenVoiceIds, nextSex, nextVoice);
    }
    const inheritedPersonality = extractOwnerPersonality(meta);
    onChange({
      ...config,
      displayName: found.display_name ?? config.displayName,
      imageUrl: found.image_url ?? config.imageUrl,
      sex: nextSex,
      voiceId: nextVoice,
      behaviorPrompt: found.behavior_prompt ?? config.behaviorPrompt,
      sourcePersonaId: `global:${found.id}`,
      ownerPersonality: inheritedPersonality,
    });
    if (inheritedPersonality) {
      setBehaviorProfileOpen(true);
    }
  };

  const filteredTemplates = useMemo(() => {
    if (genderFilter === "all") return avatarTemplates;
    return avatarTemplates.filter((t) => (t.sex?.toLowerCase() ?? "") === genderFilter);
  }, [avatarTemplates, genderFilter]);

  const maleCount = useMemo(
    () => avatarTemplates.filter((t) => t.sex?.toLowerCase() === "male").length,
    [avatarTemplates]
  );
  const femaleCount = useMemo(
    () => avatarTemplates.filter((t) => t.sex?.toLowerCase() === "female").length,
    [avatarTemplates]
  );

  // Filter voices by gender
  const availableVoices = VOICE_PRESETS.filter((v) => {
    if (config.sex === "neutral") return true;
    return v.gender === config.sex || v.gender === "neutral";
  });

  // Ensure current voice is valid for selected gender
  useEffect(() => {
    if (readOnly) return;
    const currentVoice = VOICE_PRESETS.find((v) => v.id === config.voiceId);
    if (currentVoice && config.sex !== "neutral" && currentVoice.gender !== config.sex && currentVoice.gender !== "neutral") {
      // Voice doesn't match gender, pick a default
      const defaultVoice = availableVoices[0];
      if (defaultVoice) {
        onChange({ ...config, voiceId: defaultVoice.id });
      }
    }
  }, [config.sex]);

  // Fetch avatar templates when dialog opens
  useEffect(() => {
    if (!avatarDialogOpen) return;

    async function fetchTemplates() {
      setLoadingTemplates(true);
      try {
        const templates: AvatarTemplate[] = [];
        const seenUrls = new Set<string>();

        // Fetch from case_personas
        const rolePattern = role === "nurse" ? "veterinary-nurse%" : "owner%";
        const query = supabase
          .from("case_personas")
          .select("id, display_name, image_url, metadata")
          .ilike("role_key", rolePattern)
          .not("image_url", "is", null)
          .order("created_at", { ascending: false })
          .limit(100);

        const { data: personas, error } = await query;

        if (error) {
          console.error("Failed to fetch persona templates", error);
        } else if (personas) {
          personas.forEach((p) => {
            if (p.image_url && !seenUrls.has(p.image_url)) {
              seenUrls.add(p.image_url);
              const meta = (p.metadata ?? {}) as Record<string, unknown>;
              const identity = meta.identity as Record<string, unknown> | undefined;
              templates.push({
                id: p.id,
                imageUrl: p.image_url,
                displayName: p.display_name || (role === "nurse" ? "Nurse" : "Owner"),
                sex: (identity?.sex ?? meta.sex) as PersonaSex | undefined,
                voiceId: (identity?.voiceId ?? meta.voiceId) as string | undefined,
              });
            }
          });
        }

        // Also fetch from global_personas (pool contains both male and female templates)
        const globalQuery = supabase
          .from("global_personas")
          .select("id, display_name, image_url, metadata")
          .ilike("role_key", rolePattern)
          .not("image_url", "is", null)
          .limit(100);

        const { data: globalPersonas } = await globalQuery;
        if (globalPersonas) {
          globalPersonas.forEach((p) => {
            if (p.image_url && !seenUrls.has(p.image_url)) {
              seenUrls.add(p.image_url);
              const meta = (p.metadata ?? {}) as Record<string, unknown>;
              const identity = meta.identity as Record<string, unknown> | undefined;
              templates.push({
                id: `global:${p.id}`,
                imageUrl: p.image_url,
                displayName: p.display_name || (role === "nurse" ? "Nurse" : "Owner"),
                sex: (identity?.sex ?? meta.sex) as PersonaSex | undefined,
                voiceId: (identity?.voiceId ?? meta.voiceId) as string | undefined,
              });
            }
          });
        }

        setAvatarTemplates(templates);
      } catch (err) {
        console.error("Failed to fetch templates", err);
      } finally {
        setLoadingTemplates(false);
      }
    }

    void fetchTemplates();
  }, [role, avatarDialogOpen]);

  // Preview voice
  const handlePreviewVoice = useCallback(async () => {
    if (previewPlaying) {
      stopActiveTtsPlayback();
      setPreviewPlaying(false);
      return;
    }

    setPreviewLoading(true);
    setPreviewPlaying(true);
    try {
      const sampleText = role === "owner"
        ? `Hello, I'm ${config.displayName}. I'm here with my pet today.`
        : `Good morning, I'm ${config.displayName}. How can I help you today?`;

      const audio = await speakRemote(sampleText, config.voiceId, {
        metadata: {
          sex: config.sex,
          roleKey: role === "nurse" ? "veterinary-nurse" : "owner",
          voiceId: config.voiceId,
        },
      });
      // Listen for when audio ends
      audio.addEventListener("ended", () => setPreviewPlaying(false));
      audio.addEventListener("error", () => setPreviewPlaying(false));
    } catch (err) {
      console.error("Voice preview failed", err);
      setPreviewPlaying(false);
    } finally {
      setPreviewLoading(false);
    }
  }, [config.displayName, config.voiceId, config.sex, previewPlaying, role]);

  // Select avatar template
  const handleSelectTemplate = (template: AvatarTemplate) => {
    const templateSex = template.sex ?? config.sex;
    let voiceId = template.voiceId;
    const currentVoice = VOICE_PRESETS.find((v) => v.id === voiceId);
    if (!currentVoice || (templateSex !== "neutral" && currentVoice.gender !== templateSex && currentVoice.gender !== "neutral")) {
      const matchingVoice = VOICE_PRESETS.find((v) => v.gender === templateSex && v.accent === "british") ??
        VOICE_PRESETS.find((v) => v.gender === templateSex);
      voiceId = matchingVoice?.id ?? (templateSex === "male" ? "george" : "alice");
    }

    // If template's voice conflicts with another persona in this case, auto-select a non-conflicting alternative
    if (voiceId && takenVoiceIds && takenVoiceIds.some((taken) => normalizeVoiceId(taken) === normalizeVoiceId(voiceId))) {
      voiceId = findDistinctAlternativeVoice(takenVoiceIds, templateSex, voiceId);
    }

    onChange({
      ...config,
      imageUrl: template.imageUrl,
      displayName: template.displayName,
      sex: templateSex,
      voiceId: voiceId ?? config.voiceId,
      sourcePersonaId: template.id.startsWith("global:") ? template.id : `case:${template.id}`,
    });
    setAvatarDialogOpen(false);
  };

  // Read-only view
  if (readOnly) {
    const specData = specializationData;
    const effectiveImageUrl = config.imageUrl || (specData as any)?.imageUrl;
    const effectiveDisplayName = config.displayName || (specData as any)?.displayName || (role === "nurse" ? "Veterinary Nurse" : "Owner");
    const effectiveSex = config.sex || (specData as any)?.sex;
    const effectiveVoiceId = config.voiceId || (specData as any)?.voiceId;
    const vitalRanges = specData?.vitalReferenceRanges as Record<string, string> | undefined;
    const labRanges = specData?.labReferenceRanges as Record<string, string> | undefined;
    const bundles = (specData?.bundledTests ?? {}) as BundledTestsMap;
    const pathologies = specData?.commonPathologies as string[] | undefined;
    const skills = specData?.skills as Array<{ name: string; category?: string }> | undefined;

    return (
      <div className="p-4 border rounded-lg bg-muted/30 space-y-3">
        <div className="flex items-start gap-4">
          {effectiveImageUrl ? (
            <div className="relative h-20 w-20 overflow-hidden rounded-full border-2 border-primary/20 flex-shrink-0">
              <Image
                src={effectiveImageUrl}
                alt={effectiveDisplayName}
                fill
                className="object-cover"
                unoptimized
              />
            </div>
          ) : (
            <div className="h-20 w-20 rounded-full border-2 border-dashed border-muted-foreground/30 flex items-center justify-center flex-shrink-0">
              <User className="h-8 w-8 text-muted-foreground/50" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <h4 className="font-medium text-lg truncate">{effectiveDisplayName}</h4>
            <div className="text-sm text-muted-foreground space-y-1 mt-1">
              <p>Gender: <span className="capitalize">{effectiveSex}</span></p>
              <p>Voice: {VOICE_PRESETS.find((v) => v.id === effectiveVoiceId)?.label ?? effectiveVoiceId}</p>
            </div>
          </div>
        </div>

        {/* Owner Behaviour Profile Summary (Read-Only) */}
        {role === "owner" &&
          hasActiveOwnerBehaviorProfile({
            personality: config.ownerPersonality,
            mentalState: config.caseMentalState,
          }) && (
            <div className="border-t pt-3 space-y-1.5">
              <h5 className="text-xs font-medium text-muted-foreground uppercase">
                Owner Behaviour Profile
              </h5>
              <div className="flex flex-wrap gap-1.5">
                {summarizeOwnerBehaviorProfile({
                  personality: config.ownerPersonality,
                  mentalState: config.caseMentalState,
                }).map((badge) => (
                  <span
                    key={badge}
                    className="text-xs bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200 px-2 py-0.5 rounded-full font-medium"
                  >
                    {badge}
                  </span>
                ))}
              </div>
              {config.caseMentalState?.situationalPressures?.length ? (
                <p className="text-xs text-muted-foreground">
                  <strong>Pressures:</strong>{" "}
                  {config.caseMentalState.situationalPressures.join("; ")}
                </p>
              ) : null}
              {config.caseMentalState?.unspokenWorry ? (
                <p className="text-xs text-muted-foreground">
                  <strong>Unspoken worry:</strong> {config.caseMentalState.unspokenWorry}
                </p>
              ) : null}
            </div>
          )}

        {/* Species Specialization Details */}
        {role === "nurse" && specData && (
          <div className="border-t pt-3 space-y-2">
            {skills && skills.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-muted-foreground uppercase mb-1">Specialized Skills</h5>
                <div className="flex flex-wrap gap-1">
                  {skills.map((s, i) => (
                    <span key={i} className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">{s.name}</span>
                  ))}
                </div>
              </div>
            )}
            {vitalRanges && Object.keys(vitalRanges).length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground font-medium text-xs">
                  Vital Ranges ({Object.keys(vitalRanges).length})
                </summary>
                <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 mt-1 ml-2">
                  {Object.entries(vitalRanges).map(([k, v]) => (
                    <span key={k} className="text-xs"><strong>{k}:</strong> {v}</span>
                  ))}
                </div>
              </details>
            )}
            {labRanges && Object.keys(labRanges).length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground font-medium text-xs">
                  Lab Reference Ranges ({Object.keys(labRanges).length})
                </summary>
                <div className="mt-1 ml-2">
                  <LabReferenceRangesTable ranges={labRanges} bundles={bundles} maxHeightClassName="max-h-32" />
                </div>
              </details>
            )}
            {pathologies && pathologies.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground font-medium text-xs">
                  Common Pathologies ({pathologies.length})
                </summary>
                <div className="flex flex-wrap gap-1 mt-1 ml-2">
                  {pathologies.map((p, i) => (
                    <span key={i} className="text-xs bg-muted px-2 py-0.5 rounded-full">{p}</span>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </div>
    );
  }

  // Edit mode
  return (
    <div className="space-y-4 p-4 border rounded-lg">
      {/* Reusable Owner Library Picker (Layer 1) */}
      {role === "owner" && libraryOptions && libraryOptions.length > 0 && (
        <div className="rounded-md border border-border bg-muted/25 p-3 space-y-1.5">
          <Label className="text-xs font-semibold">
            Load Owner from Persona Library (optional)
          </Label>
          <Select
            value={
              config.sourcePersonaId?.startsWith("global:")
                ? config.sourcePersonaId.slice("global:".length)
                : ""
            }
            onValueChange={handleSelectLibraryOwner}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Choose a reusable owner persona (imports name, voice & personality)..." />
            </SelectTrigger>
            <SelectContent>
              {libraryOptions.map((opt) => {
                const optMeta = (opt.metadata ?? {}) as Record<string, unknown>;
                const sp = typeof optMeta.speciesKey === "string" && optMeta.speciesKey ? ` · ${optMeta.speciesKey}` : "";
                return (
                  <SelectItem key={opt.id} value={opt.id}>
                    {opt.display_name || opt.role_key}
                    {sp}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">
            Imports the owner’s enduring personality from the Persona Library; set their case-specific mental state below.
          </p>
        </div>
      )}

      {/* Avatar Section */}
      <div className="flex items-start gap-4">
        <Dialog open={avatarDialogOpen} onOpenChange={setAvatarDialogOpen}>
          <DialogTrigger asChild>
            <button className="relative group">
              {config.imageUrl ? (
                <div className="relative h-24 w-24 overflow-hidden rounded-full border-2 border-primary/20 transition-all group-hover:border-primary">
                  <Image
                    src={config.imageUrl}
                    alt={config.displayName}
                    fill
                    className="object-cover"
                    unoptimized
                  />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <Pencil className="h-6 w-6 text-white" />
                  </div>
                </div>
              ) : (
                <div className="h-24 w-24 rounded-full border-2 border-dashed border-muted-foreground/30 flex items-center justify-center hover:border-primary transition-colors">
                  <div className="text-center">
                    <User className="h-8 w-8 text-muted-foreground/50 mx-auto" />
                    <span className="text-xs text-muted-foreground">Select</span>
                  </div>
                </div>
              )}
            </button>
          </DialogTrigger>
          <DialogContent className="max-w-4xl max-h-[85vh] flex flex-col">
            <DialogHeader>
              <DialogTitle>Select {role === "owner" ? "Owner" : "Nurse"} Persona</DialogTitle>
            </DialogHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b">
              <p className="text-sm text-muted-foreground">
                Choose a persona template. You can customize the name, gender, and voice after selection.
              </p>
              <div className="flex items-center gap-1 bg-muted p-1 rounded-md text-xs self-start sm:self-auto shrink-0">
                <button
                  type="button"
                  className={`px-3 py-1 rounded transition-colors ${
                    genderFilter === "all"
                      ? "bg-background font-semibold shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setGenderFilter("all")}
                >
                  All ({avatarTemplates.length})
                </button>
                <button
                  type="button"
                  className={`px-3 py-1 rounded transition-colors ${
                    genderFilter === "male"
                      ? "bg-background font-semibold shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setGenderFilter("male")}
                >
                  Male ({maleCount})
                </button>
                <button
                  type="button"
                  className={`px-3 py-1 rounded transition-colors ${
                    genderFilter === "female"
                      ? "bg-background font-semibold shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setGenderFilter("female")}
                >
                  Female ({femaleCount})
                </button>
              </div>
            </div>
            <div className="overflow-y-auto flex-1 py-2 pr-1">
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-4">
                {loadingTemplates ? (
                  <div className="col-span-full text-center py-8 text-muted-foreground">
                    <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />
                    Loading personas...
                  </div>
                ) : filteredTemplates.length === 0 ? (
                  <div className="col-span-full text-center py-8 text-muted-foreground">
                    No persona templates found for this filter.
                  </div>
                ) : (
                  filteredTemplates.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      className={`relative aspect-square overflow-hidden rounded-lg border-2 transition-all hover:border-primary hover:ring-2 hover:ring-primary/20 ${
                        config.imageUrl === template.imageUrl
                          ? "border-primary ring-2 ring-primary ring-offset-2"
                          : "border-muted"
                      }`}
                      title={`${template.displayName} (${template.sex ?? "unknown"})`}
                      onClick={() => handleSelectTemplate(template)}
                    >
                      <Image
                        src={template.imageUrl}
                        alt={template.displayName}
                        fill
                        className="object-cover"
                        unoptimized
                      />
                      <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 via-black/50 to-transparent p-2 text-left">
                        <p className="text-xs text-white truncate font-medium">{template.displayName}</p>
                        {template.sex && (
                          <span className="text-[10px] text-gray-300 capitalize">{template.sex}</span>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <div className="flex-1 space-y-3">
          <PersonaPicture hideThumbnail name={config.displayName} url={config.imageUrl}
            onChange={imageUrl => onChange({ ...config, imageUrl })} />
          {/* Name */}
          <div>
            <Label htmlFor={`${role}-name`} className="text-sm font-medium">
              Display Name
            </Label>
            <Input
              id={`${role}-name`}
              value={config.displayName}
              onChange={(e) => onChange({ ...config, displayName: e.target.value })}
              placeholder={role === "owner" ? "Pet Owner" : "Veterinary Nurse"}
              className="mt-1"
            />
          </div>

          {/* Gender */}
          <div>
            <Label htmlFor={`${role}-sex`} className="text-sm font-medium">
              Gender
            </Label>
            <Select
              value={config.sex}
              onValueChange={(val: string) => onChange({ ...config, sex: val as PersonaSex })}
            >
              <SelectTrigger id={`${role}-sex`} className="mt-1">
                <SelectValue placeholder="Select gender" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="female">Female</SelectItem>
                <SelectItem value="male">Male</SelectItem>
                <SelectItem value="neutral">Neutral</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Voice Section */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">Voice</Label>
        <div className="flex items-center gap-2">
          <Select
            value={config.voiceId}
            onValueChange={(val: string) => onChange({ ...config, voiceId: val })}
          >
            <SelectTrigger className="flex-1">
              <SelectValue placeholder="Select voice" />
            </SelectTrigger>
            <SelectContent>
              {availableVoices.map((voice) => {
                const isTaken = Boolean(
                  takenVoiceIds?.some(
                    (id) => id && normalizeVoiceId(id) === normalizeVoiceId(voice.id),
                  ),
                );
                return (
                  <SelectItem key={voice.id} value={voice.id}>
                    {voice.label} {isTaken ? `(In use by ${otherPersonaRoleName || "another persona"})` : ""}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="icon"
            onClick={handlePreviewVoice}
            disabled={previewLoading}
            title={previewPlaying ? "Stop preview" : "Preview voice"}
          >
            {previewLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : previewPlaying ? (
              <Square className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </Button>
        </div>
        {Boolean(
          config.voiceId &&
            takenVoiceIds?.some(
              (id) => id && normalizeVoiceId(id) === normalizeVoiceId(config.voiceId),
            ),
        ) && (
          <div className="flex items-start gap-2 p-2 bg-destructive/15 border border-destructive/30 rounded text-xs text-destructive mt-1 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <span>
                <strong>Voice Conflict:</strong> This voice is already assigned to the {otherPersonaRoleName || "another persona"}. The owner and nurse must have distinct voices so students can tell them apart. Please select a different voice.
              </span>
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {VOICE_PRESETS.find((v) => v.id === config.voiceId)?.accent ?? ""} accent,{" "}
          {VOICE_PRESETS.find((v) => v.id === config.voiceId)?.provider ?? ""} provider
        </p>
      </div>

      {/* Two-Layer Owner Behaviour Profile (Personality × Case Mental State) */}
      {role === "owner" && (
        <div className="space-y-2 border-t pt-4">
          <button
            type="button"
            className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors w-full"
            onClick={() => setBehaviorProfileOpen(!behaviorProfileOpen)}
          >
            {behaviorProfileOpen ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
            Owner Behaviour Profile (Personality × Case Mental State)
            {hasActiveOwnerBehaviorProfile({
              personality: config.ownerPersonality,
              mentalState: config.caseMentalState,
            }) && (
              <span className="text-xs bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 px-2 py-0.5 rounded-full ml-auto mr-2">
                Configured
              </span>
            )}
          </button>
          {behaviorProfileOpen && (
            <div className="space-y-4 mt-2">
              <div className="rounded-md border border-amber-300/60 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/15 p-3 space-y-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                    Layer 2 — Case Mental &amp; Situational State (This Case)
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    How this owner is doing today (e.g. calm for a chronic check-up vs. panicking in an emergency or personally strained).
                  </p>
                </div>
                <CaseMentalStateFields
                  value={config.caseMentalState}
                  onChange={(next) => onChange({ ...config, caseMentalState: next })}
                />
              </div>

              <div className="rounded-md border border-border bg-muted/20 p-3 space-y-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                    Layer 1 — Baseline Personality (Enduring Traits)
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Auto-filled when you pick an owner from the Persona Library, or customize here for this case.
                  </p>
                </div>
                <OwnerPersonalityFields
                  value={config.ownerPersonality}
                  onChange={(next) => onChange({ ...config, ownerPersonality: next })}
                  compact
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Behavior Prompt Section (Collapsible) */}
      <div className="space-y-2 border-t pt-4">
        <button
          type="button"
          className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors w-full"
          onClick={() => setBehaviorPromptOpen(!behaviorPromptOpen)}
        >
          {behaviorPromptOpen ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
          Behavior Prompt
          {config.behaviorPrompt && (
            <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full ml-auto mr-2">
              Custom
            </span>
          )}
        </button>
        {behaviorPromptOpen && (
          <div className="space-y-2 mt-2">
            <div className="relative">
              <Textarea
                id={`${role}-behavior-prompt`}
                value={config.behaviorPrompt ?? ""}
                onChange={(e) => onChange({ ...config, behaviorPrompt: e.target.value })}
                placeholder={`Optional: Define custom personality and behavior for this ${role === "owner" ? "pet owner" : "veterinary nurse"}.\n\nExample: "Speaks with a rural accent, very attached to their pet, tends to worry easily about costs."`}
                rows={6}
                className="text-sm font-mono pr-10"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute top-2 right-2 h-6 w-6"
                onClick={() => setExpandedPromptOpen(true)}
                title="Expand editor"
              >
                <Expand className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              This prompt is appended to the AI system prompt to customize how this persona responds during conversations.
            </p>
          </div>
        )}
      </div>

      {/* Expanded Behavior Prompt Dialog */}
      <Dialog open={expandedPromptOpen} onOpenChange={setExpandedPromptOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>
              {role === "owner" ? "Pet Owner" : "Veterinary Nurse"} - Behavior Prompt
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              value={config.behaviorPrompt ?? ""}
              onChange={(e) => onChange({ ...config, behaviorPrompt: e.target.value })}
              placeholder={`Define custom personality and behavior for this ${role === "owner" ? "pet owner" : "veterinary nurse"}.\n\nExample: "Speaks with a rural accent, very attached to their pet, tends to worry easily about costs."`}
              rows={16}
              className="text-sm font-mono"
              autoFocus
            />
            <p className="text-sm text-muted-foreground">
              This prompt is appended to the AI system prompt to customize how this persona responds during conversations.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
