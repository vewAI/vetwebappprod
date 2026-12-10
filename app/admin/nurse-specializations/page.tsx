"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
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
import { Loader2, Plus, Trash2, Edit, Save, X, ClipboardList, Search, Layers, RotateCcw, AlertTriangle, Stethoscope, Users, GraduationCap, FlaskConical } from "lucide-react";
import { getAccessToken } from "@/lib/auth-headers";
import { Breadcrumb } from "@/features/navigation/components/breadcrumb";
import { BulkReferenceRangesDialog } from "@/features/personas/components/BulkReferenceRangesDialog";
import { BundledTestsEditor } from "@/features/personas/components/BundledTestsEditor";
import { LabReferenceRangesTable } from "@/features/personas/components/LabReferenceRangesTable";
import { PersonaLibrarySection, type LibraryPersonaRow } from "@/features/personas/components/PersonaLibrarySection";
import { DEFAULT_EQUINE_NURSE } from "@/features/personas/data/defaultNurseSpecializations";
import {
  PERSONA_ADMIN_TABS,
  extractPersonaClass,
  isLibraryPersonaRow,
  type PersonaAdminTabId,
} from "@/features/personas/models/personaClass";
import {
  getDefaultBundledTests,
  renameTestInBundles,
  STANDARD_BUNDLE_DEFINITIONS,
  type BundledTestsMap,
} from "@/features/personas/utils/bundledTests";

type Skill = {
  name: string;
  category?: string;
  description?: string;
};

type Specialization = {
  id?: string;
  species_key: string;
  display_name: string;
  image_url?: string | null;
  sex?: string | null;
  voice_id?: string | null;
  behavior_prompt: string;
  skills: Skill[];
  lab_reference_ranges: Record<string, string>;
  vital_reference_ranges: Record<string, string>;
  common_pathologies: string[];
  bundled_tests?: BundledTestsMap;
  metadata?: Record<string, unknown>;
};

const SPECIES_OPTIONS = [
  { key: "equine", label: "Equine" },
  { key: "bovine", label: "Bovine" },
  { key: "canine", label: "Canine" },
  { key: "feline", label: "Feline" },
  { key: "ovine", label: "Ovine" },
  { key: "caprine", label: "Caprine" },
  { key: "porcine", label: "Porcine" },
  { key: "camelid", label: "Camelid" },
  { key: "avian", label: "Avian" },
];

const emptySpec = (): Specialization => ({
  species_key: "",
  display_name: "",
  behavior_prompt: "",
  skills: [],
  lab_reference_ranges: {},
  vital_reference_ranges: {},
  common_pathologies: [],
  bundled_tests: getDefaultBundledTests(),
  metadata: { bundled_tests: getDefaultBundledTests() },
});

