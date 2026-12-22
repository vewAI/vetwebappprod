"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { fetchCases } from "@/features/case-selection/services/caseService";
import { buildAuthHeaders } from "@/lib/auth-headers";
import type { Case } from "@/features/case-selection/models/case";
import { RecheckPlanEditor } from "@/features/stages/components/RecheckPlanEditor";
import { newRecheckOutcome, validateRecheckOutcomes } from "@/features/stages/recheckPlan";
import {
  getDefaultStageDataPermissions,
  isNonOwnerTutorTeamRoles,
  resolveStageDataPermissions,
} from "@/features/stages/utils/stageDataPermissions";
import { resolveStageDurationMinutes } from "@/features/stages/utils/stageTimer";
import { DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE } from "@/features/stages/types";
import { Check, Clock, Loader2, AlertCircle, Plus, ArrowUp, ArrowDown, Trash2, Sparkles, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { caseAttemptHref } from "@/features/case-selection/caseViewHref";
import {
  extractPersonaClass,
  isLibraryPersonaRow,
  PERSONA_CLASS_BY_ID,
} from "@/features/personas/models/personaClass";

type EditableStage = {
  id?: string;
  title: string;
  description: string;
  persona_role_key: string;
  role_label: string;
  role_info_key: string;
  feedback_prompt_key: string;
  stage_prompt: string;
  transition_message: string;
  is_active: boolean;
  min_user_turns: number;
  min_assistant_turns: number;
  settings: Record<string, unknown>;
};

type StageTypeId = "history" | "physical" | "diagnostic" | "laboratory" | "treatment" | "communication" | "recheck_transition" | "custom";

type StageTypeDefinition = {
  id: StageTypeId;
  label: string;
  summary: string;
  chipClassName: string;
  cardClassName: string;
  defaultTitle: string;
  defaultDescription: string;
  defaultPersonaRoleKey: string;
  defaultRoleLabel: string;
  defaultRoleInfoKey: string;
  defaultFeedbackPromptKey: string;
  defaultTransitionMessage?: string;
};

const STAGE_TYPES: StageTypeDefinition[] = [
  {
    id: "history",
    label: "History",
    summary: "Collect symptom history and context from the owner.",
    chipClassName: "border-amber-500/70 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-900/35 dark:text-amber-100",
    cardClassName: "border-amber-400/70 bg-amber-50/65 dark:border-amber-700/70 dark:bg-amber-950/25",
    defaultTitle: "History Taking",
    defaultDescription: "Start the clinical interview and gather all relevant case details.",
    defaultPersonaRoleKey: "owner",
    defaultRoleLabel: "Client (Horse Owner)",
    defaultRoleInfoKey: "getOwnerPrompt",
    defaultFeedbackPromptKey: "getHistoryFeedbackPrompt",
  },
  {
    id: "physical",
    label: "Physical Exam",
    summary: "Request and interpret physical examination findings.",
    chipClassName: "border-emerald-500/70 bg-emerald-100 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-900/35 dark:text-emerald-100",
    cardClassName: "border-emerald-400/70 bg-emerald-50/65 dark:border-emerald-700/70 dark:bg-emerald-950/25",
    defaultTitle: "Physical Examination",
    defaultDescription: "Ask for all physical examination findings needed to move forward.",
    defaultPersonaRoleKey: "veterinary-nurse",
    defaultRoleLabel: "Veterinary Nurse",
    defaultRoleInfoKey: "getPhysicalExamPrompt",
    defaultFeedbackPromptKey: "getPhysicalExamFeedbackPrompt",
  },
  {
    id: "diagnostic",
    label: "Diagnostic Plan",
    summary: "Explain diagnostic hypotheses and planned tests.",
    chipClassName: "border-sky-500/70 bg-sky-100 text-sky-950 dark:border-sky-700 dark:bg-sky-900/35 dark:text-sky-100",
    cardClassName: "border-sky-400/70 bg-sky-50/65 dark:border-sky-700/70 dark:bg-sky-950/25",
    defaultTitle: "Diagnostic Planning",
    defaultDescription: "Explain likely differentials and which tests you want to run.",
    defaultPersonaRoleKey: "owner",
    defaultRoleLabel: "Client (Horse Owner)",
    defaultRoleInfoKey: "getOwnerFollowUpPrompt",
    defaultFeedbackPromptKey: "getOwnerFollowUpFeedbackPrompt",
  },
  {
    id: "laboratory",
    label: "Lab & Imaging",
    summary: "Request diagnostics, imaging, and lab outputs.",
    chipClassName: "border-cyan-500/70 bg-cyan-100 text-cyan-950 dark:border-cyan-700 dark:bg-cyan-900/35 dark:text-cyan-100",
    cardClassName: "border-cyan-400/70 bg-cyan-50/65 dark:border-cyan-700/70 dark:bg-cyan-950/25",
    defaultTitle: "Laboratory & Tests",
    defaultDescription: "Ask for test results and diagnostic imaging as needed.",
    defaultPersonaRoleKey: "veterinary-nurse",
    defaultRoleLabel: "Laboratory Technician",
    defaultRoleInfoKey: "getDiagnosticPrompt",
    defaultFeedbackPromptKey: "",
  },
  {
    id: "treatment",
    label: "Treatment",
    summary: "Define therapeutic plan and care instructions.",
    chipClassName: "border-rose-500/70 bg-rose-100 text-rose-950 dark:border-rose-700 dark:bg-rose-900/35 dark:text-rose-100",
    cardClassName: "border-rose-400/70 bg-rose-50/65 dark:border-rose-700/70 dark:bg-rose-950/25",
    defaultTitle: "Treatment Plan",
    defaultDescription: "Give specific treatment instructions, medication, and monitoring plan.",
    defaultPersonaRoleKey: "veterinary-nurse",
    defaultRoleLabel: "Veterinary Nurse",
    defaultRoleInfoKey: "getTreatmentPlanPrompt",
    defaultFeedbackPromptKey: "",
  },
  {
    id: "communication",
    label: "Client Communication",
    summary: "Communicate diagnosis, prognosis, and options to owner.",
    chipClassName: "border-orange-500/70 bg-orange-100 text-orange-950 dark:border-orange-700 dark:bg-orange-900/35 dark:text-orange-100",
    cardClassName: "border-orange-400/70 bg-orange-50/65 dark:border-orange-700/70 dark:bg-orange-950/25",
    defaultTitle: "Client Communication",
    defaultDescription: "Explain diagnosis and treatment options in client-friendly language.",
    defaultPersonaRoleKey: "owner",
    defaultRoleLabel: "Client (Horse Owner)",
    defaultRoleInfoKey: "getOwnerDiagnosisPrompt",
    defaultFeedbackPromptKey: "",
  },
  {
    id: "recheck_transition",
    label: "Recheck transition",
    summary: "Show a written time jump before the next owner or nurse encounter.",
    chipClassName: "border-orange-500/70 bg-orange-100 text-orange-950 dark:border-orange-700 dark:bg-orange-900/35 dark:text-orange-100",
    cardClassName: "border-orange-400/70 bg-orange-50/65 dark:border-orange-700/70 dark:bg-orange-950/25",
    defaultTitle: "Recheck transition",
    defaultDescription: "",
    defaultPersonaRoleKey: "owner",
    defaultRoleLabel: "Recheck notice",
    defaultRoleInfoKey: "",
    defaultFeedbackPromptKey: "",
    defaultTransitionMessage: "Four days after the initial consultation, the horse returns for a recheck. Meet the owner, ask how the horse has been, and carry out your recheck assessment.",
  },
  {
    id: "custom",
    label: "Custom",
    summary: "Custom step for special flows or institution-specific teaching moments.",
    chipClassName: "border-slate-500/70 bg-slate-100 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100",
    cardClassName: "border-slate-300/70 bg-slate-50/65 dark:border-slate-700/70 dark:bg-slate-900/60",
    defaultTitle: "Custom Stage",
    defaultDescription: "",
    defaultPersonaRoleKey: "owner",
    defaultRoleLabel: "Client (Owner)",
    defaultRoleInfoKey: "",
    defaultFeedbackPromptKey: "",
  },
];

const STAGE_TYPE_BY_ID: Record<StageTypeId, StageTypeDefinition> = STAGE_TYPES.reduce(
  (acc, stageType) => {
    acc[stageType.id] = stageType;
    return acc;
  },
  {} as Record<StageTypeId, StageTypeDefinition>,
);

const BASE_PERSONA_OPTIONS = [
  { value: "owner", label: "Client / Owner" },
  { value: "veterinary-nurse", label: "Veterinary Nurse" },
  { value: "lab-technician", label: "Laboratory Technician" },
  { value: "veterinarian", label: "Veterinarian (Colleague / Specialist)" },
];

const ROLE_INFO_OPTIONS = [
  { value: "", label: "No specific script" },
  { value: "getOwnerPrompt", label: "History interview script" },
  { value: "getPhysicalExamPrompt", label: "Physical exam findings script" },
  { value: "getDiagnosticPrompt", label: "Lab and diagnostic results script" },
  { value: "getOwnerFollowUpPrompt", label: "Diagnostic planning discussion script" },
  { value: "getOwnerDiagnosisPrompt", label: "Final client communication script" },
  { value: "getTreatmentPlanPrompt", label: "Treatment planning script" },
];

const FEEDBACK_OPTIONS = [
  { value: "", label: "No stage-specific feedback script" },
  { value: "getHistoryFeedbackPrompt", label: "History feedback rubric" },
  { value: "getPhysicalExamFeedbackPrompt", label: "Physical exam feedback rubric" },
  { value: "getOwnerFollowUpFeedbackPrompt", label: "Diagnostic planning feedback rubric" },
];

function isStageTypeId(value: unknown): value is StageTypeId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(STAGE_TYPE_BY_ID, value);
}

