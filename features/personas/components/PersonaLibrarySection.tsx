"use client";

import React, { useState, useMemo, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PersonaPicture } from "./PersonaPicture";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Plus, Trash2, Edit, Save, X, Users } from "lucide-react";
import { getAccessToken } from "@/lib/auth-headers";
import { VOICE_PRESETS } from "@/features/speech/services/voiceMap";
import {
  PERSONA_CLASSES,
  PERSONA_CLASS_BY_ID,
  extractPersonaClass,
  isLibraryPersonaRow,
  type PersonaClassId,
} from "@/features/personas/models/personaClass";
import {
  extractOwnerPersonality,
  summarizeOwnerBehaviorProfile,
  type OwnerPersonalityProfile,
} from "@/features/personas/utils/ownerBehaviorProfile";
import { OwnerPersonalityFields } from "@/features/personas/components/OwnerBehaviorProfileFields";

export interface LibraryPersonaRow {
  id: string;
  role_key: string;
  display_name: string | null;
  status: string;
  image_url: string | null;
  prompt: string | null;
  behavior_prompt: string | null;
  metadata: Record<string, unknown> | null;
  generated_by: string;
  updated_at?: string;
}

const SPECIES_FOCUS_OPTIONS = [
  { key: "", label: "All / General" },
  { key: "equine", label: "Equine" },
  { key: "small-animal", label: "Small Animal (Canine / Feline)" },
  { key: "exotic", label: "Exotic (Avian / Reptile / Small Mammal)" },
  { key: "farm", label: "Farm / Production Livestock" },
  { key: "bovine", label: "Bovine" },
  { key: "canine", label: "Canine" },
  { key: "feline", label: "Feline" },
  { key: "ovine", label: "Ovine" },
  { key: "caprine", label: "Caprine" },
  { key: "porcine", label: "Porcine" },
  { key: "camelid", label: "Camelid" },
  { key: "avian", label: "Avian" },
];

type PersonaFormState = {
  id?: string;
  persona_class: PersonaClassId;
  display_name: string;
  species_key: string;
  specialty: string;
  sex: "male" | "female" | "neutral";
  voice_id: string;
  behavior_prompt: string;
  image_url: string;
  owner_personality?: OwnerPersonalityProfile;
};

const emptyPersonaForm = (defaultClass: PersonaClassId = "veterinarian"): PersonaFormState => ({
  persona_class: defaultClass,
  display_name: "",
  species_key: "equine",
  specialty: "",
  sex: "male",
  voice_id: "george",
  behavior_prompt: "",
  image_url: "",
  owner_personality: undefined,
});