export default function NurseSpecializationsPage() {
  const [activeTab, setActiveTab] = useState<PersonaAdminTabId>("nurses");
  const [specs, setSpecs] = useState<Specialization[]>([]);
  const [loading, setLoading] = useState(true);
  const [libraryPersonas, setLibraryPersonas] = useState<LibraryPersonaRow[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [restoringEquine, setRestoringEquine] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Specialization>(emptySpec());
  const [newLabKey, setNewLabKey] = useState("");
  const [newLabValue, setNewLabValue] = useState("");
  const [newVitalKey, setNewVitalKey] = useState("");
  const [newVitalValue, setNewVitalValue] = useState("");
  const [newPathology, setNewPathology] = useState("");
  const [newSkillName, setNewSkillName] = useState("");
  const [newSkillCategory, setNewSkillCategory] = useState("");
  const [newSkillDesc, setNewSkillDesc] = useState("");
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState("");

  const fetchSpecs = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getAccessToken().catch(() => null);
      const res = await fetch("/api/admin/nurse-specializations", {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        const data = await res.json();
        const loaded = (data.specializations ?? []).map((s: any) => ({
          ...s,
          bundled_tests:
            (s.metadata?.bundled_tests as BundledTestsMap | undefined) ??
            s.bundled_tests ??
            getDefaultBundledTests(),
        }));
        setSpecs(loaded);
      } else {
        console.error("Failed to fetch specializations:", res.status);
      }
    } catch (e) {
      console.error("Failed to fetch specializations", e);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchLibraryPersonas = useCallback(async () => {
    setLibraryLoading(true);
    try {
      const token = await getAccessToken().catch(() => null);
      const res = await fetch("/api/global-personas", {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        const data = await res.json();
        setLibraryPersonas(Array.isArray(data.personas) ? data.personas : []);
      }
    } catch (e) {
      console.error("Failed to fetch library personas", e);
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSpecs();
    fetchLibraryPersonas();
  }, [fetchSpecs, fetchLibraryPersonas]);

  const handleSave = async (spec: Specialization, mode: "create" | "update" = "update") => {
    setSaving(true);
    try {
      const activeBundles =
        (spec.metadata?.bundled_tests as BundledTestsMap | undefined) ??
        spec.bundled_tests ??
        getDefaultBundledTests();

      const specToSave = {
        ...spec,
        mode,
        bundled_tests: activeBundles,
        metadata: {
          ...(spec.metadata ?? {}),
          bundled_tests: activeBundles,
        },
      };

      const token = await getAccessToken().catch(() => null);
      const res = await fetch("/api/admin/nurse-specializations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(specToSave),
      });
      if (res.ok) {
        const saved = await res.json();
        await fetchSpecs();
        setEditingId(null);
        setCreateDialogOpen(false);
        setSaveNotice(saved.warning ?? `Saved changes to ${spec.display_name}.`);
      } else {
        const err = await res.json();
        alert(err.error ?? "Save failed");
      }
    } catch (e) {
      console.error("Save failed", e);
      alert("Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreEquine = async (migrateCurrentToVet: boolean, rangesOnly = false) => {
    setRestoringEquine(true);
    setSaveNotice("");
    try {
      const token = await getAccessToken().catch(() => null);
      const res = await fetch("/api/admin/nurse-specializations/restore", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          species_key: "equine",
          ...(rangesOnly ? { ranges_only: true } : {}),
          ...(migrateCurrentToVet ? { migrate_current_to_class: "veterinarian" } : {}),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(payload.error ?? "Restore failed");
        return;
      }
      await Promise.all([fetchSpecs(), fetchLibraryPersonas()]);
      const migratedName = payload.migratedPersona?.display_name;
      const restoredCount =
        typeof payload.labRangeCount === "number"
          ? payload.labRangeCount
          : Object.keys(DEFAULT_EQUINE_NURSE.lab_reference_ranges).length;
      if (rangesOnly) {
        setSaveNotice(
          payload.warning ??
            `Restored all ${restoredCount} equine lab reference ranges while keeping your custom Nurse prompt and settings.`
        );
      } else if (migratedName) {
        setSaveNotice(
          `Restored Equine Nurse (${DEFAULT_EQUINE_NURSE.display_name}) with all ${restoredCount} equine lab reference ranges, and saved "${migratedName}" under the Vets / Tutors tab.`
        );
      } else {
        setSaveNotice(
          payload.warning ??
            `Restored default Equine Nurse (${DEFAULT_EQUINE_NURSE.display_name}) with all ${restoredCount} equine lab reference ranges and skills.`
        );
      }
    } catch (e) {
      console.error("Restore equine nurse failed", e);
      alert("Restore failed");
    } finally {
      setRestoringEquine(false);
    }
  };

  const defaultEquineLabCount = Object.keys(DEFAULT_EQUINE_NURSE.lab_reference_ranges).length;
  const defaultEquineVitalCount = Object.keys(DEFAULT_EQUINE_NURSE.vital_reference_ranges).length;
  const equineSpec = specs.find((s) => s.species_key.trim().toLowerCase() === "equine");
  const currentEquineLabCount = Object.keys(equineSpec?.lab_reference_ranges ?? {}).length;
  const equineDisplacedName =
    equineSpec &&
    equineSpec.display_name.trim().toLowerCase() !== DEFAULT_EQUINE_NURSE.display_name.toLowerCase()
      ? equineSpec.display_name.trim()
      : null;
  const equineMissingFullLabRanges =
    !loading &&
    Boolean(equineSpec) &&
    !equineDisplacedName &&
    currentEquineLabCount < 100;
  const equineNeedsRecovery =
    !loading &&
    (!equineSpec ||
      Boolean(equineDisplacedName) ||
      currentEquineLabCount < 100 ||
      Object.keys(equineSpec.vital_reference_ranges ?? {}).length < 5);
  const activeLibraryRows = libraryPersonas.filter((p) => isLibraryPersonaRow(p));
  const tabCounts: Record<PersonaAdminTabId, number> = {
    nurses: specs.length,
    "vets-tutors": activeLibraryRows.filter((p) => {
      const cls = extractPersonaClass(p.role_key, p.metadata);
      return cls === "veterinarian" || cls === "professor";
    }).length,
    techs: activeLibraryRows.filter((p) => {
      const cls = extractPersonaClass(p.role_key, p.metadata);
      return cls === "lab-technician" || cls === "veterinary-assistant";
    }).length,
    owners: activeLibraryRows.filter((p) => {
      const cls = extractPersonaClass(p.role_key, p.metadata);
      return cls === "owner" || cls === "producer";
    }).length,
  };
  const currentTabDef =
    PERSONA_ADMIN_TABS.find((t) => t.id === activeTab) ?? PERSONA_ADMIN_TABS[0];
  const existingSpeciesKeys = specs.map((s) => s.species_key);

  const handleDelete = async (speciesKey: string) => {
    if (!confirm(`Delete the ${speciesKey} specialization?`)) return;
    try {
      const token = await getAccessToken().catch(() => null);
      await fetch("/api/admin/nurse-specializations", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ species_key: speciesKey }),
      });
      await fetchSpecs();
    } catch (e) {
      console.error("Delete failed", e);
    }
  };

  const startEdit = (spec: Specialization) => {
    setSaveNotice("");
    setEditingId(spec.species_key);
    setEditForm({
      ...spec,
      bundled_tests:
        (spec.metadata?.bundled_tests as BundledTestsMap | undefined) ??
        spec.bundled_tests ??
        getDefaultBundledTests(),
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditForm(emptySpec());
  };

  const renderTabIcon = (tabId: PersonaAdminTabId) => {
    switch (tabId) {
      case "nurses":
        return <Stethoscope className="h-4 w-4" />;
      case "vets-tutors":
        return <GraduationCap className="h-4 w-4" />;
      case "techs":
        return <FlaskConical className="h-4 w-4" />;
      case "owners":
        return <Users className="h-4 w-4" />;
    }
  };

  return (
    <div className="container mx-auto px-4 pb-8">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <Breadcrumb
          className="mb-0"
          items={[
            { label: "Home", href: "/dashboard" },
            { label: "Admin", href: "/admin" },
            { label: "Personas" },
          ]}
        />
        {activeTab === "nurses" && (
          <Button onClick={() => { setSaveNotice(""); setEditForm(emptySpec()); setCreateDialogOpen(true); }}>
            <Plus className="h-4 w-4 mr-2" /> Add Species Nurse
          </Button>
        )}
      </div>

      <header className="mb-6 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-primary md:text-4xl lg:text-5xl">
          Personas
        </h1>
        <p className="mt-3 text-lg text-muted-foreground">
          Manage veterinary nurses, vets/tutors, technicians, owners, and other simulation personas.
        </p>
      </header>

      {/* Top Persona Role Tabs */}
      <div
        role="tablist"
        aria-label="Persona categories"
        className="mb-6 flex flex-wrap items-center justify-center gap-2 border-b pb-3"
      >
        {PERSONA_ADMIN_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              variant={isActive ? "default" : "outline"}
              onClick={() => setActiveTab(tab.id)}
              className="gap-2"
            >
              {renderTabIcon(tab.id)}
              <span>{tab.label}</span>
              <span
                className={`ml-0.5 rounded-full px-2 py-0.5 text-xs ${
                  isActive
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {tabCounts[tab.id]}
              </span>
            </Button>
          );
        })}
      </div>

      {saveNotice && (
        <p role="status" className="mb-4 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
          {saveNotice}
        </p>
      )}

      {/* Smart Recovery Banner if Equine Nurse was overwritten or lost reference ranges */}
      {equineNeedsRecovery && (
        <div
          role="alert"
          className="mb-6 rounded-lg border border-amber-400/70 bg-amber-50 p-4 dark:border-amber-700/70 dark:bg-amber-950/30"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-amber-950 dark:text-amber-100">
                  {equineDisplacedName
                    ? `Equine Nurse slot currently holds "${equineDisplacedName}"`
                    : equineMissingFullLabRanges
                      ? `Equine Nurse currently has only ${currentEquineLabCount} of ${defaultEquineLabCount} lab reference ranges`
                      : "Default Equine Nurse (Sarah Mitchell) is missing or incomplete"}
                </p>
                <p className="text-sm text-amber-900/90 dark:text-amber-200/90">
                  {equineDisplacedName ? (
                    <>
                      Restore the original Equine Nurse (<strong>{DEFAULT_EQUINE_NURSE.display_name}</strong>, with all {defaultEquineLabCount} equine lab ranges, {defaultEquineVitalCount} vital ranges, and {DEFAULT_EQUINE_NURSE.skills.length} skills) while safely moving <strong>{equineDisplacedName}</strong> and their full description into the <strong>Veterinarian</strong> persona class.
                    </>
                  ) : equineMissingFullLabRanges ? (
                    <>
                      Restore your full {defaultEquineLabCount}-parameter equine reference library (Haematology, Biochemistry, Specialised Assays, Reproduction, ABG/VBG, Coagulation, Electrophoresis, Peritoneal, Tracheal Wash, BALF, CSF, Pleural, Urinalysis, and Synovial Fluid) <strong>without changing your custom Nurse prompt or settings</strong>.
                    </>
                  ) : (
                    <>
                      Restore the canonical Equine Nurse (<strong>{DEFAULT_EQUINE_NURSE.display_name}</strong>) with all {defaultEquineLabCount} equine lab reference ranges, {defaultEquineVitalCount} vital ranges, and skills.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 flex-shrink-0">
              {equineSpec && currentEquineLabCount < 100 && (
                <Button
                  size="sm"
                  onClick={() => handleRestoreEquine(false, true)}
                  disabled={restoringEquine}
                >
                  {restoringEquine ? (
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  ) : (
                    <RotateCcw className="h-4 w-4 mr-2" />
                  )}
                  Restore All {defaultEquineLabCount} Lab Ranges (Keep Prompt)
                </Button>
              )}
              {equineDisplacedName ? (
                <Button
                  size="sm"
                  variant={currentEquineLabCount < 100 ? "outline" : "default"}
                  onClick={() => handleRestoreEquine(true, false)}
                  disabled={restoringEquine}
                >
                  {restoringEquine ? (
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  ) : (
                    <RotateCcw className="h-4 w-4 mr-2" />
                  )}
                  Move {equineDisplacedName} to Veterinarian &amp; Restore Sarah Mitchell
                </Button>
              ) : !equineMissingFullLabRanges ? (
                <Button
                  size="sm"
                  onClick={() => handleRestoreEquine(false, false)}
                  disabled={restoringEquine}
                >
                  {restoringEquine ? (
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  ) : (
                    <RotateCcw className="h-4 w-4 mr-2" />
                  )}
                  Restore Default Equine Nurse
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {activeTab !== "nurses" ? (
        <PersonaLibrarySection
          personas={libraryPersonas}
          loading={libraryLoading}
          onRefresh={fetchLibraryPersonas}
          onNotice={setSaveNotice}
          allowedClasses={currentTabDef.classes}
          defaultCreateClass={currentTabDef.defaultCreateClass}
          heading={currentTabDef.heading}
          subheading={currentTabDef.subheading}
          addButtonLabel={currentTabDef.addButtonLabel}
        />
      ) : loading ? (
        <div className="flex items-center justify-center min-h-[50vh]">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : specs.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          No nurse specializations found. Run the seed script or add species above.
        </div>
      ) : (
        <div className="grid gap-4">
          {specs.map((spec) => (
            <SpecCard
              key={spec.species_key}
              spec={spec}
              isEditing={editingId === spec.species_key}
              editForm={editForm}
              setEditForm={setEditForm}
              onStartEdit={() => startEdit(spec)}
              onCancel={cancelEdit}
              onSave={() => handleSave(editForm, "update")}
              onDelete={() => handleDelete(spec.species_key)}
              onRestoreRanges={
                spec.species_key.trim().toLowerCase() === "equine" &&
                Object.keys(spec.lab_reference_ranges ?? {}).length < 100
                  ? () => handleRestoreEquine(false, true)
                  : undefined
              }
              restoringRanges={restoringEquine}
              defaultEquineLabCount={defaultEquineLabCount}
              saving={saving}
              newLabKey={newLabKey}
              setNewLabKey={setNewLabKey}
              newLabValue={newLabValue}
              setNewLabValue={setNewLabValue}
              newVitalKey={newVitalKey}
              setNewVitalKey={setNewVitalKey}
              newVitalValue={newVitalValue}
              setNewVitalValue={setNewVitalValue}
              newPathology={newPathology}
              setNewPathology={setNewPathology}
              newSkillName={newSkillName}
              setNewSkillName={setNewSkillName}
              newSkillCategory={newSkillCategory}
              setNewSkillCategory={setNewSkillCategory}
              newSkillDesc={newSkillDesc}
              setNewSkillDesc={setNewSkillDesc}
            />
          ))}
        </div>
      )}

      {/* Create Dialog */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Species Nurse Specialization</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Each species has one authoritative Veterinary Nurse specialization. To add a Veterinarian/Tutor, Lab Tech, or Owner without replacing an existing nurse, switch to the <strong>Vets / Tutors</strong>, <strong>Techs</strong>, or <strong>Owners &amp; Producers</strong> tab.
          </p>
          <SpecEditForm
            form={editForm}
            setForm={setEditForm}
            isNew
            existingSpeciesKeys={existingSpeciesKeys}
            newLabKey={newLabKey}
            setNewLabKey={setNewLabKey}
            newLabValue={newLabValue}
            setNewLabValue={setNewLabValue}
            newVitalKey={newVitalKey}
            setNewVitalKey={setNewVitalKey}
            newVitalValue={newVitalValue}
            setNewVitalValue={setNewVitalValue}
            newPathology={newPathology}
            setNewPathology={setNewPathology}
            newSkillName={newSkillName}
            setNewSkillName={setNewSkillName}
            newSkillCategory={newSkillCategory}
            setNewSkillCategory={setNewSkillCategory}
            newSkillDesc={newSkillDesc}
            setNewSkillDesc={setNewSkillDesc}
          />
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => handleSave(editForm, "create")} disabled={saving || !editForm.species_key || !editForm.display_name}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
              Create
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ─── Sub-components ─── */

function SpecCard({ spec, isEditing, editForm, setEditForm, onStartEdit, onCancel, onSave, onDelete, onRestoreRanges, restoringRanges, defaultEquineLabCount, saving, newLabKey, setNewLabKey, newLabValue, setNewLabValue, newVitalKey, setNewVitalKey, newVitalValue, setNewVitalValue, newPathology, setNewPathology, newSkillName, setNewSkillName, newSkillCategory, setNewSkillCategory, newSkillDesc, setNewSkillDesc }: {
  spec: Specialization;
  isEditing: boolean;
  editForm: Specialization;
  setEditForm: (f: Specialization) => void;
  onStartEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  onDelete: () => void;
  onRestoreRanges?: () => void;
  restoringRanges?: boolean;
  defaultEquineLabCount?: number;
  saving: boolean;
  newLabKey: string;
  setNewLabKey: (v: string) => void;
  newLabValue: string;
  setNewLabValue: (v: string) => void;
  newVitalKey: string;
  setNewVitalKey: (v: string) => void;
  newVitalValue: string;
  setNewVitalValue: (v: string) => void;
  newPathology: string;
  setNewPathology: (v: string) => void;
  newSkillName: string;
  setNewSkillName: (v: string) => void;
  newSkillCategory: string;
  setNewSkillCategory: (v: string) => void;
  newSkillDesc: string;
  setNewSkillDesc: (v: string) => void;
}) {
  const speciesLabel = SPECIES_OPTIONS.find((s) => s.key === spec.species_key)?.label ?? spec.species_key;

  return (
    <div className="border rounded-lg overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between p-4 bg-muted/30">
        <div className="flex items-center gap-3">
          <span className="text-lg font-semibold capitalize">{speciesLabel}</span>
          <span className="text-sm text-muted-foreground">— {spec.display_name}</span>
          <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">
            {spec.common_pathologies?.length ?? 0} pathologies
          </span>
          <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
            {Object.keys(spec.lab_reference_ranges ?? {}).length} lab refs
          </span>
          <span className="text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full">
            {Object.keys(spec.bundled_tests ?? (spec.metadata?.bundled_tests as BundledTestsMap | undefined) ?? getDefaultBundledTests()).length} bundles
          </span>
        </div>
        <div className="flex gap-2">
          {isEditing ? (
            <>
              <Button size="sm" onClick={onSave} disabled={saving}>
                {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                <span className="ml-1.5">{saving ? "Saving..." : "Save changes"}</span>
              </Button>
              <Button size="sm" variant="outline" onClick={onCancel}>
                <X className="h-3 w-3" />
              </Button>
            </>
          ) : (
            <>
              {onRestoreRanges && (
                <Button size="sm" onClick={onRestoreRanges} disabled={restoringRanges}>
                  {restoringRanges ? (
                    <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                  ) : (
                    <RotateCcw className="h-3 w-3 mr-1.5" />
                  )}
                  Restore {defaultEquineLabCount ?? 203} Ranges
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={onStartEdit}>
                <Edit className="h-3 w-3" />
              </Button>
              <Button size="sm" variant="destructive" onClick={onDelete}>
                <Trash2 className="h-3 w-3" />
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Content */}
      {isEditing ? (
        <div className="p-4">
          <p className="mb-3 text-sm text-muted-foreground">Changes are not saved automatically. Click Save changes when finished.</p>
          <SpecEditForm
            form={editForm}
            setForm={setEditForm}
            isNew={false}
            newLabKey={newLabKey}
            setNewLabKey={setNewLabKey}
            newLabValue={newLabValue}
            setNewLabValue={setNewLabValue}
            newVitalKey={newVitalKey}
            setNewVitalKey={setNewVitalKey}
            newVitalValue={newVitalValue}
            setNewVitalValue={setNewVitalValue}
            newPathology={newPathology}
            setNewPathology={setNewPathology}
            newSkillName={newSkillName}
            setNewSkillName={setNewSkillName}
            newSkillCategory={newSkillCategory}
            setNewSkillCategory={setNewSkillCategory}
            newSkillDesc={newSkillDesc}
            setNewSkillDesc={setNewSkillDesc}
          />
          <div className="mt-5 flex justify-end">
            <Button type="button" onClick={onSave} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {saving ? "Saving..." : "Save changes"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="p-4 space-y-3">
          <p className="text-sm text-muted-foreground line-clamp-2">{spec.behavior_prompt}</p>
          <div className="flex flex-wrap gap-1">
            {spec.skills?.map((s, i) => (
              <span key={i} className="text-xs bg-muted px-2 py-0.5 rounded-full">{s.name}</span>
            ))}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground font-medium">
              Vital Ranges ({Object.keys(spec.vital_reference_ranges ?? {}).length})
            </summary>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 mt-2 ml-4">
              {Object.entries(spec.vital_reference_ranges ?? {})
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, v]) => (
                <span key={k} className="text-xs"><strong>{k}:</strong> {v}</span>
              ))}
            </div>
          </details>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground font-medium">
              Lab Reference Ranges ({Object.keys(spec.lab_reference_ranges ?? {}).length})
            </summary>
            <div className="mt-2 ml-4">
              <LabReferenceRangesTable ranges={spec.lab_reference_ranges ?? {}} bundles={spec.bundled_tests ?? {}} maxHeightClassName="max-h-60" />
            </div>
          </details>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground font-medium">
              Bundled Tests &amp; Profiles ({Object.keys(spec.bundled_tests ?? (spec.metadata?.bundled_tests as BundledTestsMap | undefined) ?? getDefaultBundledTests()).length} panels)
            </summary>
            <div className="space-y-2 mt-2 ml-4 max-h-64 overflow-y-auto pr-2">
              {Object.entries(spec.bundled_tests ?? (spec.metadata?.bundled_tests as BundledTestsMap | undefined) ?? getDefaultBundledTests()).map(([bundleId, tests]) => {
                const def = STANDARD_BUNDLE_DEFINITIONS.find((d) => d.id === bundleId);
                const label = def?.label ?? bundleId.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
                return (
                  <div key={bundleId} className="border-l-2 border-primary/40 pl-2.5 py-0.5">
                    <span className="text-xs font-semibold text-foreground">{label} ({tests.length}):</span>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {tests.map((t, idx) => (
                        <span key={idx} className="text-[11px] bg-muted/80 text-foreground px-1.5 py-0.5 rounded border border-border/40 font-normal">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </details>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground font-medium">
              Common Pathologies ({spec.common_pathologies?.length ?? 0})
            </summary>
            <ul className="list-disc list-inside mt-2 ml-4 space-y-0.5">
              {spec.common_pathologies?.map((p, i) => (
                <li key={i} className="text-xs">{p}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </div>
  );
}

function SpecEditForm({ form, setForm, isNew, existingSpeciesKeys = [], newLabKey, setNewLabKey, newLabValue, setNewLabValue, newVitalKey, setNewVitalKey, newVitalValue, setNewVitalValue, newPathology, setNewPathology, newSkillName, setNewSkillName, newSkillCategory, setNewSkillCategory, newSkillDesc, setNewSkillDesc }: {
  form: Specialization;
  setForm: (f: Specialization) => void;
  isNew: boolean;
  existingSpeciesKeys?: string[];
  newLabKey: string;
  setNewLabKey: (v: string) => void;
  newLabValue: string;
  setNewLabValue: (v: string) => void;
  newVitalKey: string;
  setNewVitalKey: (v: string) => void;
  newVitalValue: string;
  setNewVitalValue: (v: string) => void;
  newPathology: string;
  setNewPathology: (v: string) => void;
  newSkillName: string;
  setNewSkillName: (v: string) => void;
  newSkillCategory: string;
  setNewSkillCategory: (v: string) => void;
  newSkillDesc: string;
  setNewSkillDesc: (v: string) => void;
}) {
  const [bulkModalType, setBulkModalType] = useState<"lab" | "vital" | null>(null);
  const [labSearch, setLabSearch] = useState("");
  const [vitalSearch, setVitalSearch] = useState("");
  const [editingRange, setEditingRange] = useState<{ kind: "lab" | "vital"; originalName: string; name: string; value: string } | null>(null);
  const [editError, setEditError] = useState("");
  const activeBundles = (form.metadata?.bundled_tests as BundledTestsMap | undefined)
    ?? form.bundled_tests ?? getDefaultBundledTests();

  const applyRangeEdit = () => {
    if (!editingRange) return;
    const name = editingRange.name.trim();
    const value = editingRange.value.trim();
    const ranges = editingRange.kind === "lab" ? form.lab_reference_ranges : form.vital_reference_ranges;
    if (!name || !value) {
      setEditError("Enter both a parameter name and a reference range.");
      return;
    }
    if (Object.keys(ranges).some((key) => key !== editingRange.originalName && key.toLowerCase() === name.toLowerCase())) {
      setEditError("A reference range with this parameter name already exists.");
      return;
    }
    const updatedRanges = Object.fromEntries(Object.entries(ranges).map(([key, currentValue]) =>
      key === editingRange.originalName ? [name, value] : [key, currentValue]
    ));
    if (editingRange.kind === "lab") {
      const updatedBundles = renameTestInBundles(activeBundles, editingRange.originalName, name);
      setForm({ ...form, lab_reference_ranges: updatedRanges, bundled_tests: updatedBundles, metadata: { ...(form.metadata ?? {}), bundled_tests: updatedBundles } });
    } else {
      setForm({ ...form, vital_reference_ranges: updatedRanges });
    }
    setEditingRange(null);
    setEditError("");
  };

  const handleApplyBulk = (newRanges: Record<string, string>, mode: "merge" | "replace") => {
    if (bulkModalType === "vital") {
      setForm({
        ...form,
        vital_reference_ranges:
          mode === "replace"
            ? newRanges
            : { ...form.vital_reference_ranges, ...newRanges },
      });
    } else if (bulkModalType === "lab") {
      setForm({
        ...form,
        lab_reference_ranges:
          mode === "replace"
            ? newRanges
            : { ...form.lab_reference_ranges, ...newRanges },
      });
    }
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <Label>Species</Label>
          {isNew ? (
            <Select value={form.species_key} onValueChange={(v) => setForm({ ...form, species_key: v })}>
              <SelectTrigger className="mt-1"><SelectValue placeholder="Select species" /></SelectTrigger>
              <SelectContent>
                {SPECIES_OPTIONS.map((s) => {
                  const alreadyExists = existingSpeciesKeys.includes(s.key);
                  return (
                    <SelectItem key={s.key} value={s.key} disabled={alreadyExists}>
                      {alreadyExists ? `${s.label} (Already configured — edit card below)` : s.label}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          ) : (
            <Input value={form.species_key} disabled className="mt-1" />
          )}
        </div>
        <div>
          <Label>Display Name</Label>
          <Input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} className="mt-1" />
        </div>
      </div>

      <div>
        <Label>Behavior Prompt</Label>
        <Textarea value={form.behavior_prompt} onChange={(e) => setForm({ ...form, behavior_prompt: e.target.value })} rows={4} className="mt-1 text-sm font-mono" />
      </div>

      {/* Skills */}
      <div>
        <Label className="text-sm font-medium">Skills</Label>
        <div className="flex flex-wrap gap-1 mt-1 mb-2">
          {form.skills.map((s, i) => (
            <span key={i} className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full flex items-center gap-1">
              {s.name}
              <button className="hover:text-destructive" onClick={() => {
                const next = [...form.skills];
                next.splice(i, 1);
                setForm({ ...form, skills: next });
              }}><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <Input placeholder="Skill name" value={newSkillName} onChange={(e) => setNewSkillName(e.target.value)} className="flex-1" />
          <Input placeholder="Category" value={newSkillCategory} onChange={(e) => setNewSkillCategory(e.target.value)} className="w-28" />
          <Button size="sm" onClick={() => {
            if (!newSkillName.trim()) return;
            setForm({ ...form, skills: [...form.skills, { name: newSkillName.trim(), category: newSkillCategory.trim() || undefined, description: newSkillDesc.trim() || undefined }] });
            setNewSkillName(""); setNewSkillCategory(""); setNewSkillDesc("");
          }}>Add</Button>
        </div>
      </div>

      {/* Vital Reference Ranges */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2">
            <Label className="text-sm font-medium">Vital Reference Ranges</Label>
            <span className="text-xs bg-muted text-muted-foreground px-1.5 py-0.5 rounded-full">
              {Object.keys(form.vital_reference_ranges).length}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setBulkModalType("vital")}
            className="h-7 text-xs gap-1 border-dashed hover:border-solid"
          >
            <ClipboardList className="h-3.5 w-3.5 text-primary" /> Bulk Paste
          </Button>
        </div>

        {Object.keys(form.vital_reference_ranges).length > 6 && (
          <div className="relative mb-2">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Filter vital ranges..."
              value={vitalSearch}
              onChange={(e) => setVitalSearch(e.target.value)}
              className="h-8 pl-8 text-xs"
            />
          </div>
        )}

        <div className="space-y-1 mt-1 mb-2 max-h-48 overflow-y-auto divide-y divide-border/40">
          {Object.entries(form.vital_reference_ranges)
            .filter(([k, v]) => !vitalSearch || k.toLowerCase().includes(vitalSearch.toLowerCase()) || v.toLowerCase().includes(vitalSearch.toLowerCase()))
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => (
            <div key={k} className="flex items-center gap-2 py-1 text-xs">
              <span className="font-medium w-40 truncate" title={k}>{k}:</span>
              <span className="flex-1 truncate" title={v}>{v}</span>
              <button
                type="button"
                aria-label={`Edit ${k}`}
                title={`Edit ${k}`}
                className="flex items-center gap-1 p-0.5 text-primary hover:text-primary/80"
                onClick={() => { setEditingRange({ kind: "vital", originalName: k, name: k, value: v }); setEditError(""); }}
              >
                <Edit className="h-3.5 w-3.5" /> Edit
              </button>
              <button
                type="button"
                className="text-destructive hover:text-destructive/80 p-0.5"
                onClick={() => {
                  const next = { ...form.vital_reference_ranges };
                  delete next[k];
                  setForm({ ...form, vital_reference_ranges: next });
                }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {Object.keys(form.vital_reference_ranges).length === 0 && (
            <p className="text-xs text-muted-foreground py-2 italic">No vital ranges added yet.</p>
          )}
        </div>
        <div className="flex gap-2">
          <Input placeholder="Parameter" value={newVitalKey} onChange={(e) => setNewVitalKey(e.target.value)} className="flex-1" />
          <Input placeholder="Normal range" value={newVitalValue} onChange={(e) => setNewVitalValue(e.target.value)} className="flex-1" />
          <Button size="sm" type="button" onClick={() => {
            if (!newVitalKey.trim()) return;
            setForm({ ...form, vital_reference_ranges: { ...form.vital_reference_ranges, [newVitalKey.trim()]: newVitalValue.trim() } });
            setNewVitalKey(""); setNewVitalValue("");
          }}>Add</Button>
        </div>
      </div>

      {/* Lab Reference Ranges */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2">
            <Label className="text-sm font-medium">Lab Reference Ranges</Label>
            <span className="text-xs bg-muted text-muted-foreground px-1.5 py-0.5 rounded-full">
              {Object.keys(form.lab_reference_ranges).length}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setBulkModalType("lab")}
            className="h-7 text-xs gap-1 border-dashed hover:border-solid"
          >
            <ClipboardList className="h-3.5 w-3.5 text-primary" /> Bulk Paste
          </Button>
        </div>

        {Object.keys(form.lab_reference_ranges).length > 6 && (
          <div className="relative mb-2">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Filter lab parameters..."
              value={labSearch}
              onChange={(e) => setLabSearch(e.target.value)}
              className="h-8 pl-8 text-xs"
            />
          </div>
        )}

        <div className="mb-2">
          <LabReferenceRangesTable
            ranges={form.lab_reference_ranges}
            bundles={activeBundles}
            filter={labSearch}
            onBundleChange={(updated) => setForm({ ...form, bundled_tests: updated, metadata: { ...(form.metadata ?? {}), bundled_tests: updated } })}
            onEdit={(name, value) => { setEditingRange({ kind: "lab", originalName: name, name, value }); setEditError(""); }}
            onRemove={(name) => {
              const next = { ...form.lab_reference_ranges };
              delete next[name];
              setForm({ ...form, lab_reference_ranges: next });
            }}
          />
        </div>
        <div className="flex gap-2">
          <Input placeholder="Parameter" value={newLabKey} onChange={(e) => setNewLabKey(e.target.value)} className="flex-1" />
          <Input placeholder="Normal range" value={newLabValue} onChange={(e) => setNewLabValue(e.target.value)} className="flex-1" />
          <Button size="sm" type="button" onClick={() => {
            if (!newLabKey.trim()) return;
            setForm({ ...form, lab_reference_ranges: { ...form.lab_reference_ranges, [newLabKey.trim()]: newLabValue.trim() } });
            setNewLabKey(""); setNewLabValue("");
          }}>Add</Button>
        </div>
      </div>

      <Dialog open={editingRange !== null} onOpenChange={(open) => { if (!open) { setEditingRange(null); setEditError(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit reference range</DialogTitle></DialogHeader>
          {editingRange && (
            <div className="space-y-4">
              <div>
                <Label htmlFor="edit-range-name">Parameter</Label>
                <Input id="edit-range-name" className="mt-1" value={editingRange.name} onChange={(event) => { setEditingRange({ ...editingRange, name: event.target.value }); setEditError(""); }} />
              </div>
              <div>
                <Label htmlFor="edit-range-value">Reference range</Label>
                <Textarea id="edit-range-value" className="mt-1" rows={3} value={editingRange.value} onChange={(event) => { setEditingRange({ ...editingRange, value: event.target.value }); setEditError(""); }} />
              </div>
              {editError && <p role="alert" className="text-sm text-destructive">{editError}</p>}
              <p className="text-xs text-muted-foreground">Click Save changes on the nurse card after applying this edit.</p>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => { setEditingRange(null); setEditError(""); }}>Cancel</Button>
                <Button type="button" onClick={applyRangeEdit}>Apply edit</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <BulkReferenceRangesDialog
        open={bulkModalType !== null}
        onOpenChange={(open) => {
          if (!open) setBulkModalType(null);
        }}
        title={bulkModalType === "vital" ? "Bulk Paste Vital Reference Ranges" : "Bulk Paste Lab Reference Ranges"}
        existingCount={bulkModalType === "vital" ? Object.keys(form.vital_reference_ranges).length : Object.keys(form.lab_reference_ranges).length}
        onApply={handleApplyBulk}
      />

      {/* Bundled Tests & Panels */}
      <BundledTestsEditor
        bundles={
          activeBundles
        }
        onChange={(updated) => {
          setForm({
            ...form,
            bundled_tests: updated,
            metadata: {
              ...(form.metadata ?? {}),
              bundled_tests: updated,
            },
          });
        }}
        availableLabKeys={Object.keys(form.lab_reference_ranges ?? {})}
      />

      {/* Common Pathologies */}
      <div>
        <Label className="text-sm font-medium">Common Pathologies</Label>
        <div className="flex flex-wrap gap-1 mt-1 mb-2">
          {form.common_pathologies.map((p, i) => (
            <span key={i} className="text-xs bg-muted px-2 py-0.5 rounded-full flex items-center gap-1">
              {p}
              <button className="hover:text-destructive" onClick={() => {
                const next = [...form.common_pathologies];
                next.splice(i, 1);
                setForm({ ...form, common_pathologies: next });
              }}><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <Input placeholder="Pathology name" value={newPathology} onChange={(e) => setNewPathology(e.target.value)} className="flex-1" />
          <Button size="sm" onClick={() => {
            if (!newPathology.trim()) return;
            setForm({ ...form, common_pathologies: [...form.common_pathologies, newPathology.trim()] });
            setNewPathology("");
          }}>Add</Button>
        </div>
      </div>
    </div>
  );
}