function normalizeStage(input: Record<string, unknown>): EditableStage {
  const settings =
    typeof input.settings === "object" && input.settings
      ? (input.settings as Record<string, unknown>)
      : {};
  const isRecheck = settings.stage_type === "recheck_transition";
  const rawTransition = String(input.transition_message ?? "");
  return {
    id: input.id != null ? String(input.id) : undefined,
    title: String(input.title ?? ""),
    description: String(input.description ?? ""),
    persona_role_key: String(input.persona_role_key ?? "owner"),
    role_label: String(input.role_label ?? ""),
    role_info_key: String(input.role_info_key ?? ""),
    feedback_prompt_key: String(input.feedback_prompt_key ?? ""),
    stage_prompt: String(input.stage_prompt ?? ""),
    transition_message:
      !isRecheck && !rawTransition.trim()
        ? DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE
        : rawTransition,
    is_active: input.is_active !== false,
    min_user_turns: Number(input.min_user_turns ?? 0),
    min_assistant_turns: Number(input.min_assistant_turns ?? 0),
    settings,
  };
}

function createBlankStage(): EditableStage {
  return {
    title: "New Stage",
    description: "",
    persona_role_key: "owner",
    role_label: "Client (Owner)",
    role_info_key: "",
    feedback_prompt_key: "",
    stage_prompt: "",
    transition_message: DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE,
    is_active: true,
    min_user_turns: 0,
    min_assistant_turns: 0,
    settings: { stage_type: "custom" },
  };
}

function detectStageType(stage: EditableStage): StageTypeId {
  const fromSettings = stage.settings?.stage_type;
  if (isStageTypeId(fromSettings)) {
    return fromSettings;
  }

  const roleInfoMap: Record<string, StageTypeId> = {
    getOwnerPrompt: "history",
    getPhysicalExamPrompt: "physical",
    getDiagnosticPrompt: "laboratory",
    getOwnerFollowUpPrompt: "diagnostic",
    getOwnerDiagnosisPrompt: "communication",
    getTreatmentPlanPrompt: "treatment",
  };

  const mapped = roleInfoMap[stage.role_info_key];
  if (mapped) return mapped;

  const title = stage.title.toLowerCase();
  if (title.includes("history")) return "history";
  if (title.includes("physical")) return "physical";
  if (title.includes("diagnostic")) return "diagnostic";
  if (title.includes("laboratory") || title.includes("test")) return "laboratory";
  if (title.includes("treatment")) return "treatment";
  if (title.includes("communication") || title.includes("owner")) return "communication";

  return "custom";
}

function getOptionLabel(options: Array<{ value: string; label: string }>, value: string): string {
  return options.find((option) => option.value === value)?.label ?? (value || "Not set");
}

function hasPreviousEncounter(index: number, stages: EditableStage[]): boolean {
  return stages.slice(0, index).some(
    (previous) => previous.is_active && detectStageType(previous) !== "recheck_transition"
  );
}

function hasNextEncounter(index: number, stages: EditableStage[]): boolean {
  return stages.slice(index + 1).some(
    (following) => following.is_active && detectStageType(following) !== "recheck_transition"
  );
}