interface PersonaLibrarySectionProps {
  personas: LibraryPersonaRow[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  /** Optional list of PersonaClassIds shown in this tab (defaults to all classes). */
  allowedClasses?: PersonaClassId[];
  /** Default class selected when clicking the Add button in this tab. */
  defaultCreateClass?: PersonaClassId;
  heading?: string;
  subheading?: string;
  addButtonLabel?: string;
}

export function PersonaLibrarySection({
  personas,
  loading,
  onRefresh,
  onNotice,
  allowedClasses,
  defaultCreateClass = "veterinarian",
  heading = "Reusable Personas",
  subheading = "Create and manage veterinarians, clinical tutors, lab technicians, owners, and other role personas.",
  addButtonLabel = "Add Persona",
}: PersonaLibrarySectionProps) {
  const [classFilter, setClassFilter] = useState<string>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<LibraryPersonaRow | null>(null);
  const [form, setForm] = useState<PersonaFormState>(emptyPersonaForm(defaultCreateClass));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const allowedClassKey = allowedClasses ? allowedClasses.join(",") : "all";
  useEffect(() => {
    setClassFilter("all");
  }, [allowedClassKey]);

  const visibleClassDefs = useMemo(() => {
    if (!allowedClasses || allowedClasses.length === 0) return PERSONA_CLASSES;
    const set = new Set<PersonaClassId>(allowedClasses);
    return PERSONA_CLASSES.filter((c) => set.has(c.id));
  }, [allowedClasses]);

  const libraryPersonas = useMemo(() => {
    const base = personas.filter((row) => isLibraryPersonaRow(row));
    if (!allowedClasses || allowedClasses.length === 0) return base;
    const set = new Set<PersonaClassId>(allowedClasses);
    return base.filter((row) => set.has(extractPersonaClass(row.role_key, row.metadata)));
  }, [personas, allowedClasses]);

  const filteredPersonas = useMemo(() => {
    if (classFilter === "all") return libraryPersonas;
    return libraryPersonas.filter(
      (row) => extractPersonaClass(row.role_key, row.metadata) === classFilter
    );
  }, [libraryPersonas, classFilter]);

  const classCounts = useMemo(() => {
    const counts: Record<string, number> = { all: libraryPersonas.length };
    for (const row of libraryPersonas) {
      const cls = extractPersonaClass(row.role_key, row.metadata);
      counts[cls] = (counts[cls] ?? 0) + 1;
    }
    return counts;
  }, [libraryPersonas]);

  const openCreateDialog = (defaultClass: PersonaClassId = defaultCreateClass) => {
    setEditingRow(null);
    setForm(emptyPersonaForm(defaultClass));
    setFormError("");
    setDialogOpen(true);
  };

  const openEditDialog = (row: LibraryPersonaRow) => {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const identity = (meta.identity ?? {}) as Record<string, unknown>;
    const cls = extractPersonaClass(row.role_key, meta);
    const rawSex = String(meta.sex ?? identity.sex ?? "neutral").toLowerCase();
    const sex: "male" | "female" | "neutral" =
      rawSex === "male" || rawSex === "female" ? rawSex : "neutral";
    const voiceId = String(meta.voiceId ?? identity.voiceId ?? (sex === "female" ? "alice" : "george"));

    setEditingRow(row);
    setForm({
      id: row.id,
      persona_class: cls,
      display_name: row.display_name ?? "",
      species_key: typeof meta.speciesKey === "string" ? meta.speciesKey : "",
      specialty: typeof meta.specialty === "string" ? meta.specialty : "",
      sex,
      voice_id: voiceId,
      behavior_prompt: row.behavior_prompt ?? "",
      image_url: row.image_url ?? "",
      owner_personality: extractOwnerPersonality(meta),
    });
    setFormError("");
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.display_name.trim()) {
      setFormError("Please enter a display name (e.g. Aaron Smith).");
      return;
    }

    setSaving(true);
    setFormError("");
    try {
      const token = await getAccessToken().catch(() => null);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };

      const isOwnerOrProducer =
        form.persona_class === "owner" || form.persona_class === "producer";

      if (editingRow) {
        const existingMeta = (editingRow.metadata ?? {}) as Record<string, unknown>;
        const existingIdentity = (existingMeta.identity ?? {}) as Record<string, unknown>;
        const updatedMetadata: Record<string, unknown> = {
          ...existingMeta,
          personaClass: form.persona_class,
          persona: form.persona_class,
          speciesKey: form.species_key || null,
          specialty: form.specialty.trim() || null,
          sex: form.sex,
          voiceId: form.voice_id,
          isCustomPersona: true,
          identity: {
            ...existingIdentity,
            fullName: form.display_name.trim(),
            sex: form.sex,
            voiceId: form.voice_id,
          },
        };
        if (isOwnerOrProducer) {
          if (form.owner_personality) {
            updatedMetadata.ownerPersonality = form.owner_personality;
          } else {
            delete updatedMetadata.ownerPersonality;
          }
        }

        const res = await fetch("/api/global-personas", {
          method: "PUT",
          headers,
          body: JSON.stringify({
            id: editingRow.id,
            ...(form.image_url && form.image_url !== editingRow.image_url ? { image_url: form.image_url } : {}),
            display_name: form.display_name.trim(),
            behavior_prompt: form.behavior_prompt.trim(),
            metadata: updatedMetadata,
          }),
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFormError(payload.error ?? "Failed to update persona.");
          return;
        }
        onNotice(`Updated persona "${form.display_name.trim()}" (${PERSONA_CLASS_BY_ID[form.persona_class].label}).`);
      } else {
        const res = await fetch("/api/global-personas", {
          method: "POST",
          headers,
          body: JSON.stringify({
            persona_class: form.persona_class,
            ...(form.image_url ? { image_url: form.image_url } : {}),
            display_name: form.display_name.trim(),
            species_key: form.species_key || null,
            specialty: form.specialty.trim() || null,
            sex: form.sex,
            voice_id: form.voice_id,
            behavior_prompt: form.behavior_prompt.trim(),
            ...(isOwnerOrProducer && form.owner_personality
              ? { metadata: { ownerPersonality: form.owner_personality } }
              : {}),
          }),
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFormError(payload.error ?? "Failed to create persona.");
          return;
        }
        onNotice(`Added "${form.display_name.trim()}" to ${PERSONA_CLASS_BY_ID[form.persona_class].label} personas.`);
      }

      setDialogOpen(false);
      await onRefresh();
    } catch (err) {
      console.error("Failed to save persona", err);
      setFormError("Unexpected error while saving persona.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (row: LibraryPersonaRow) => {
    if (!confirm(`Delete "${row.display_name ?? row.role_key}" from the persona library?`)) return;
    try {
      const token = await getAccessToken().catch(() => null);
      const res = await fetch("/api/global-personas", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ id: row.id }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(payload.error ?? "Delete failed");
        return;
      }
      onNotice(`Deleted persona "${row.display_name ?? row.role_key}".`);
      await onRefresh();
    } catch (err) {
      console.error("Failed to delete persona", err);
    }
  };

  const availableVoices = VOICE_PRESETS.filter((v) => {
    if (form.sex === "neutral") return true;
    return v.gender === form.sex || v.gender === "neutral";
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">{heading}</h2>
          <p className="text-sm text-muted-foreground">{subheading}</p>
        </div>
        <Button
          onClick={() =>
            openCreateDialog(
              classFilter !== "all" ? (classFilter as PersonaClassId) : defaultCreateClass
            )
          }
        >
          <Plus className="h-4 w-4 mr-2" /> {addButtonLabel}
        </Button>
      </div>

      {/* Sub-filter pills when a tab contains multiple persona classes */}
      {visibleClassDefs.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setClassFilter("all")}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
              classFilter === "all"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-muted/40 text-muted-foreground border-border hover:bg-muted"
            }`}
          >
            All ({classCounts.all ?? 0})
          </button>
          {visibleClassDefs.map((cls) => (
            <button
              key={cls.id}
              type="button"
              onClick={() => setClassFilter(cls.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                classFilter === cls.id
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-muted/40 text-muted-foreground border-border hover:bg-muted"
              }`}
            >
              {cls.label} ({classCounts[cls.id] ?? 0})
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filteredPersonas.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
          <Users className="h-8 w-8 mx-auto mb-2 opacity-50" />
          <p className="text-sm font-medium">No personas in this tab yet.</p>
          <p className="text-xs mt-1">
            Click <strong>{addButtonLabel}</strong> to create one.
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {filteredPersonas.map((row) => {
            const meta = (row.metadata ?? {}) as Record<string, unknown>;
            const clsId = extractPersonaClass(row.role_key, meta);
            const clsDef = PERSONA_CLASS_BY_ID[clsId];
            const speciesKey = typeof meta.speciesKey === "string" ? meta.speciesKey : "";
            const specialty = typeof meta.specialty === "string" ? meta.specialty : "";
            const voiceId = String(meta.voiceId ?? (meta.identity as Record<string, unknown> | undefined)?.voiceId ?? "");
            const isCustom = meta.isCustomPersona === true || row.generated_by === "manual";

            return (
              <div key={row.id} className="border rounded-lg overflow-hidden bg-card">
                <div className="flex items-center justify-between p-4 bg-muted/30">
                  <div className="flex flex-wrap items-center gap-2">
                    <PersonaPicture name={row.display_name || row.role_key} url={row.image_url} />
                    <span className="text-base font-semibold">{row.display_name || row.role_key}</span>
                    <span className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${clsDef.badgeClassName}`}>
                      {clsDef.label}
                    </span>
                    {speciesKey && (
                      <span className="text-xs bg-muted px-2 py-0.5 rounded-full capitalize">
                        {speciesKey}
                      </span>
                    )}
                    {specialty && (
                      <span className="text-xs bg-muted px-2 py-0.5 rounded-full">
                        {specialty}
                      </span>
                    )}
                    {voiceId && (
                      <span className="text-xs text-muted-foreground">
                        Voice: {voiceId}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => openEditDialog(row)}>
                      <Edit className="h-3 w-3 mr-1" /> Edit
                    </Button>
                    {isCustom && (
                      <Button size="sm" variant="destructive" onClick={() => handleDelete(row)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="p-4 space-y-2">
                  {(() => {
                    const personality = extractOwnerPersonality(meta);
                    const badges = summarizeOwnerBehaviorProfile(
                      personality ? { personality } : null,
                    );
                    if (badges.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-1.5">
                        {badges.map((badge) => (
                          <span
                            key={badge}
                            className="text-[11px] bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200 px-2 py-0.5 rounded-full font-medium"
                          >
                            {badge}
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                    {row.behavior_prompt || "No role description provided yet."}
                  </p>
                  <p className="text-[11px] text-muted-foreground font-mono">
                    Role key: {row.role_key}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Persona Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingRow ? `Edit Persona — ${editingRow.display_name}` : "Add New Persona"}</DialogTitle>
            <DialogDescription className="sr-only">Edit the picture, voice and behaviour of this reusable persona.</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {formError && (
              <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                {formError}
              </div>
            )}

            <PersonaPicture scope="library" name={form.display_name} url={form.image_url}
              onChange={url => setForm(prev => ({ ...prev, image_url: url }))} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>Persona Class</Label>
                <Select
                  value={form.persona_class}
                  onValueChange={(v) => setForm({ ...form, persona_class: v as PersonaClassId })}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Select persona class" />
                  </SelectTrigger>
                  <SelectContent>
                    {PERSONA_CLASSES.map((cls) => (
                      <SelectItem key={cls.id} value={cls.id}>
                        {cls.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {PERSONA_CLASS_BY_ID[form.persona_class]?.description}
                </p>
              </div>

              <div>
                <Label>Display Name</Label>
                <Input
                  value={form.display_name}
                  onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                  placeholder="e.g. Aaron Smith"
                  className="mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>Species Focus (optional)</Label>
                <Select
                  value={form.species_key || "__all__"}
                  onValueChange={(v) => setForm({ ...form, species_key: v === "__all__" ? "" : v })}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="All / General" />
                  </SelectTrigger>
                  <SelectContent>
                    {SPECIES_FOCUS_OPTIONS.map((sp) => (
                      <SelectItem key={sp.key || "__all__"} value={sp.key || "__all__"}>
                        {sp.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Specialty / Role Title (optional)</Label>
                <Input
                  value={form.specialty}
                  onChange={(e) => setForm({ ...form, specialty: e.target.value })}
                  placeholder="e.g. Equine Internal Medicine Vet"
                  className="mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>Gender</Label>
                <Select
                  value={form.sex}
                  onValueChange={(v) => {
                    const nextSex = v as "male" | "female" | "neutral";
                    const nextDefaultVoice = nextSex === "female" ? "alice" : "george";
                    setForm({ ...form, sex: nextSex, voice_id: nextDefaultVoice });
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

              <div>
                <Label>Voice</Label>
                <Select value={form.voice_id} onValueChange={(v) => setForm({ ...form, voice_id: v })}>
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Select voice" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableVoices.map((voice) => (
                      <SelectItem key={voice.id} value={voice.id}>
                        {voice.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {(form.persona_class === "owner" || form.persona_class === "producer") && (
              <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5">
                <div>
                  <h4 className="text-sm font-semibold">
                    Layer 1 — Baseline Personality Profile
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Enduring traits and priorities for this reusable owner across cases. You can set their case-specific mental state separately when assigning them to each case.
                  </p>
                </div>
                <OwnerPersonalityFields
                  value={form.owner_personality}
                  onChange={(next) => setForm((prev) => ({ ...prev, owner_personality: next }))}
                  compact
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between">
                <Label>Persona Description / Behavior Prompt</Label>
                {!form.behavior_prompt.trim() && form.display_name.trim() && (
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline"
                    onClick={() => {
                      const clsDef = PERSONA_CLASS_BY_ID[form.persona_class];
                      const spLabel = SPECIES_FOCUS_OPTIONS.find((s) => s.key === form.species_key)?.label;
                      setForm({
                        ...form,
                        behavior_prompt: clsDef.defaultBehaviorTemplate(
                          form.display_name.trim(),
                          form.species_key ? spLabel : undefined
                        ),
                      });
                    }}
                  >
                    Fill starter template
                  </button>
                )}
              </div>
              <Textarea
                value={form.behavior_prompt}
                onChange={(e) => setForm({ ...form, behavior_prompt: e.target.value })}
                rows={5}
                placeholder="Describe this persona's background, clinical role, communication style, and boundaries..."
                className="mt-1 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
                <X className="h-4 w-4 mr-1" /> Cancel
              </Button>
              <Button onClick={handleSave} disabled={saving || !form.display_name.trim()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                {editingRow ? "Save Changes" : "Create Persona"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