function getStageValidationError(
  stage: EditableStage,
  index: number,
  stages: EditableStage[]
): string | null {
  if (!stage.title.trim()) {
    return `Stage ${index + 1}: Title is required`;
  }
  if (!stage.persona_role_key.trim()) {
    return `Stage ${index + 1}: Who answers in this stage is required`;
  }
  if (stage.is_active && detectStageType(stage) === "recheck_transition") {
    if (!stage.transition_message.trim()) {
      return `Stage ${index + 1} (Recheck transition): Please enter a transition notice message for students before the recheck`;
    }
    const hasPrev = hasPreviousEncounter(index, stages);
    const hasNext = hasNextEncounter(index, stages);
    if (!hasPrev && !hasNext) {
      return `Stage ${index + 1} (Recheck transition): Must be placed between two active encounters`;
    }
    if (!hasPrev) {
      return `Stage ${index + 1} (Recheck transition): Must follow an initial consultation stage`;
    }
    if (!hasNext) {
      return `Stage ${index + 1} (Recheck transition): Must be followed by an active encounter stage (e.g. Recheck Exam or Consultation)`;
    }
    if (stage.settings.recheck_outcomes !== undefined) {
      const outcomeError = validateRecheckOutcomes(stage.settings.recheck_outcomes);
      if (outcomeError) {
        return `Stage ${index + 1}: ${outcomeError}`;
      }
    }
  }
  return null;
}

export default function CaseStageManagerPage() {
  const [requestedCaseId, setRequestedCaseId] = useState<string>("");
  const [cases, setCases] = useState<Case[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string>("");
  const [source, setSource] = useState<"db" | "hardcoded" | "">("");
  const [stages, setStages] = useState<EditableStage[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("[]");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [extractingStages, setExtractingStages] = useState(false);
  const [extractNotice, setExtractNotice] = useState<string | null>(null);
  const [showCustomExtract, setShowCustomExtract] = useState(false);
  const [extractFile, setExtractFile] = useState<File | null>(null);
  const [extractPasteText, setExtractPasteText] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [invalidStageIndex, setInvalidStageIndex] = useState<number | null>(null);
  const [error, setError] = useState<string>("");
  const [customPersonaOptions, setCustomPersonaOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [casePersonaOptions, setCasePersonaOptions] = useState<Array<{ value: string; label: string }>>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const headers = await buildAuthHeaders();
        const res = await fetch("/api/global-personas", { headers });
        if (!res.ok) return;
        const payload = await res.json().catch(() => ({ personas: [] }));
        const rows = Array.isArray(payload?.personas) ? payload.personas : [];
        const baseValues = new Set(BASE_PERSONA_OPTIONS.map((o) => o.value));
        const customOpts: Array<{ value: string; label: string }> = [];
        for (const row of rows) {
          if (!row?.role_key || baseValues.has(row.role_key)) continue;
          if (!isLibraryPersonaRow(row)) continue;
          const cls = extractPersonaClass(row.role_key, row.metadata ?? null);
          const clsLabel = PERSONA_CLASS_BY_ID[cls]?.label ?? cls;
          const name = row.display_name || row.role_key;
          customOpts.push({ value: row.role_key, label: `${name} (${clsLabel})` });
        }
        if (!cancelled) setCustomPersonaOptions(customOpts);
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedCaseId) {
      setCasePersonaOptions([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const headers = await buildAuthHeaders();
        const res = await fetch(`/api/personas?caseId=${encodeURIComponent(selectedCaseId)}`, { headers });
        if (!res.ok) {
          if (!cancelled) setCasePersonaOptions([]);
          return;
        }
        const payload = await res.json().catch(() => ({ personas: [] }));
        const rows = Array.isArray(payload?.personas) ? payload.personas : [];
        const baseValues = new Set(BASE_PERSONA_OPTIONS.map((o) => o.value));
        const opts: Array<{ value: string; label: string }> = [];
        for (const row of rows) {
          if (!row?.role_key || baseValues.has(row.role_key)) continue;
          // Only include case-owned additional personas (global library rows are already in customPersonaOptions)
          if (row.case_id && String(row.case_id) !== selectedCaseId) continue;
          if (!row.case_id) continue;
          const cls = extractPersonaClass(row.role_key, row.metadata ?? null);
          const clsLabel = PERSONA_CLASS_BY_ID[cls]?.label ?? cls;
          const name = row.display_name || row.role_key;
          opts.push({ value: row.role_key, label: `${name} (${clsLabel}) — Case Persona` });
        }
        if (!cancelled) setCasePersonaOptions(opts);
      } catch {
        if (!cancelled) setCasePersonaOptions([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCaseId]);

  const personaOptions = useMemo(() => {
    const merged: Array<{ value: string; label: string }> = [...BASE_PERSONA_OPTIONS];
    const seen = new Set(merged.map((o) => o.value));
    for (const opt of [...casePersonaOptions, ...customPersonaOptions]) {
      if (!seen.has(opt.value)) {
        seen.add(opt.value);
        merged.push(opt);
      }
    }
    return merged;
  }, [casePersonaOptions, customPersonaOptions]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const caseId = new URLSearchParams(window.location.search).get("caseId")?.trim() ?? "";
      setRequestedCaseId(caseId);
    } catch {
      setRequestedCaseId("");
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const data = await fetchCases({ includeUnpublished: true, limit: 200 });
        setCases(data ?? []);
        if (data?.length) {
          const requestedExists = requestedCaseId
            ? data.some((caseItem) => caseItem.id === requestedCaseId)
            : false;
          setSelectedCaseId(requestedExists ? requestedCaseId : data[0].id);
        }
      } catch (err) {
        setError(`Failed to load cases: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [requestedCaseId]);

  const loadStages = async (caseId: string) => {
    if (!caseId) return;
    setLoading(true);
    setError("");
    setInvalidStageIndex(null);
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/stages`, {
        cache: "no-store",
        headers: await buildAuthHeaders(),
      });
      const payload = (await response.json().catch(() => null)) as {
        stages?: Array<Record<string, unknown>>;
        source?: "db" | "hardcoded";
        error?: string;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.error ?? `Failed to load stages (${response.status})`);
      }

      const normalized = (payload?.stages ?? []).map(normalizeStage);
      const snapshot = JSON.stringify(normalized);
      setStages(normalized);
      setSavedSnapshot(snapshot);
      setSource(payload?.source ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStages([]);
      setSavedSnapshot("[]");
      setSource("");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!selectedCaseId) return;
    setSaveStatus("idle");
    setInvalidStageIndex(null);
    setExtractNotice(null);
    setShowCustomExtract(false);
    setExtractFile(null);
    setExtractPasteText("");
    void loadStages(selectedCaseId);
  }, [selectedCaseId]);

  const isDirty = useMemo(() => JSON.stringify(stages) !== savedSnapshot, [stages, savedSnapshot]);

  const clearSaveStatusOnEdit = () => {
    if (saveStatus !== "idle") setSaveStatus("idle");
    if (error) setError("");
    if (invalidStageIndex !== null) setInvalidStageIndex(null);
  };

  const selectedCase = useMemo(
    () => cases.find((caseItem) => caseItem.id === selectedCaseId),
    [cases, selectedCaseId],
  );
  const selectedCaseTitle = selectedCase?.title || selectedCaseId;
  const [recheckNurse, setRecheckNurse] = useState<Record<string, unknown> | null>(null);
  const species = selectedCase?.species;
  useEffect(() => {
    let cancelled = false;
    setRecheckNurse(null);
    if (!species) return;
    void buildAuthHeaders().then(headers =>
      fetch("/api/personas/nurse?species=" + encodeURIComponent(species), { headers })
    ).then(res => res.ok ? res.json() : null).then(data => {
      if (!cancelled) setRecheckNurse(data?.nurse ?? null);
    }).catch(() => { if (!cancelled) setRecheckNurse(null); });
    return () => { cancelled = true; };
  }, [species]);
  const isSelectedCaseNonOwnerTutor = useMemo(
    () => isNonOwnerTutorTeamRoles(selectedCase?.selectedPersonaRoles),
    [selectedCase?.selectedPersonaRoles],
  );

  const stageMetrics = useMemo(() => {
    const activeCount = stages.filter((stage) => stage.is_active).length;
    return {
      total: stages.length,
      active: activeCount,
      inactive: Math.max(0, stages.length - activeCount),
    };
  }, [stages]);

  const updateStage = (index: number, partial: Partial<EditableStage>) => {
    clearSaveStatusOnEdit();
    setStages((prev) => prev.map((stage, idx) => (idx === index ? { ...stage, ...partial } : stage)));
  };

  const applyStageType = (index: number, typeId: StageTypeId) => {
    const typeDef = STAGE_TYPE_BY_ID[typeId];
    clearSaveStatusOnEdit();
    setStages((prev) =>
      prev.map((stage, idx) => {
        if (idx !== index) return stage;
        const transitionMessage =
          typeId === "recheck_transition"
            ? (stage.transition_message.trim() ? stage.transition_message : (typeDef.defaultTransitionMessage ?? ""))
            : stage.transition_message;
        const defaultOutcomes =
          typeId === "recheck_transition" &&
          (!stage.settings?.recheck_outcomes ||
            (Array.isArray(stage.settings.recheck_outcomes) && stage.settings.recheck_outcomes.length === 0))
            ? [newRecheckOutcome()]
            : stage.settings?.recheck_outcomes;
        const typeDefaults = getDefaultStageDataPermissions(typeId, {
          isNonOwnerTutorCase: isSelectedCaseNonOwnerTutor,
        });
        const nextSettings: Record<string, unknown> = {
          ...(stage.settings ?? {}),
          stage_type: typeId,
          ...(defaultOutcomes ? { recheck_outcomes: defaultOutcomes } : {}),
        };
        if (typeId === "recheck_transition") {
          delete nextSettings.allow_physical;
          delete nextSettings.allow_diagnostics;
        } else {
          nextSettings.allow_physical = typeDefaults.allowPhysical;
          nextSettings.allow_diagnostics = typeDefaults.allowDiagnostics;
        }
        return {
          ...stage,
          title: typeDef.defaultTitle,
          description: typeDef.defaultDescription,
          persona_role_key: typeDef.defaultPersonaRoleKey,
          role_label: typeDef.defaultRoleLabel,
          role_info_key: typeDef.defaultRoleInfoKey,
          feedback_prompt_key: typeDef.defaultFeedbackPromptKey,
          transition_message: transitionMessage,
          stage_prompt: typeId === "recheck_transition" ? "" : stage.stage_prompt,
          min_user_turns: typeId === "recheck_transition" ? 0 : stage.min_user_turns,
          min_assistant_turns: typeId === "recheck_transition" ? 0 : stage.min_assistant_turns,
          settings: nextSettings,
        };
      }),
    );
  };

  const setAllStagesFluid = (fluid: boolean) => {
    clearSaveStatusOnEdit();
    setStages((prev) =>
      prev.map((stage) => {
        const typeId = detectStageType(stage);
        if (typeId === "recheck_transition") return stage;
        const nextSettings = { ...(stage.settings ?? {}) };
        if (fluid) {
          nextSettings.allow_physical = true;
          nextSettings.allow_diagnostics = true;
        } else {
          const osceDefaults = getDefaultStageDataPermissions(typeId);
          nextSettings.allow_physical = osceDefaults.allowPhysical;
          nextSettings.allow_diagnostics = osceDefaults.allowDiagnostics;
        }
        return { ...stage, settings: nextSettings };
      }),
    );
  };

  const updateStageDataPermission = (
    index: number,
    key: "allow_physical" | "allow_diagnostics",
    value: boolean,
  ) => {
    clearSaveStatusOnEdit();
    setStages((prev) =>
      prev.map((stage, idx) => {
        if (idx !== index) return stage;
        const typeId = detectStageType(stage);
        const current = resolveStageDataPermissions(stage.settings, typeId, {
          isNonOwnerTutorCase: isSelectedCaseNonOwnerTutor,
        });
        return {
          ...stage,
          settings: {
            ...(stage.settings ?? {}),
            allow_physical: key === "allow_physical" ? value : current.allowPhysical,
            allow_diagnostics: key === "allow_diagnostics" ? value : current.allowDiagnostics,
          },
        };
      }),
    );
  };

  const updateStageDurationMinutes = (index: number, rawValue: string) => {
    clearSaveStatusOnEdit();
    const trimmed = rawValue.trim();
    const parsed = trimmed === "" ? null : Number(trimmed);
    setStages((prev) =>
      prev.map((stage, idx) => {
        if (idx !== index) return stage;
        const nextSettings = { ...(stage.settings ?? {}) };
        if (parsed === null || !Number.isFinite(parsed) || parsed <= 0) {
          delete nextSettings.suggested_duration_minutes;
          delete nextSettings.time_limit_seconds;
          delete nextSettings.duration_seconds;
          // Persist explicit opt-out so runtime document-timing inference stays disabled.
          nextSettings.timer_mode = "none";
        } else {
          const clamped = Math.min(240, Math.round(parsed * 10) / 10);
          nextSettings.suggested_duration_minutes = clamped;
          nextSettings.time_limit_seconds = Math.round(clamped * 60);
          nextSettings.timer_mode = "suggested";
        }
        return {
          ...stage,
          settings: nextSettings,
        };
      }),
    );
  };

  const totalSuggestedMinutes = useMemo(() => {
    let sum = 0;
    let count = 0;
    for (const s of stages) {
      if (!s.is_active || detectStageType(s) === "recheck_transition") continue;
      const mins = resolveStageDurationMinutes(s);
      if (mins !== null && mins > 0) {
        sum += mins;
        count += 1;
      }
    }
    return count > 0 ? Math.round(sum * 10) / 10 : null;
  }, [stages]);

  const moveStage = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= stages.length) return;
    clearSaveStatusOnEdit();
    setStages((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const deleteStage = (index: number) => {
    clearSaveStatusOnEdit();
    setStages((prev) => prev.filter((_, idx) => idx !== index));
  };

  const addStage = () => {
    clearSaveStatusOnEdit();
    setStages((prev) => [...prev, createBlankStage()]);
  };

  const insertStageAfter = (index: number) => {
    clearSaveStatusOnEdit();
    const blank = createBlankStage();
    setStages((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, blank);
      return next;
    });
  };

  const addFollowUpStageAfter = (index: number) => {
    clearSaveStatusOnEdit();
    const followUpStage: EditableStage = {
      title: "Recheck Examination",
      description: "Ask for follow-up examination findings and reassess clinical status.",
      persona_role_key: "veterinary-nurse",
      role_label: "Veterinary Nurse",
      role_info_key: "getPhysicalExamPrompt",
      feedback_prompt_key: "getPhysicalExamFeedbackPrompt",
      stage_prompt: "",
      transition_message: DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE,
      is_active: true,
      min_user_turns: 0,
      min_assistant_turns: 0,
      settings: { stage_type: "physical" },
    };
    setStages((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, followUpStage);
      return next;
    });
  };

  const saveStages = async () => {
    if (!selectedCaseId) return;

    for (let index = 0; index < stages.length; index++) {
      const stage = stages[index];
      const stageError = getStageValidationError(stage, index, stages);
      if (stageError) {
        setError(stageError);
        setSaveStatus("error");
        setInvalidStageIndex(index);
        if (typeof document !== "undefined") {
          const el = document.getElementById(`stage-card-${index}`);
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }
        return;
      }
    }

    setSaving(true);
    setSaveStatus("saving");
    setError("");
    setInvalidStageIndex(null);

    try {
      const payload = {
        stages: stages.map((stage) => {
          const typeId = detectStageType(stage);
          const nextSettings: Record<string, unknown> = { ...(stage.settings ?? {}) };
          if (typeId !== "recheck_transition") {
            // Always persist explicit booleans matching the visible checkboxes so
            // Live never falls back to a different default than what was shown.
            const perms = resolveStageDataPermissions(nextSettings, typeId, {
              isNonOwnerTutorCase: isSelectedCaseNonOwnerTutor,
            });
            nextSettings.allow_physical = perms.allowPhysical;
            nextSettings.allow_diagnostics = perms.allowDiagnostics;
          }
          return {
            id: stage.id ?? null,
            title: stage.title,
            description: stage.description,
            persona_role_key: stage.persona_role_key,
            role_label: stage.role_label || null,
            role_info_key: stage.role_info_key || null,
            feedback_prompt_key: stage.feedback_prompt_key || null,
            stage_prompt: stage.stage_prompt || null,
            transition_message: stage.transition_message || null,
            is_active: stage.is_active,
            min_user_turns: Number(stage.min_user_turns || 0),
            min_assistant_turns: Number(stage.min_assistant_turns || 0),
            settings: nextSettings,
          };
        }),
      };

      const response = await fetch(`/api/cases/${encodeURIComponent(selectedCaseId)}/stages`, {
        method: "PUT",
        headers: await buildAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        throw new Error(result?.error ?? `Failed to save stages (${response.status})`);
      }

      await loadStages(selectedCaseId);
      setSaveStatus("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaveStatus("error");
    } finally {
      setSaving(false);
    }
  };

  const extractStages = async (mode: "saved_case" | "custom") => {
    if (!selectedCaseId) return;
    if (mode === "custom" && !extractFile && !extractPasteText.trim()) {
      setError("Upload a document (.docx, .pdf, .txt) or paste a stage outline first.");
      return;
    }

    setExtractingStages(true);
    setError("");
    setExtractNotice(null);
    setInvalidStageIndex(null);

    try {
      let response: Response;
      if (mode === "custom") {
        const fd = new FormData();
        if (extractPasteText.trim()) fd.append("rawText", extractPasteText.trim());
        if (extractFile) fd.append("sourceFile", extractFile);
        response = await fetch(`/api/cases/${encodeURIComponent(selectedCaseId)}/stages/extract`, {
          method: "POST",
          headers: await buildAuthHeaders(),
          body: fd,
        });
      } else {
        response = await fetch(`/api/cases/${encodeURIComponent(selectedCaseId)}/stages/extract`, {
          method: "POST",
          headers: await buildAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ mode: "saved_case" }),
        });
      }

      const payload = (await response.json().catch(() => null)) as {
        stages?: Array<Record<string, unknown>>;
        summary?: string;
        sourceOrigin?: string;
        error?: string;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.error ?? `Stage extraction failed (${response.status})`);
      }

      const extracted = (payload?.stages ?? []).map(normalizeStage);
      if (extracted.length === 0) {
        throw new Error("No stages were detected in the document.");
      }

      clearSaveStatusOnEdit();
      setStages(extracted);
      setExtractNotice(
        `Extracted ${extracted.length} stage${extracted.length === 1 ? "" : "s"} from ${payload?.sourceOrigin ?? "the case document"}. ${payload?.summary ?? ""} Review them below and click Save Changes to apply.`,
      );
      if (mode === "custom") {
        setShowCustomExtract(false);
        setExtractFile(null);
        setExtractPasteText("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExtractingStages(false);
    }
  };

  const seedFromDefaults = async () => {
    if (!selectedCaseId) return;
    setSaving(true);
    setSaveStatus("saving");
    setError("");
    setInvalidStageIndex(null);
    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(selectedCaseId)}/stages/seed`, {
        method: "POST",
        headers: await buildAuthHeaders(),
      });
      const payload = (await response.json().catch(() => null)) as { error?: string; reason?: string } | null;
      if (!response.ok) {
        throw new Error(payload?.error ?? `Failed to seed stages (${response.status})`);
      }
      await loadStages(selectedCaseId);
      setSaveStatus("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaveStatus("error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="container mx-auto max-w-7xl p-4 md:p-6 space-y-6">
      <div className="rounded-2xl border border-slate-300 bg-slate-100 p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <h1 className="text-2xl font-bold tracking-tight">Case Stage Manager</h1>
        <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
          In the Stage Manager you can tweak each stage as needed, add new stages, change their order and personalize them
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
            <div className="text-xs uppercase tracking-wide text-slate-600 dark:text-slate-300">Total Stages</div>
            <div className="text-xl font-semibold text-slate-900 dark:text-slate-100">{stageMetrics.total}</div>
          </div>
          <div className="rounded-lg border border-emerald-300 bg-emerald-100 px-3 py-2 dark:border-emerald-700 dark:bg-emerald-950/35">
            <div className="text-xs uppercase tracking-wide text-emerald-800 dark:text-emerald-200">Active</div>
            <div className="text-xl font-semibold text-emerald-950 dark:text-emerald-100">{stageMetrics.active}</div>
          </div>
          <div className="rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
            <div className="text-xs uppercase tracking-wide text-slate-600 dark:text-slate-300">Inactive</div>
            <div className="text-xl font-semibold text-slate-900 dark:text-slate-100">{stageMetrics.inactive}</div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-4 md:p-5 space-y-4">
        <div className="grid gap-4 lg:grid-cols-[2fr,1fr]">
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="case-select">
              Select case
            </label>
            <select
              id="case-select"
              value={selectedCaseId}
              onChange={(e) => setSelectedCaseId(e.target.value)}
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {cases.map((caseItem) => (
                <option key={caseItem.id} value={caseItem.id}>
                  {caseItem.title || caseItem.id}
                </option>
              ))}
            </select>
            <div className="text-xs text-muted-foreground">
              Loaded from: <span className="font-medium">{source || "-"}</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-300 bg-slate-100 p-3 text-sm dark:border-slate-700 dark:bg-slate-900">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Current case</div>
            <div className="mt-1 font-medium leading-snug">{selectedCaseTitle || "No case selected"}</div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-300 bg-slate-100 p-3 dark:border-slate-700 dark:bg-slate-900">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Stage sequence overview</div>
            {stages.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setAllStagesFluid(true)}
                  disabled={saving || extractingStages}
                  title="Allow students to request both physical exam findings and lab/diagnostic results from the Nurse in any active stage"
                >
                  Make all stages fluid (Exam + Labs open)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  onClick={() => setAllStagesFluid(false)}
                  disabled={saving || extractingStages}
                  title="Reset stages to classic OSCE gating (exam in Physical stage, labs in Lab stage)"
                >
                  Reset to OSCE gating
                </Button>
              </div>
            )}
          </div>
          {stages.length === 0 ? (
            <div className="text-sm text-slate-600 dark:text-slate-300">No stages yet. Add one below.</div>
          ) : (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {stages.map((stage, index) => {
                const typeId = detectStageType(stage);
                const typeDef = STAGE_TYPE_BY_ID[typeId];
                return (
                  <React.Fragment key={`overview-${stage.id ?? index}`}>
                    <div
                      className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${typeDef.chipClassName} ${
                        stage.is_active ? "" : "opacity-50"
                      }`}
                    >
                      {index + 1}. {typeDef.label}
                    </div>
                    {index < stages.length - 1 && <span className="text-slate-500 dark:text-slate-400">-&gt;</span>}
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        {/* Extract stages automatically from the uploaded document stored in Supabase or a new file */}
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-primary" />
                Extract Stages from Case Document
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Reads the uploaded case document stored in Supabase (matching this case&apos;s selected personas) and populates the stage cards below for you to review before saving.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void extractStages("saved_case")}
                disabled={!selectedCaseId || extractingStages || saving}
              >
                {extractingStages ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Extracting...
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    Extract from Saved Case
                  </>
                )}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowCustomExtract((prev) => !prev)}
                disabled={extractingStages || saving}
              >
                <Upload className="mr-1.5 h-3.5 w-3.5" />
                {showCustomExtract ? "Hide Upload / Paste" : "Upload Doc / Paste"}
              </Button>
            </div>
          </div>

          {showCustomExtract && (
            <div className="rounded-lg border bg-background p-3 space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="stage-extract-file">
                  Upload a case document (.docx, .pdf, .txt)
                </label>
                <input
                  id="stage-extract-file"
                  type="file"
                  accept=".docx,.doc,.pdf,.txt,.md"
                  onChange={(e) => setExtractFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-muted file:px-2.5 file:py-1.5 file:text-xs file:font-medium"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="stage-extract-text">
                  Or paste the stage outline / document text
                </label>
                <textarea
                  id="stage-extract-text"
                  rows={4}
                  value={extractPasteText}
                  onChange={(e) => setExtractPasteText(e.target.value)}
                  placeholder="Paste stages or case text here..."
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void extractStages("custom")}
                  disabled={extractingStages || (!extractFile && !extractPasteText.trim())}
                >
                  {extractingStages ? "Extracting..." : "Extract from Uploaded Doc / Text"}
                </Button>
              </div>
            </div>
          )}

          {extractNotice && (
            <div className="rounded-md border border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-900 dark:text-emerald-200">
              {extractNotice}
            </div>
          )}
        </div>
      </div>

      {error && <div className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {loading && <div className="text-sm text-muted-foreground">Loading stages...</div>}

      {!loading && (
        <div className="space-y-4">
          {totalSuggestedMinutes !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-300/70 bg-sky-50/70 dark:border-sky-800 dark:bg-sky-950/30 px-3.5 py-2 text-xs text-sky-900 dark:text-sky-200">
              <div className="flex items-center gap-2 font-medium">
                <Clock className="h-4 w-4 shrink-0" />
                <span>Total suggested pacing across active stages: <strong>{totalSuggestedMinutes} min</strong></span>
              </div>
              <span className="text-[11px] opacity-80">
                Displays as &ldquo;Suggested time remaining for this stage&rdquo; and continues gently into overtime without auto-advancing.
              </span>
            </div>
          )}
          {stages.map((stage, index) => (
            <div
              key={`${stage.id ?? "new"}-${index}`}
              id={`stage-card-${index}`}
              className={cn(
                `rounded-2xl border p-4 md:p-5 space-y-4 shadow-sm transition-all duration-200 ${
                  STAGE_TYPE_BY_ID[detectStageType(stage)].cardClassName
                } ${stage.is_active ? "" : "opacity-70"}`,
                invalidStageIndex === index ? "ring-2 ring-red-500 border-red-500 shadow-md" : ""
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1">
                  <div className="text-sm text-muted-foreground">Stage {index + 1}</div>
                  <div className="text-lg font-semibold leading-tight">{stage.title || `Stage ${index + 1}`}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => insertStageAfter(index)}
                    title="Insert a new stage directly after this one"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Insert Below
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => moveStage(index, -1)} disabled={index === 0}>
                    <ArrowUp className="w-3.5 h-3.5 mr-1" /> Up
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => moveStage(index, 1)}
                    disabled={index === stages.length - 1}
                  >
                    <ArrowDown className="w-3.5 h-3.5 mr-1" /> Down
                  </Button>
                  <Button type="button" variant="destructive" size="sm" onClick={() => deleteStage(index)}>
                    <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                  </Button>
                </div>
              </div>

              {invalidStageIndex === index && error && (
                <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200 flex items-start gap-2 shadow-sm">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <div className="space-y-1">
                    <div className="font-semibold">Stage requires attention</div>
                    <div>{error}</div>
                  </div>
                </div>
              )}

              {detectStageType(stage) === "recheck_transition" && stage.is_active && (!hasPreviousEncounter(index, stages) || !hasNextEncounter(index, stages)) && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 space-y-2">
                  <div className="flex items-start gap-2 font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>
                      {!hasPreviousEncounter(index, stages) && !hasNextEncounter(index, stages)
                        ? "A recheck transition must be placed between two encounters (initial consultation and subsequent recheck encounter)."
                        : !hasPreviousEncounter(index, stages)
                        ? "A recheck transition must follow an initial consultation stage."
                        : "A recheck transition is an intermission notice and must be followed by an encounter stage (e.g. Recheck Examination or Follow-up Consultation)."}
                    </span>
                  </div>
                  {!hasNextEncounter(index, stages) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="bg-white hover:bg-amber-100 text-amber-900 border-amber-300 dark:bg-slate-900 dark:text-amber-100 dark:border-amber-700 shadow-xs"
                        onClick={() => addFollowUpStageAfter(index)}
                      >
                        <Plus className="w-3.5 h-3.5 mr-1" />
                        Add Following Encounter Stage (e.g. Recheck Exam)
                      </Button>
                      {index > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="bg-white hover:bg-amber-100 text-amber-900 border-amber-300 dark:bg-slate-900 dark:text-amber-100 dark:border-amber-700 shadow-xs"
                          onClick={() => moveStage(index, -1)}
                        >
                          <ArrowUp className="w-3.5 h-3.5 mr-1" />
                          Move Up Before Final Stage
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                <label className="text-sm">
                  <div className="mb-1 font-medium">Stage type</div>
                  <select
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    value={detectStageType(stage)}
                    onChange={(e) => applyStageType(index, e.target.value as StageTypeId)}
                  >
                    {STAGE_TYPES.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">{STAGE_TYPE_BY_ID[detectStageType(stage)].summary}</div>
                </label>

                <label className="text-sm">
                  <div className="mb-1 font-medium">Title</div>
                  <input
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    value={stage.title}
                    onChange={(e) => updateStage(index, { title: e.target.value })}
                  />
                </label>

                {(detectStageType(stage) === "recheck_transition" || index === stages.findIndex(s => s.is_active)) && (
                  <label className="text-sm">
                    <div className="mb-1 font-medium">Result Panel visit label (optional)</div>
                    <input
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      placeholder={detectStageType(stage) === "recheck_transition" ? "e.g. Day 2, 10 am" : "Initial consultation"}
                      maxLength={40}
                      value={typeof stage.settings?.result_visit_label === "string" ? stage.settings.result_visit_label : ""}
                      onChange={(e) => updateStage(index, {
                        settings: { ...stage.settings, result_visit_label: e.target.value },
                      })}
                    />
                    <div className="mt-1 text-xs text-muted-foreground">
                      Students see this tab after the first recheck begins. Leave blank for automatic labels.
                    </div>
                  </label>
                )}

                {detectStageType(stage) !== "recheck_transition" && <label className="text-sm">
                  <div className="mb-1 font-medium">Starting / lead persona</div>
                  <select
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    value={stage.persona_role_key}
                    onChange={(e) => updateStage(index, { persona_role_key: e.target.value })}
                  >
                    {personaOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                    {stage.persona_role_key &&
                      !personaOptions.some((o) => o.value === stage.persona_role_key) && (
                        <option value={stage.persona_role_key}>
                          {stage.role_label || stage.persona_role_key}
                        </option>
                      )}
                  </select>
                  <div className="mt-1 text-xs text-muted-foreground">
                    All case personas (e.g. Nurse / Tutor) remain clickable via their avatars during this stage.
                  </div>
                </label>}
              </div>

              {detectStageType(stage) !== "recheck_transition" && (() => {
                const perms = resolveStageDataPermissions(stage.settings, detectStageType(stage), {
                  isNonOwnerTutorCase: isSelectedCaseNonOwnerTutor,
                });
                const isFluid = perms.allowPhysical && perms.allowDiagnostics;
                const stageMins = resolveStageDurationMinutes(stage);
                return (
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_auto]">
                    <div className="rounded-lg border border-slate-300/80 bg-white/75 dark:border-slate-700 dark:bg-slate-900/60 px-3 py-2.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <span>Clinical data available in this stage (via Nurse / Lab tab)</span>
                          {isFluid && (
                            <span className="rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 px-2 py-0.5 text-[10px] font-semibold">
                              Fluid
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Controls which Result Panel findings the Nurse or Lab Tech can release when the student asks during this stage.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={perms.allowPhysical}
                            onChange={(e) =>
                              updateStageDataPermission(index, "allow_physical", e.target.checked)
                            }
                            className="h-4 w-4 rounded border-slate-400 accent-primary"
                          />
                          <span>Physical exam available</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={perms.allowDiagnostics}
                            onChange={(e) =>
                              updateStageDataPermission(index, "allow_diagnostics", e.target.checked)
                            }
                            className="h-4 w-4 rounded border-slate-400 accent-primary"
                          />
                          <span>Labs &amp; diagnostics available</span>
                        </label>
                      </div>
                    </div>

                    <label className="rounded-lg border border-slate-300/80 bg-white/75 dark:border-slate-700 dark:bg-slate-900/60 px-3 py-2.5 flex flex-col justify-center gap-1 text-xs min-w-[200px]">
                      <span className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                        <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                        Suggested time (min)
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={240}
                          step={1}
                          placeholder="No timer"
                          value={stageMins ?? ""}
                          onChange={(e) => updateStageDurationMinutes(index, e.target.value)}
                          className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <span className="text-[11px] text-muted-foreground">soft pacing</span>
                      </div>
                    </label>
                  </div>
                );
              })()}

              {detectStageType(stage) === "recheck_transition" ? (
                <><label className="text-sm block">
                  <div className="mb-1 font-medium">Message shown to students before the recheck</div>
                  <textarea
                    rows={5}
                    className="w-full rounded-md border border-orange-300 bg-white px-3 py-2 text-slate-900 dark:border-orange-700 dark:bg-slate-900 dark:text-slate-100"
                    placeholder="Four days after the initial consultation, the horse returns for a recheck. Meet the owner, ask how the horse has been, and carry out your recheck assessment."
                    value={stage.transition_message}
                    onChange={(e) => updateStage(index, { transition_message: e.target.value })}
                  />
                  <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">Students see this as a written notice. The next active stage decides whether they speak to the owner or nurse.</div>
                </label>
                <RecheckPlanEditor nurse={recheckNurse} settings={stage.settings} onChange={(settings) => updateStage(index, { settings })} />
                </>
              ) : <>
              <label className="text-sm block">
                <div className="mb-1 font-medium">What should the student accomplish in this stage?</div>
                <textarea
                  rows={2}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  value={stage.description}
                  onChange={(e) => updateStage(index, { description: e.target.value })}
                />
              </label>

              <label className="text-sm block max-w-sm">
                <div className="mb-1 font-medium">Displayed role name</div>
                <input
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  value={stage.role_label}
                  onChange={(e) => updateStage(index, { role_label: e.target.value })}
                />
              </label>

              <details className="rounded-lg border border-slate-200 bg-white/60 px-3 py-2 text-sm dark:border-slate-700/80 dark:bg-slate-900/40">
                <summary className="cursor-pointer select-none font-medium text-xs text-muted-foreground hover:text-foreground">
                  Advanced (classic chat presets)
                  {(stage.role_info_key || stage.feedback_prompt_key) ? " · preset selected" : ""}
                </summary>
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <label className="text-sm">
                    <div className="mb-1 font-medium">Interaction script</div>
                    <select
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      value={stage.role_info_key}
                      onChange={(e) => updateStage(index, { role_info_key: e.target.value })}
                    >
                      {ROLE_INFO_OPTIONS.map((option) => (
                        <option key={option.value || "none"} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Optional built-in preset for classic Owner/Nurse OSCE stages. Ignored on Tutor stages — nothing to write or generate.
                    </p>
                  </label>

                  <label className="text-sm">
                    <div className="mb-1 font-medium">Feedback rubric</div>
                    <select
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      value={stage.feedback_prompt_key}
                      onChange={(e) => updateStage(index, { feedback_prompt_key: e.target.value })}
                    >
                      {FEEDBACK_OPTIONS.map((option) => (
                        <option key={option.value || "none"} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Classic text-chat only. Live voice feedback automatically uses Learning Objectives and Feedback Rubric in Review &amp; Edit Cases.
                    </p>
                  </label>
                </div>
              </details>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="text-sm">
                  <div className="mb-1 font-medium">Minimum student messages before completion</div>
                  <input
                    type="number"
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    value={stage.min_user_turns}
                    onChange={(e) => updateStage(index, { min_user_turns: Number(e.target.value || 0) })}
                  />
                </label>

                <label className="text-sm">
                  <div className="mb-1 font-medium">Minimum assistant replies before completion</div>
                  <input
                    type="number"
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    value={stage.min_assistant_turns}
                    onChange={(e) => updateStage(index, { min_assistant_turns: Number(e.target.value || 0) })}
                  />
                </label>
              </div>

              <label className="text-sm block">
                <div className="mb-1 font-medium">Internal stage guidance (optional)</div>
                <textarea
                  rows={3}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  value={stage.stage_prompt}
                  onChange={(e) => updateStage(index, { stage_prompt: e.target.value })}
                />
              </label>

              <label className="text-sm block">
                <div className="mb-1 font-medium">Message shown when transitioning to the next stage (optional)</div>
                <textarea
                  rows={2}
                  placeholder={DEFAULT_NEXT_STAGE_TRANSITION_MESSAGE}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  value={stage.transition_message}
                  onChange={(e) => updateStage(index, { transition_message: e.target.value })}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Pre-filled by default so the tutor reminds students to click the Next Stage button when moving on; edit or clear freely.
                </p>
              </label>
              </>}

              <label className="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={stage.is_active}
                  onChange={(e) => updateStage(index, { is_active: e.target.checked })}
                />
                Active
              </label>
            </div>
          ))}

          <div className="sticky bottom-3 rounded-xl border border-slate-300 bg-background/95 p-3 shadow-xl backdrop-blur dark:border-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={addStage}>
                  <Plus className="w-4 h-4 mr-1" /> Add Stage
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={seedFromDefaults} disabled={saving || !selectedCaseId}>
                  Seed From Defaults
                </Button>
                <Button
                  type="button"
                  onClick={saveStages}
                  disabled={(!isDirty && saveStatus !== "saved") || saving || !selectedCaseId}
                  className={cn(
                    "min-w-36 transition-all duration-200 font-semibold shadow-sm",
                    saveStatus === "saved" && !isDirty
                      ? "!bg-emerald-600 hover:!bg-emerald-700 !text-white border-emerald-600 shadow-md ring-2 ring-emerald-400/40 cursor-default"
                      : saveStatus === "error"
                      ? "bg-red-600 hover:bg-red-700 text-white shadow-md ring-2 ring-red-400/40"
                      : isDirty
                      ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-md ring-2 ring-primary/20"
                      : "bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400 cursor-not-allowed"
                  )}
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : saveStatus === "saved" && !isDirty ? (
                    <>
                      <Check className="w-4 h-4 mr-2" />
                      Saved
                    </>
                  ) : (
                    "Save Changes"
                  )}
                </Button>
              </div>

              <div className="flex items-center gap-2">
                {selectedCaseId && (
                  isDirty ? (
                    <span className="text-sm text-muted-foreground">Save changes before testing</span>
                  ) : (
                    <Button type="button" variant="outline" asChild>
                      <Link href={caseAttemptHref(selectedCaseId, { test: true })} target="_blank" rel="noopener noreferrer">
                        Test case
                      </Link>
                    </Button>
                  )
                )}
                {saveStatus === "saved" && !isDirty && (
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                    <Check className="w-4 h-4" /> All changes saved
                  </span>
                )}
                {isDirty && (
                  <span className="flex items-center gap-1.5 text-sm font-medium text-amber-600 dark:text-amber-400">
                    <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" /> Unsaved changes
                  </span>
                )}
                {error && (
                  <div className="flex items-center gap-1.5 text-xs md:text-sm font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-md px-3 py-1.5 max-w-md lg:max-w-xl">
                    <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                    <span className="truncate">{error}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
