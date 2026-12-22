"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useCaseUndo } from "@/features/cases/hooks/useCaseUndo";
import { PhysicalExamPreview } from "@/features/cases/components/physical-exam-preview";
import { ResultPreparation } from "@/features/cases/components/result-preparation";
import { Badge } from "@/components/ui/badge";
import { CaseHeroImage, uploadCaseHeroImageFile } from "@/features/cases/components/CaseHeroImage";
import axios from "axios";
import { caseFieldMeta, orderedCaseFieldKeys, type CaseFieldKey } from "@/features/cases/fieldMeta";
import { isCaseFieldAutomatable } from "@/features/prompts/services/casePromptAutomation";
import { useAuth } from "@/features/auth/services/authService";
import { CaseMediaEditor } from "@/features/cases/components/case-media-editor";
import { AvatarSelector } from "@/features/cases/components/avatar-selector";
import type { PersonaConfig } from "@/features/personas/components/PersonaEditor";
import {
  extractCaseMentalState,
  extractOwnerPersonality,
} from "@/features/personas/utils/ownerBehaviorProfile";
import {
  BASE_CASE_PERSONA_ROLES,
  buildAdditionalPersonaRoleKey,
  CasePersonaSelector,
  createDefaultCustomPersonaConfig,
  type CustomCasePersonaConfig,
  type SelectableCasePersonaRole,
} from "@/features/personas/components/CasePersonaSelector";
import { extractPersonaClass, PERSONA_CLASS_BY_ID } from "@/features/personas/models/personaClass";
import { validatePersonaVoices } from "@/features/personas/utils/personaVoiceValidation";
import { normalizeCaseMedia, type CaseMediaItem } from "@/features/cases/models/caseMedia";
import { getActiveStagesForCase, getStagesForCase } from "@/features/stages/services/stageService";
import { resolveChatPersonaRoleKey } from "@/features/chat/utils/persona-guardrails";
import { Breadcrumb } from "@/features/navigation/components/breadcrumb";
import { WarningAlertModal } from "@/features/navigation/components/warning-alert-modal";
import { CaseLibrary } from "@/features/case-selection/components/case-library";
import { getCaseAuthorDetails } from "@/features/cases/utils/caseAuthorship";
import {
  extractLegacyOwnerNotesForTutor,
  getCaseFieldDisplayMeta,
  getCasePersonaInstructions,
  isCaseFieldVisibleForPersonas,
} from "@/features/cases/utils/casePersonaFields";
import { caseAttemptHref } from "@/features/case-selection/caseViewHref";
import {
  StructuredFindingsEditor,
  type StructuredFindingStageOption,
} from "@/features/cases/components/structured-findings-editor";
import { CaseKnowledgeBaseEditor } from "@/features/cases/components/case-knowledge-base-editor";
import {
  createEmptyCaseKnowledgeBase,
  readCaseKnowledgeBase,
  withCaseKnowledgeBase,
  type CaseKnowledgeBase,
} from "@/features/cases/models/caseKnowledgeBase";
import {
  parseDiagnosticFindingsText,
  readStructuredFindings,
  serializeStructuredFindingsToText,
  withStructuredFindings,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";

type CaseRecord = Record<string, unknown>;

type PersonaRow = {
  id: string;
  case_id?: string | null;
  role_key?: string | null;
  display_name?: string | null;
  status?: string | null;
  image_url?: string | null;
  prompt?: string | null;
  behavior_prompt?: string | null;
  metadata?: Record<string, unknown> | null;
  generated_by?: string | null;
  last_generated_at?: string | null;
  updated_at?: string | null;
};

const knownFieldKeys = new Set<CaseFieldKey>(orderedCaseFieldKeys);

function isCasePublished(record: CaseRecord | null): boolean {
  const value = record?.["is_published"];
  return value === true || value === "true";
}

type AxiosErrorLike = {
  isAxiosError?: boolean;
  message: string;
  response?: {
    data?: unknown;
  };
};

export default function CaseViewerClient() {
  const { session, loading: authLoading, isAdmin, profileLoading } = useAuth();
  const searchParams = useSearchParams();
  const caseIdParam = searchParams.get("id")?.trim() ?? "";
  const accessToken = session?.access_token ?? null;
  const authHeaders = useMemo(() => {
    return accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined;
  }, [accessToken]);

  const [caseRecord, setCaseRecord] = useState<CaseRecord | null>(null);
  const [editable, setEditable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishModal, setPublishModal] = useState<"publish" | "unpublish" | null>(null);
  const [formState, setFormState] = useState<CaseRecord | null>(null);
  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [uploadingCoverFile, setUploadingCoverFile] = useState(false);
  const inlineCoverFileInputRef = useRef<HTMLInputElement | null>(null);
  const [expandedField, setExpandedField] = useState<CaseFieldKey | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [personas, setPersonas] = useState<PersonaRow[]>([]);
  const [personasLoading, setPersonasLoading] = useState(false);
  const [personasError, setPersonasError] = useState<string | null>(null);
  // Selectable persona roles & configs for this case
  const [selectedPersonaRoles, setSelectedPersonaRoles] = useState<SelectableCasePersonaRole[]>([
    "owner",
    "veterinary-nurse",
  ]);
  const [ownerPersonaConfig, setOwnerPersonaConfig] = useState<Partial<PersonaConfig>>({});
  const [nursePersonaConfig, setNursePersonaConfig] = useState<Partial<PersonaConfig>>({});
  const [nurseSpecialization, setNurseSpecialization] = useState<Record<string, unknown> | null>(null);
  const [vetPersonaConfig, setVetPersonaConfig] = useState<CustomCasePersonaConfig>(() =>
    createDefaultCustomPersonaConfig("veterinarian"),
  );
  const [techPersonaConfig, setTechPersonaConfig] = useState<CustomCasePersonaConfig>(() =>
    createDefaultCustomPersonaConfig("lab-technician"),
  );
  const [additionalPersonas, setAdditionalPersonas] = useState<CustomCasePersonaConfig[]>([]);
  const [personaConfigsDirty, setPersonaConfigsDirty] = useState(false);

  const personaVoiceValidation = useMemo(() => {
    const entries: Array<{ role: string; displayName?: string; voiceId?: string }> = [];
    if (selectedPersonaRoles.includes("owner")) {
      entries.push({
        role: "Pet Owner",
        displayName: ownerPersonaConfig.displayName,
        voiceId: ownerPersonaConfig.voiceId,
      });
    }
    if (selectedPersonaRoles.includes("veterinary-nurse")) {
      entries.push({
        role: "Veterinary Nurse",
        displayName: nursePersonaConfig.displayName,
        voiceId: nursePersonaConfig.voiceId,
      });
    }
    if (selectedPersonaRoles.includes("veterinarian")) {
      entries.push({
        role: "Veterinarian / Tutor",
        displayName: vetPersonaConfig.displayName || "Veterinarian",
        voiceId: vetPersonaConfig.voiceId,
      });
    }
    if (selectedPersonaRoles.includes("lab-technician")) {
      entries.push({
        role: "Lab Technician",
        displayName: techPersonaConfig.displayName || "Lab Technician",
        voiceId: techPersonaConfig.voiceId,
      });
    }
    for (const ap of additionalPersonas) {
      if (ap.typeSelected === false && !ap.displayName.trim()) continue;
      entries.push({
        role: PERSONA_CLASS_BY_ID[ap.personaClass]?.label ?? ap.personaClass,
        displayName: ap.displayName || PERSONA_CLASS_BY_ID[ap.personaClass]?.label || ap.roleKey,
        voiceId: ap.voiceId,
      });
    }
    return validatePersonaVoices(entries);
  }, [
    selectedPersonaRoles,
    ownerPersonaConfig.displayName,
    ownerPersonaConfig.voiceId,
    nursePersonaConfig.displayName,
    nursePersonaConfig.voiceId,
    vetPersonaConfig.displayName,
    vetPersonaConfig.voiceId,
    techPersonaConfig.displayName,
    techPersonaConfig.voiceId,
    additionalPersonas,
  ]);
  const [automationState, setAutomationState] = useState<
    Record<
      string,
      {
        loading: boolean;
        message: string | null;
        error: string | null;
      }
    >
  >({});
  const [mediaDraft, setMediaDraft] = useState<CaseMediaItem[]>([]);
  const [uploadingResult, setUploadingResult] = useState(false);
  const [structuredFindingsDraft, setStructuredFindingsDraft] = useState<StructuredFindingBlock[]>([]);
  const [structuredFindingsDirty, setStructuredFindingsDirty] = useState(false);
  const [caseStages, setCaseStages] = useState<StructuredFindingStageOption[]>([]);
  const [knowledgeBaseDraft, setKnowledgeBaseDraft] = useState<CaseKnowledgeBase>(() =>
    createEmptyCaseKnowledgeBase(),
  );
  const [knowledgeBaseDirty, setKnowledgeBaseDirty] = useState(false);

  const { remember, undo, canUndo, clearHistory } = useCaseUndo({
    form: () => setFormState((current) =>
      current && formState ? { ...formState, is_published: current.is_published } : current,
    ),
    media: () => setMediaDraft(mediaDraft),
    findings: () => {
      setStructuredFindingsDraft(structuredFindingsDraft);
      setStructuredFindingsDirty(structuredFindingsDirty);
    },
    knowledge: () => {
      setKnowledgeBaseDraft(knowledgeBaseDraft);
      setKnowledgeBaseDirty(knowledgeBaseDirty);
    },
    roles: () => setSelectedPersonaRoles(selectedPersonaRoles),
    owner: () => setOwnerPersonaConfig(ownerPersonaConfig),
    nurse: () => setNursePersonaConfig(nursePersonaConfig),
    vet: () => setVetPersonaConfig(vetPersonaConfig),
    tech: () => setTechPersonaConfig(techPersonaConfig),
    additional: () => setAdditionalPersonas(additionalPersonas),
    personaDirty: () => setPersonaConfigsDirty(personaConfigsDirty),
  });

  const parseMedia = useCallback((raw: unknown): CaseMediaItem[] => {
    if (typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw);
        return normalizeCaseMedia(parsed);
      } catch {
        return [];
      }
    }
    return normalizeCaseMedia(raw);
  }, []);

  const loadCaseIntoForm = useCallback(
    (record: CaseRecord | null) => {
      clearHistory();
      if (!record) {
        setFormState(null);
        setMediaDraft([]);
        setStructuredFindingsDraft([]);
        setStructuredFindingsDirty(false);
        setCaseStages([]);
        setKnowledgeBaseDraft(createEmptyCaseKnowledgeBase());
        setKnowledgeBaseDirty(false);
        return;
      }
      const media = parseMedia((record as Record<string, unknown>)["media"]);
      const author = getCaseAuthorDetails(record["settings"], record["details"]);
      const personaInstructions = getCasePersonaInstructions(record["settings"]);
      const storedBlocks = readStructuredFindings(record["settings"]);
      const rawDiagText =
        typeof record["diagnostic_findings"] === "string" ? record["diagnostic_findings"] : "";
      const initialBlocks =
        storedBlocks.length > 0 ? storedBlocks : parseDiagnosticFindingsText(rawDiagText);
      setStructuredFindingsDraft(initialBlocks);
      setStructuredFindingsDirty(false);
      setKnowledgeBaseDraft(readCaseKnowledgeBase(record["settings"]));
      setKnowledgeBaseDirty(false);
      setFormState({
        ...record,
        media,
        author_name: author.authorName,
        author_institution: author.institutionName,
        veterinarian_instructions:
          typeof record["veterinarian_instructions"] === "string" && record["veterinarian_instructions"].trim().length > 0
            ? record["veterinarian_instructions"]
            : (personaInstructions.veterinarian ?? ""),
        nurse_instructions:
          typeof record["nurse_instructions"] === "string" && record["nurse_instructions"].trim().length > 0
            ? record["nurse_instructions"]
            : (personaInstructions["veterinary-nurse"] ?? ""),
        lab_technician_instructions:
          typeof record["lab_technician_instructions"] === "string" && record["lab_technician_instructions"].trim().length > 0
            ? record["lab_technician_instructions"]
            : (personaInstructions["lab-technician"] ?? ""),
      });
      setMediaDraft(media);
    },
    [parseMedia, clearHistory],
  );

  const handleMediaChange = useCallback((items: CaseMediaItem[]) => {
    remember("form", "media");
    setMediaDraft(items);
    setFormState((prev) => (prev ? { ...prev, media: items } : prev));
  }, [remember]);

  // Extract persona config from a PersonaRow
  const extractPersonaConfig = useCallback((row: PersonaRow | undefined): Partial<PersonaConfig> => {
    if (!row) return {};
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const identity = meta.identity as Record<string, unknown> | undefined;
    return {
      imageUrl: row.image_url ?? undefined,
      displayName: row.display_name ?? undefined,
      sex: (identity?.sex ?? meta.sex) as PersonaConfig["sex"] | undefined,
      voiceId: (identity?.voiceId ?? meta.voiceId) as string | undefined,
      behaviorPrompt: row.behavior_prompt ?? undefined,
      sourcePersonaId: typeof meta.sourcePersonaId === "string" ? meta.sourcePersonaId : undefined,
      ownerPersonality: extractOwnerPersonality(meta),
      caseMentalState: extractCaseMentalState(meta),
    };
  }, []);

  const loadPersonas = useCallback(
    async (caseId: string, caseSettingsRaw?: unknown) => {
      if (!authHeaders) {
        setPersonas([]);
        setPersonasError("You must be signed in to load personas.");
        return;
      }

      try {
        setPersonasLoading(true);
        setPersonasError(null);
        const resp = await axios.get("/api/personas", {
          headers: authHeaders,
          params: { caseId },
        });
        const data = resp.data as { personas?: PersonaRow[] };
        const list = Array.isArray(data?.personas) ? (data.personas ?? []) : [];

        // Only consider case-owned rows (ignore merged global library rows when extracting active case personas)
        const caseOwnedList = list.filter((row) => !row.case_id || row.case_id === caseId);
        const ownerRow = caseOwnedList.find((row) => row.role_key === "owner");
        const nurseRow = caseOwnedList.find((row) => row.role_key === "veterinary-nurse");
        const vetRow = caseOwnedList.find(
          (row) =>
            row.role_key === "veterinarian" ||
            (typeof row.role_key === "string" &&
              row.role_key.startsWith("veterinarian-") &&
              row.generated_by === "manual" &&
              !(row.metadata as Record<string, unknown> | null)?.isCustomPersona),
        );
        const techRow = caseOwnedList.find((row) => row.role_key === "lab-technician");

        // Determine active selected persona roles from case.settings.selected_persona_roles or existing case rows
        const settingsObj =
          caseSettingsRaw && typeof caseSettingsRaw === "object" && !Array.isArray(caseSettingsRaw)
            ? (caseSettingsRaw as Record<string, unknown>)
            : null;
        const validSelectable = new Set<SelectableCasePersonaRole>([
          "owner",
          "veterinary-nurse",
          "veterinarian",
          "lab-technician",
        ]);
        const fromSettings = Array.isArray(settingsObj?.selected_persona_roles)
          ? (settingsObj.selected_persona_roles as string[]).filter((r): r is SelectableCasePersonaRole =>
              validSelectable.has(r as SelectableCasePersonaRole),
            )
          : null;

        if (fromSettings && fromSettings.length > 0) {
          setSelectedPersonaRoles(fromSettings);
        } else {
          const inferred: SelectableCasePersonaRole[] = [];
          if (ownerRow) inferred.push("owner");
          if (nurseRow) inferred.push("veterinary-nurse");
          if (vetRow) inferred.push("veterinarian");
          if (techRow) inferred.push("lab-technician");
          setSelectedPersonaRoles(inferred.length > 0 ? inferred : ["owner", "veterinary-nurse"]);
        }

        // Extract nurse specialization data for read-only display
        const nurseMetadata = nurseRow?.metadata && typeof nurseRow.metadata === "object" ? (nurseRow.metadata as Record<string, unknown>) : null;
        const nurseSpec = nurseMetadata?.nurseSpecialization ?? null;
        setNurseSpecialization(nurseSpec as Record<string, unknown> | null);

        const extractedNurseConfig = extractPersonaConfig(nurseRow);
        if (!extractedNurseConfig.imageUrl && (nurseSpec as any)?.imageUrl) {
          extractedNurseConfig.imageUrl = (nurseSpec as any).imageUrl;
        }
        if (!extractedNurseConfig.sex && (nurseSpec as any)?.sex) {
          extractedNurseConfig.sex = (nurseSpec as any).sex;
        }
        if (!extractedNurseConfig.voiceId && (nurseSpec as any)?.voiceId) {
          extractedNurseConfig.voiceId = (nurseSpec as any).voiceId;
        }

        setOwnerPersonaConfig(extractPersonaConfig(ownerRow));
        setNursePersonaConfig(extractedNurseConfig);

        const toCustomConfig = (
          row: PersonaRow | undefined,
          role: "veterinarian" | "lab-technician",
        ): CustomCasePersonaConfig => {
          const fallback = createDefaultCustomPersonaConfig(role);
          if (!row) return fallback;
          const meta = (row.metadata ?? {}) as Record<string, unknown>;
          const identity = (meta.identity ?? {}) as Record<string, unknown>;
          const rawSex = String(identity.sex ?? meta.sex ?? fallback.sex).toLowerCase();
          const sex: "male" | "female" | "neutral" =
            rawSex === "male" || rawSex === "female" ? rawSex : "neutral";
          return {
            roleKey: role,
            personaClass: extractPersonaClass(row.role_key, meta),
            displayName: row.display_name ?? fallback.displayName,
            sex,
            voiceId: String(identity.voiceId ?? meta.voiceId ?? fallback.voiceId),
            imageUrl: row.image_url ?? "",
            behaviorPrompt: row.behavior_prompt ?? "",
            sourcePersonaId: typeof meta.sourcePersonaId === "string" ? meta.sourcePersonaId : undefined,
          };
        };

        setVetPersonaConfig(toCustomConfig(vetRow, "veterinarian"));
        setTechPersonaConfig(toCustomConfig(techRow, "lab-technician"));

        // Extract any unlimited additional personas persisted for this case (e.g. Yard Manager / Producer,
        // additional specialist vet, professor, assistant) — strictly case-owned rows outside the 4 standard slots.
        const extraRows = caseOwnedList.filter((row) => {
          const rk = typeof row.role_key === "string" ? row.role_key.trim() : "";
          if (!rk) return false;
          if (BASE_CASE_PERSONA_ROLES.has(rk)) return false;
          if (vetRow && row.id === vetRow.id) return false;
          // Respect selected_persona_roles when explicitly configured so stale global rows are never imported
          if (Array.isArray(settingsObj?.selected_persona_roles)) {
            const configured = settingsObj.selected_persona_roles as string[];
            if (configured.length > 0 && !configured.includes(rk)) return false;
          }
          return true;
        });
        const loadedAdditional: CustomCasePersonaConfig[] = extraRows.map((row) => {
          const meta = (row.metadata ?? {}) as Record<string, unknown>;
          const identity = (meta.identity ?? {}) as Record<string, unknown>;
          const personaClass = extractPersonaClass(row.role_key, meta);
          const rawSex = String(identity.sex ?? meta.sex ?? "neutral").toLowerCase();
          const sex: "male" | "female" | "neutral" =
            rawSex === "male" || rawSex === "female" ? rawSex : "neutral";
          return {
            roleKey: String(row.role_key),
            personaClass,
            displayName: row.display_name ?? "",
            sex,
            voiceId: String(identity.voiceId ?? meta.voiceId ?? (sex === "female" ? "alice" : "george")),
            imageUrl: row.image_url ?? "",
            behaviorPrompt: row.behavior_prompt ?? "",
            sourcePersonaId: typeof meta.sourcePersonaId === "string" ? meta.sourcePersonaId : undefined,
            typeSelected: true,
          };
        });
        setAdditionalPersonas(loadedAdditional);
        setPersonaConfigsDirty(false);

        // Get all case personas for display
        let combined = [...list];
        try {
          const sharedResp = await axios.get("/api/global-personas", {
            headers: authHeaders,
          });
          const shared = sharedResp.data as { personas?: PersonaRow[] };
          if (Array.isArray(shared?.personas)) {
            combined = combined.concat(shared.personas);
          }
        } catch (sharedErr) {
          console.warn("Failed to load shared personas in case viewer", sharedErr);
        }

        // Filter personas based on stage roles configured for this case.
        let stages = [] as Array<{ role?: string; title?: string }>;
        try {
          stages = await getActiveStagesForCase(caseId);
        } catch {
          stages = getStagesForCase(caseId);
        }
        setCaseStages(
          stages.map((st, idx) => ({
            index: idx,
            title:
              typeof st.title === "string" && st.title.trim()
                ? st.title.trim()
                : `Stage ${idx + 1}`,
          })),
        );
        const allowedRoles = new Set<string>();

        // Always include owner
        allowedRoles.add("owner");

        // Add roles from stages
        stages.forEach((stage) => {
          if (stage.role) {
            const normalized = resolveChatPersonaRoleKey(stage.role, stage.role);
            if (normalized) allowedRoles.add(normalized);
          }
        });

        const filtered = combined.filter((p) => {
          // If it's a case-specific persona (like owner), keep it if it matches the case
          if (p.case_id === caseId) return true;

          // If it's a global persona, check if its role is used in this case
          if (p.role_key && allowedRoles.has(p.role_key)) return true;

          return false;
        });

        setPersonas(filtered);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setPersonasError(`Failed to load personas: ${message}`);
        setPersonas([]);
      } finally {
        setPersonasLoading(false);
      }
    },
    [authHeaders, extractPersonaConfig],
  );

  useEffect(() => {
    let cancelled = false;

    async function fetchCase() {
      if (!isAdmin) {
        if (cancelled) return;
        setCaseRecord(null);
        loadCaseIntoForm(null);
        setPersonas([]);
        setLoading(false);
        return;
      }

      if (!authHeaders) {
        if (cancelled) return;
        setCaseRecord(null);
        loadCaseIntoForm(null);
        setError("You must be signed in to view cases.");
        setLoading(false);
        return;
      }

      if (!caseIdParam) {
        if (cancelled) return;
        setCaseRecord(null);
        loadCaseIntoForm(null);
        setPersonas([]);
        setError("");
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");
      try {
        const response = await axios.get("/api/cases", {
          headers: authHeaders,
          params: { id: caseIdParam },
        });
        if (cancelled) return;
        const data = response.data as unknown;
        const parsed = Array.isArray(data) ? (data as CaseRecord[]) : data ? [data as CaseRecord] : [];
        const record = parsed[0] ?? null;
        if (!record) {
          setCaseRecord(null);
          loadCaseIntoForm(null);
          setPersonas([]);
          setError("Case not found.");
          return;
        }
        setCaseRecord(record);
        loadCaseIntoForm(record);
        const recordId = String(record["id"] ?? "").trim();
        if (recordId) {
          void loadPersonas(recordId, record["settings"]);
        } else {
          setPersonas([]);
        }
      } catch (err) {
        if (cancelled) return;
        const axiosErr = err as AxiosErrorLike;
        const status = (axiosErr.response as { status?: number } | undefined)?.status;
        const message = err instanceof Error ? err.message : String(err);
        setCaseRecord(null);
        loadCaseIntoForm(null);
        setPersonas([]);
        setError(status === 404 ? "Case not found." : `Error loading case: ${message}`);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    if (authLoading || profileLoading) return;
    void fetchCase();
    return () => {
      cancelled = true;
    };
  }, [authHeaders, authLoading, caseIdParam, isAdmin, loadCaseIntoForm, loadPersonas, profileLoading]);

  useEffect(() => {
    setAutomationState({});
    setEditable(false);
    setExpandedField(null);
    setPublishModal(null);
    setShowDeleteModal(false);
    setDeleteStep(1);
    setIsDeleting(false);
    setIsRestoring(false);
    setCoverModalOpen(false);
  }, [caseIdParam]);

  const updateField = (field: string, value: string) => {
    remember("form");
    setFormState((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  /** Edits per-test chunks in local draft state (keeping newly added empty cards alive) and syncs saved fields. */
  const updateStructuredFindings = (blocks: StructuredFindingBlock[]) => {
    remember("form", "findings");
    setStructuredFindingsDraft(blocks);
    setStructuredFindingsDirty(true);
    setFormState((prev) => {
      if (!prev) return prev;
      const settings = withStructuredFindings(prev["settings"], blocks);
      const text = serializeStructuredFindingsToText(blocks);
      return {
        ...prev,
        settings,
        diagnostic_findings: text,
      };
    });
  };

  const applyPublished = (isPublished: boolean) => {
    setCaseRecord((prev) => (prev ? { ...prev, is_published: isPublished } : prev));
    setFormState((prev) => (prev ? { ...prev, is_published: isPublished } : prev));
  };

  const handleConfirmPublish = async () => {
    if (!formState || publishing || !publishModal) return;
    const nextPublished = publishModal === "publish";
    const id = formatValue(formState["id"]).trim();
    if (!id) return;
    if (!authHeaders) {
      alert("You must be signed in to publish cases.");
      return;
    }
    setPublishing(true);
    try {
      const resp = await axios.put(
        "/api/cases",
        { id, is_published: nextPublished },
        { headers: authHeaders },
      );
      const respObj = resp.data as Record<string, unknown>;
      const updated = respObj?.["data"] as CaseRecord | undefined;
      applyPublished(updated ? isCasePublished(updated) : nextPublished);
      setPublishModal(null);
    } catch (err) {
      console.error("Error updating publish status:", err);
      alert("Error updating publish status. See console for details.");
    } finally {
      setPublishing(false);
    }
  };

  // Save owner persona config to case_personas table (only when owner is selected)
  const savePersonaConfigs = useCallback(
    async (caseId: string) => {
      if (!authHeaders) return;
      if (!personaVoiceValidation.valid) {
        console.warn("Skipping persona persistence due to voice conflict:", personaVoiceValidation.error);
        return;
      }

      if (!selectedPersonaRoles.includes("owner")) {
        return;
      }

      const config = ownerPersonaConfig;
      if (
        !config.imageUrl &&
        !config.displayName &&
        !config.sex &&
        !config.voiceId &&
        !config.behaviorPrompt &&
        !config.ownerPersonality &&
        !config.caseMentalState
      ) {
        return;
      }

      try {
        await axios.put(
          "/api/personas",
          {
            caseId,
            roleKey: "owner",
            displayName: config.displayName,
            imageUrl: config.imageUrl,
            sex: config.sex,
            voiceId: config.voiceId,
            sourcePersonaId: config.sourcePersonaId,
            behaviorPrompt: config.behaviorPrompt ?? null,
            ownerPersonality: config.ownerPersonality ?? null,
            caseMentalState: config.caseMentalState ?? null,
          },
          { headers: authHeaders },
        );
      } catch (err) {
        console.error("Failed to save owner persona config", err);
      }
    },
    [authHeaders, ownerPersonaConfig, selectedPersonaRoles, personaVoiceValidation],
  );

  const watchedSpecies = String(formState?.["species"] ?? "").trim();

  // Keep the displayed Nurse specialization strictly synchronized with the case's Species
  useEffect(() => {
    if (!authHeaders || !selectedPersonaRoles.includes("veterinary-nurse")) return;
    if (!watchedSpecies) {
      setNurseSpecialization(null);
      setNursePersonaConfig({});
      return;
    }

    let cancelled = false;
    setNurseSpecialization(null);
    void axios
      .get("/api/personas/nurse", { headers: authHeaders, params: { species: watchedSpecies } })
      .then((res) => {
        if (cancelled) return;
        const nurse = res.data?.nurse ?? null;
        if (!nurse) {
          setNurseSpecialization(null);
          setNursePersonaConfig({});
          return;
        }
        setNurseSpecialization(nurse);
        setNursePersonaConfig({
          displayName: nurse.displayName || "Veterinary Nurse",
          imageUrl: nurse.imageUrl || "",
          sex: nurse.sex || "female",
          voiceId: nurse.voiceId || "nova",
          behaviorPrompt: nurse.behaviorPrompt || undefined,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setNurseSpecialization(null);
          setNursePersonaConfig({});
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authHeaders, selectedPersonaRoles, watchedSpecies]);

  const handleTogglePersonaRole = useCallback(
    (role: SelectableCasePersonaRole) => {
      remember("roles", "personaDirty");
      setPersonaConfigsDirty(true);
      setSelectedPersonaRoles((prev) => {
        const adding = !prev.includes(role);
        return adding ? [...prev, role] : prev.filter((r) => r !== role);
      });
    },
    [remember],
  );

  // Handle persona config changes
  const handleOwnerPersonaChange = useCallback((config: PersonaConfig) => {
    remember("form", "owner", "personaDirty");
    setOwnerPersonaConfig(config);
    setPersonaConfigsDirty(true);
    // Also update form state for avatar URL
    setFormState((prev) =>
      prev
        ? {
            ...prev,
            owner_avatar_url: config.imageUrl,
            owner_persona_id: config.sourcePersonaId,
          }
        : prev,
    );
  }, [remember]);

  const handleNursePersonaChange = useCallback((config: PersonaConfig) => {
    remember("form", "nurse", "personaDirty");
    setNursePersonaConfig(config);
    setPersonaConfigsDirty(true);
    // Also update form state for avatar URL
    setFormState((prev) =>
      prev
        ? {
            ...prev,
            nurse_avatar_url: config.imageUrl,
            nurse_persona_id: config.sourcePersonaId,
          }
        : prev,
    );
  }, [remember]);

  const isAxiosError = (error: unknown): error is AxiosErrorLike => {
    return typeof error === "object" && error !== null && Boolean((error as { isAxiosError?: boolean }).isAxiosError);
  };

  const updateAutomationStatus = (
    field: CaseFieldKey,
    updater: (
      prev:
        | {
            loading: boolean;
            message: string | null;
            error: string | null;
          }
        | undefined,
    ) => {
      loading: boolean;
      message: string | null;
      error: string | null;
    },
  ) => {
    setAutomationState((prev) => {
      const next = { ...prev };
      next[field] = updater(prev[field]);
      return next;
    });
  };

  const clearAutomationMessageLater = (field: CaseFieldKey) => {
    setTimeout(() => {
      setAutomationState((prev) => {
        const current = prev[field];
        if (!current || current.loading) {
          return prev;
        }
        if (!current.message) {
          return prev;
        }
        return {
          ...prev,
          [field]: {
            ...current,
            message: null,
          },
        };
      });
    }, 2000);
  };

  const handleAutoGenerateImage = async () => {
    if (!formState) {
      return;
    }

    if (!authHeaders) {
      updateAutomationStatus("image_url", () => ({
        loading: false,
        message: null,
        error: "Sign in required to auto-generate images.",
      }));
      clearAutomationMessageLater("image_url");
      return;
    }

    const field: CaseFieldKey = "image_url";
    const caseId = formatValue(formState["id"]).trim();
    if (!caseId) {
      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: "Case id missing. Save the case before auto-generating.",
      }));
      clearAutomationMessageLater(field);
      return;
    }

    updateAutomationStatus(field, () => ({
      loading: true,
      message: null,
      error: null,
    }));

    try {
      const response = await axios.post(
        "/api/cases/image",
        {
          id: caseId,
          force: true,
        },
        {
          headers: authHeaders,
        },
      );
      const data = response.data as { data?: { image_url?: string } };
      const generatedUrl = data?.data?.image_url ?? "";

      if (generatedUrl) {
        clearHistory(); // The image endpoint already saved the new cover.
        setFormState((prev) => (prev ? { ...prev, image_url: generatedUrl } : prev));
        setCaseRecord((prev) => (prev ? { ...prev, image_url: generatedUrl } : prev));
        updateAutomationStatus(field, () => ({
          loading: false,
          message: "Image updated",
          error: null,
        }));
      } else {
        updateAutomationStatus(field, () => ({
          loading: false,
          message: null,
          error: "Image generation returned no URL.",
        }));
      }
    } catch (err: unknown) {
      let message: string;
      if (isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        message = data?.error ?? err.message;
      } else if (err instanceof Error) {
        message = err.message;
      } else {
        message = String(err ?? "Unknown error");
      }

      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: message,
      }));
    }

    clearAutomationMessageLater(field);
  };

  const handleImportStructuredFindingsFromCase = async () => {
    if (!formState) return;
    const field: CaseFieldKey = "diagnostic_findings";

    if (!authHeaders) {
      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: "Sign in required to import results from the case record.",
      }));
      clearAutomationMessageLater(field);
      return;
    }

    const caseId = formatValue(formState["id"]).trim();
    if (!caseId) {
      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: "Case id missing. Save the case before importing test cards.",
      }));
      clearAutomationMessageLater(field);
      return;
    }

    updateAutomationStatus(field, () => ({
      loading: true,
      message: null,
      error: null,
    }));

    try {
      const currentDetails = formatValue(formState["details"]).trim();
      const response = await axios.post(
        "/api/cases/auto-field",
        {
          caseId,
          field,
          ...(currentDetails ? { sourceText: currentDetails } : {}),
          selectedRoles: selectedPersonaRoles,
        },
        { headers: authHeaders },
      );
      const data = response.data as { content?: string; sourceOrigin?: string };
      const content = typeof data.content === "string" ? data.content : "";
      const parsedBlocks = parseDiagnosticFindingsText(content);

      if (parsedBlocks.length === 0) {
        updateAutomationStatus(field, () => ({
          loading: false,
          message: null,
          error: "No diagnostic test results were detected in the case record.",
        }));
        clearAutomationMessageLater(field);
        return;
      }

      updateStructuredFindings(parsedBlocks);
      updateAutomationStatus(field, () => ({
        loading: false,
        message: `Imported ${parsedBlocks.length} test card${parsedBlocks.length === 1 ? "" : "s"}${
          data.sourceOrigin ? ` from ${data.sourceOrigin}` : ""
        } — review cards and click Save to keep`,
        error: null,
      }));
      clearAutomationMessageLater(field);
    } catch (err: unknown) {
      let message: string;
      if (isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        message = data?.error ?? err.message;
      } else if (err instanceof Error) {
        message = err.message;
      } else {
        message = String(err ?? "Unknown error");
      }
      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: message,
      }));
    }
  };

  const handleAutoGenerateField = async (field: CaseFieldKey) => {
    if (!formState) {
      return;
    }

    if (!authHeaders) {
      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: "Sign in required to auto-generate fields.",
      }));
      clearAutomationMessageLater(field);
      return;
    }

    const caseId = formatValue(formState["id"]).trim();
    if (!caseId) {
      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: "Case id missing. Save the case before auto-generating.",
      }));
      clearAutomationMessageLater(field);
      return;
    }

    if (!isCaseFieldAutomatable(field)) {
      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: "Automation not available for this field.",
      }));
      clearAutomationMessageLater(field);
      return;
    }

    updateAutomationStatus(field, () => ({
      loading: true,
      message: null,
      error: null,
    }));

    try {
      const currentDetails = formatValue(formState["details"]).trim();
      const response = await axios.post(
        "/api/cases/auto-field",
        {
          caseId,
          field,
          ...(currentDetails ? { sourceText: currentDetails } : {}),
          selectedRoles: selectedPersonaRoles,
        },
        {
          headers: authHeaders,
        },
      );
      const data = response.data as { content?: string; sourceOrigin?: string };
      const content = typeof data.content === "string" ? data.content : "";

      updateField(field, content);
      updateAutomationStatus(field, () => ({
        loading: false,
        message: data.sourceOrigin
          ? `Extracted from ${data.sourceOrigin} — click Save to keep`
          : "Auto-generated — click Save to keep",
        error: null,
      }));
      clearAutomationMessageLater(field);
    } catch (err: unknown) {
      let message: string;
      if (isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        message = data?.error ?? err.message;
      } else if (err instanceof Error) {
        message = err.message;
      } else {
        message = String(err ?? "Unknown error");
      }

      updateAutomationStatus(field, () => ({
        loading: false,
        message: null,
        error: message,
      }));
    }
  };

  const formatValue = (value: unknown, pretty = false) => {
    if (value === undefined || value === null) return "";
    if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
      return value.join(", ");
    }
    if (typeof value === "object") {
      try {
        return JSON.stringify(value, null, pretty ? 2 : 0);
      } catch {
        return String(value);
      }
    }
    return String(value);
  };

  const isArchivedCase = (record: CaseRecord | null): boolean => {
    if (!record) return false;
    let settings: unknown = record["settings"];
    if (typeof settings === "string") {
      try {
        settings = JSON.parse(settings);
      } catch {
        return false;
      }
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      return false;
    }
    const archived = (settings as Record<string, unknown>)["archived"];
    return archived === true || archived === "true";
  };

  const extraEntries = useMemo(() => {
    if (!formState) return [] as [string, unknown][];
    return Object.entries(formState).filter(([key]) => key !== "media" && !knownFieldKeys.has(key as CaseFieldKey));
  }, [formState]);

  const caseTitle =
    formState && !loading && formatValue(formState["id"]).trim() === caseIdParam
      ? formatValue(formState["title"]) || "Untitled case"
      : "Case Viewer";
  const viewerHeader = (
    <>
      <Breadcrumb
        items={[
          { label: "Home", href: "/dashboard" },
          { label: "Admin", href: "/admin" },
          { label: "Review and Edit Cases", href: "/case-viewer" },
          ...(caseIdParam ? [{ label: caseIdParam }] : []),
        ]}
      />
      <header className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-primary md:text-4xl lg:text-5xl">{caseTitle}</h1>
        {caseIdParam ? <p className="mt-4 text-xl text-muted-foreground">{caseIdParam}</p> : null}
      </header>
    </>
  );

  if (authLoading || profileLoading) {
    return (
      <div className="container mx-auto px-4 pb-8">
        {viewerHeader}
        <p className="text-center text-muted-foreground">{caseIdParam ? "Loading case..." : "Loading cases..."}</p>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="container mx-auto px-4 pb-8">
        {viewerHeader}
        <div className="text-center">
          <h2 className="text-xl font-bold text-destructive">Access denied</h2>
          <p className="mt-2 text-muted-foreground">Only admins can review and edit cases.</p>
        </div>
      </div>
    );
  }

  if (!caseIdParam) {
    return (
      <div className="container mx-auto px-4 pb-8">
        <Breadcrumb
          items={[
            { label: "Home", href: "/dashboard" },
            { label: "Admin", href: "/admin" },
            { label: "Review and Edit Cases" },
          ]}
        />
        <CaseLibrary
          title="Review and Edit Cases"
          subtitle="Select a case to edit"
          showPublished
          showAuthorship
          showStatusFilter
          includeUnpublished
          getCaseHref={(caseItem) => `/case-viewer?id=${encodeURIComponent(caseItem.id)}`}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="container mx-auto px-4 pb-8">
        {viewerHeader}
        <p className="text-center text-muted-foreground">Loading case...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container mx-auto px-4 pb-8">
        {viewerHeader}
        <p className="text-center text-red-600">{error}</p>
      </div>
    );
  }

  if (!caseRecord || !formState) {
    return (
      <div className="container mx-auto px-4 pb-8">
        {viewerHeader}
        <p className="text-center text-muted-foreground">Case not found.</p>
      </div>
    );
  }

  const imageUrl = formState ? formatValue(formState["image_url"]) : "";
  const caseIdValue = formState ? formatValue(formState["id"]).trim() : "";
  const currentCaseArchived = isArchivedCase(formState);

  const baseFieldClasses =
    "w-full rounded-md border border-input px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background transition-colors";
  const editableFieldClasses = "bg-card text-card-foreground";
  const readOnlyFieldClasses = "bg-muted/30 text-card-foreground";
  const inputFieldClass = `${baseFieldClasses} ${editable ? editableFieldClasses : readOnlyFieldClasses}`;
  const textareaFieldClass = `${baseFieldClasses} ${editable ? editableFieldClasses : readOnlyFieldClasses}`;

  const handleSaveCase = async () => {
    if (!formState || uploadingResult || saving) return;
    if (!authHeaders) {
      alert("You must be signed in to save cases.");
      return;
    }

    const activeAdditional = additionalPersonas.filter(
      (ap) => ap.typeSelected !== false || ap.displayName.trim().length > 0 || ap.behaviorPrompt.trim().length > 0,
    );

    if (selectedPersonaRoles.length === 0 && activeAdditional.length === 0) {
      alert("Please select at least one persona (e.g. Owner, Veterinary Nurse, Veterinarian / Tutor, or an additional persona) before saving.");
      return;
    }

    if (selectedPersonaRoles.includes("veterinary-nurse") && !nurseSpecialization) {
      alert(
        `No species-specialized nurse is configured for "${formatValue(formState["species"]).trim() || "unspecified species"}". A nurse without a matching species specialization cannot be used — select a supported species, add one in Admin → Personas → Nurses, or uncheck Veterinary Nurse.`,
      );
      return;
    }

    if (!personaVoiceValidation.valid) {
      alert(personaVoiceValidation.error ?? "Selected personas cannot share the same voice. Please select a different voice before saving.");
      return;
    }

    setSaving(true);
    try {
      const customPersonas: CustomCasePersonaConfig[] = [];
      if (selectedPersonaRoles.includes("veterinarian")) {
        customPersonas.push({
          ...vetPersonaConfig,
          displayName: vetPersonaConfig.displayName.trim() || "Veterinarian",
        });
      }
      if (selectedPersonaRoles.includes("lab-technician")) {
        customPersonas.push({
          ...techPersonaConfig,
          displayName: techPersonaConfig.displayName.trim() || "Lab Technician",
        });
      }
      const usedExtraKeys: string[] = [];
      const additionalRoleKeys: string[] = [];
      for (const ap of activeAdditional) {
        const fallbackLabel = PERSONA_CLASS_BY_ID[ap.personaClass]?.label ?? "Additional Persona";
        const cleanName = ap.displayName.trim() || fallbackLabel;
        const safeRoleKey =
          ap.roleKey && !BASE_CASE_PERSONA_ROLES.has(ap.roleKey) && !usedExtraKeys.includes(ap.roleKey)
            ? ap.roleKey
            : buildAdditionalPersonaRoleKey(ap.personaClass, cleanName, usedExtraKeys);
        usedExtraKeys.push(safeRoleKey);
        additionalRoleKeys.push(safeRoleKey);
        customPersonas.push({
          ...ap,
          roleKey: safeRoleKey,
          displayName: cleanName,
        });
      }

      const allSelectedRoles = [...selectedPersonaRoles, ...additionalRoleKeys];

      // Build payload with selected persona roles and config data for persistence
      const payload: Record<string, unknown> = {
        ...formState,
        media: mediaDraft,
        ...(structuredFindingsDirty ? { _structuredFindings: structuredFindingsDraft } : {}),
        ...(knowledgeBaseDirty ? { _knowledgeBase: knowledgeBaseDraft } : {}),
        _selectedPersonaRoles: allSelectedRoles,
        ...(customPersonas.length > 0 ? { _customPersonas: customPersonas } : {}),
        ...(selectedPersonaRoles.includes("owner") ? { _ownerPersonaConfig: ownerPersonaConfig } : {}),
        ...(selectedPersonaRoles.includes("veterinary-nurse") ? { _nursePersonaConfig: nursePersonaConfig } : {}),
      };

      // Also update the avatar URL fields for backwards compatibility
      if (selectedPersonaRoles.includes("owner")) {
        if (ownerPersonaConfig.imageUrl) {
          payload["owner_avatar_url"] = ownerPersonaConfig.imageUrl;
        }
        if (ownerPersonaConfig.sourcePersonaId) {
          payload["owner_persona_id"] = ownerPersonaConfig.sourcePersonaId;
        }
      }
      if (selectedPersonaRoles.includes("veterinary-nurse")) {
        if (nursePersonaConfig.imageUrl) {
          payload["nurse_avatar_url"] = nursePersonaConfig.imageUrl;
        }
        if (nursePersonaConfig.sourcePersonaId) {
          payload["nurse_persona_id"] = nursePersonaConfig.sourcePersonaId;
        }
      }

      const resp = await axios.put("/api/cases", payload, {
        headers: authHeaders,
      });
      const respData = resp.data as unknown;
      const respObj = respData as Record<string, unknown>;
      if (respObj && respObj["data"]) {
        const updated = respObj["data"] as CaseRecord;
        const normalizedUpdated = {
          ...updated,
          media: parseMedia((updated as Record<string, unknown>)["media"]),
        } as CaseRecord;
        setCaseRecord(normalizedUpdated);
        loadCaseIntoForm(normalizedUpdated);
        const updatedId = formatValue(updated["id"]).trim();
        if (updatedId) {
          // Save owner persona config to case_personas table if selected
          await savePersonaConfigs(updatedId);
          void loadPersonas(updatedId, updated["settings"]);
        }
        setEditable(false);
        setExpandedField(null);
        setPersonaConfigsDirty(false);
      }
    } catch (err) {
      console.error("Error saving case:", err);
      alert("Error saving case. See console for details.");
    } finally {
      setSaving(false);
    }
  };

  const undoButton = (
    <Button
      type="button"
      variant="outline"
      className="mr-auto"
      disabled={!canUndo || saving || uploadingResult || uploadingCoverFile}
      onClick={undo}
      title="Undo up to 20 unsaved edits"
    >
      Undo last change
    </Button>
  );

  return (
    <div className="container mx-auto px-4 pb-8">
      {viewerHeader}
      {/* Case cover picture (with edit pencil icon overlay in edit mode) */}
      <CaseHeroImage
        caseId={caseIdValue}
        imageUrl={imageUrl}
        editable={editable}
        onChangeUrl={(nextUrl) => updateField("image_url", nextUrl)}
        onAutoGenerate={() => handleAutoGenerateImage()}
        autoGenerating={Boolean(automationState["image_url"]?.loading)}
        autoGenerateMessage={automationState["image_url"]?.message ?? null}
        autoGenerateError={automationState["image_url"]?.error ?? null}
        modalOpen={coverModalOpen}
        onModalOpenChange={setCoverModalOpen}
      />
      <div className="sticky top-20 z-30 -mx-4 mb-4 bg-background/90 backdrop-blur-sm p-4 flex flex-wrap justify-between items-center gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="outline" size="sm" asChild>
            <Link href="/case-viewer">← Back to cases</Link>
          </Button>
          {currentCaseArchived ? (
            <Badge
              variant="secondary"
              data-testid="case-status-badge"
              className="border border-amber-400 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200 font-medium"
            >
              Archived
            </Badge>
          ) : (
            <Badge
              variant={isCasePublished(formState) ? "default" : "secondary"}
              data-testid="case-status-badge"
              className={
                isCasePublished(formState)
                  ? "bg-emerald-600 text-white hover:bg-emerald-700 font-medium"
                  : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 font-medium"
              }
            >
              {isCasePublished(formState) ? "Published" : "Draft"}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {caseIdValue && (
            <Button variant="outline" asChild>
              <Link href={caseAttemptHref(caseIdValue, { test: true })} target="_blank" rel="noopener noreferrer">
                Test case
              </Link>
            </Button>
          )}
          {!currentCaseArchived &&
            (isCasePublished(formState) ? (
              <Button variant="outline" disabled={publishing} onClick={() => setPublishModal("unpublish")}>
                Unpublish
              </Button>
            ) : (
              <Button
                className="bg-brand-500 text-white hover:bg-brand-600"
                disabled={publishing}
                onClick={() => setPublishModal("publish")}
              >
                Publish
              </Button>
            ))}
          <Button
            variant={editable ? "ghost" : "default"}
            disabled={saving || uploadingResult}
            onClick={() => {
              if (editable) {
                loadCaseIntoForm(caseRecord);
                if (caseIdValue) void loadPersonas(caseIdValue, caseRecord["settings"]);
              }
              setEditable(!editable);
            }}
          >
            {editable ? "Lock" : "Edit"}
          </Button>
          {editable ? (
            <Button disabled={saving || uploadingResult} onClick={() => void handleSaveCase()}>
              Save
            </Button>
          ) : null}
          {currentCaseArchived ? (
            <Button
              variant="outline"
              disabled={isRestoring}
              onClick={async () => {
                const id = formatValue(formState?.["id"]);
                if (!id || isRestoring) return;
                if (!authHeaders) {
                  alert("You must be signed in to restore cases.");
                  return;
                }
                setIsRestoring(true);
                try {
                  const resp = await axios.delete(`/api/cases?id=${encodeURIComponent(id)}&mode=restore`, {
                    headers: authHeaders,
                  });
                  const respObj = (resp.data ?? {}) as Record<string, unknown>;
                  if (!respObj.success) {
                    throw new Error(typeof respObj.error === "string" ? respObj.error : "Restore failed");
                  }

                  const clearArchiveFlags = (entry: CaseRecord): CaseRecord => {
                    const settings =
                      entry["settings"] && typeof entry["settings"] === "object" && !Array.isArray(entry["settings"])
                        ? ({ ...(entry["settings"] as Record<string, unknown>) } as Record<string, unknown>)
                        : {};
                    delete settings.archived;
                    delete settings.archivedAt;
                    delete settings.archivedBy;
                    return { ...entry, settings };
                  };
                  setCaseRecord((prev) => (prev && formatValue(prev["id"]) === id ? clearArchiveFlags(prev) : prev));
                  clearHistory();
                  setFormState((prev) => (prev && formatValue(prev["id"]) === id ? clearArchiveFlags(prev) : prev));
                } catch (err) {
                  console.error("Error restoring case:", err);
                  alert("Error restoring case. See console for details.");
                } finally {
                  setIsRestoring(false);
                }
              }}
            >
              {isRestoring ? "Restoring..." : "Restore"}
            </Button>
          ) : (
            <Button
              className="bg-amber-500 text-black hover:bg-amber-600"
              onClick={() => {
                setDeleteStep(1);
                setShowDeleteModal(true);
              }}
            >
              Archive
            </Button>
          )}
        </div>
      </div>
      {currentCaseArchived && (
        <div
          role="status"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <span>This case is archived and hidden from Active Cases. Restore it to move it back to Drafts.</span>
          <Link href="/case-viewer" className="font-medium underline underline-offset-4 hover:opacity-80">
            Return to Review and Edit Cases
          </Link>
        </div>
      )}
      {/* Unified Flexible Personas Section */}
      {formState && caseIdValue && (
        <div className="mb-8 space-y-2">
          {personasError && <p className="text-sm text-red-600">{personasError}</p>}
          <CasePersonaSelector
            caseId={caseIdValue}
            species={String(formState?.["species"] ?? "Equine")}
            selectedRoles={selectedPersonaRoles}
            onToggleRole={handleTogglePersonaRole}
            ownerConfig={ownerPersonaConfig}
            onOwnerChange={handleOwnerPersonaChange}
            nurseConfig={nursePersonaConfig}
            onNurseChange={handleNursePersonaChange}
            nurseSpecialization={nurseSpecialization}
            vetConfig={vetPersonaConfig}
            onVetChange={(cfg) => {
              remember("vet", "personaDirty");
              setVetPersonaConfig(cfg);
              setPersonaConfigsDirty(true);
            }}
            techConfig={techPersonaConfig}
            onTechChange={(cfg) => {
              remember("tech", "personaDirty");
              setTechPersonaConfig(cfg);
              setPersonaConfigsDirty(true);
            }}
            additionalPersonas={additionalPersonas}
            onAdditionalPersonasChange={(next) => {
              remember("additional", "personaDirty");
              setAdditionalPersonas(next);
              setPersonaConfigsDirty(true);
            }}
            onRequestEdit={() => setEditable(true)}
            voiceValidationError={!personaVoiceValidation.valid ? personaVoiceValidation.error : undefined}
            readOnly={!editable}
          />
        </div>
      )}
      {formState && (
        <div className="mb-6">
          <CaseMediaEditor caseId={caseIdValue || undefined} value={mediaDraft} onChange={handleMediaChange}
            results={structuredFindingsDraft} readOnly={!editable || uploadingResult} />
        </div>
      )}
      {formState && caseIdValue && (
        <div className="mb-6 rounded-lg border bg-card p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-medium">Timeline & Stage Management</h3>
              <p className="text-sm text-muted-foreground">
                Time progression, visits/days, and stage sequencing are managed centrally in Stage Manager.
              </p>
            </div>
            <Link href={`/admin/case-stage-manager?caseId=${encodeURIComponent(caseIdValue)}`}>
              <Button type="button" variant="outline">Open Stage Manager</Button>
            </Link>
          </div>
        </div>
      )}
      <form className="space-y-4" onSubmit={(event) => event.preventDefault()}>
        <div className="rounded-lg border border-border bg-muted/20 p-4">
          <div className="text-sm font-medium">Author / Institution</div>
          <div className="mt-1 text-sm">{formatValue(formState?.["author_name"]).trim() || "Unknown"} / {formatValue(formState?.["author_institution"]).trim() || "Unknown"}</div>
        </div>
        {formState &&
          orderedCaseFieldKeys.map((key) => {
            const baseMeta = caseFieldMeta[key];
            if (baseMeta.isSystem || key === "is_published" || (!editable && (key === "author_name" || key === "author_institution"))) return null;
            if (!isCaseFieldVisibleForPersonas(key, selectedPersonaRoles)) return null;
            const meta = getCaseFieldDisplayMeta(key, selectedPersonaRoles);
            const helpId = meta.help ? `${key}-help` : undefined;
            const rawValue = formState[key];
            const automation = automationState[key];
            const isAutomatable = isCaseFieldAutomatable(key);
            const canAutoGenerate = editable && isAutomatable;
            const legacyOwnerNotes =
              key === "veterinarian_instructions" &&
              !selectedPersonaRoles.includes("owner") &&
              !formatValue(rawValue).trim()
                ? extractLegacyOwnerNotesForTutor(formState)
                : "";
            const badgeNode = meta.personaBadge ? (
              <span className="ml-2 inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {meta.personaBadge}
              </span>
            ) : null;

            if (meta.options && meta.options.length > 0) {
              return (
                <div key={key}>
                  <label className="block font-medium mb-1" htmlFor={key}>
                    {meta.label}
                    {badgeNode}
                  </label>
                  <select
                    name={key}
                    value={formatValue(rawValue)}
                    disabled={!editable}
                    onChange={(e) => updateField(key, e.target.value)}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    aria-describedby={helpId}
                  >
                    <option value="" disabled>
                      {meta.placeholder || "Select..."}
                    </option>
                    {meta.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  {meta.help && (
                    <p id={helpId} className="mt-1 text-sm text-muted-foreground">
                      {meta.help}
                    </p>
                  )}
                </div>
              );
            }

            if (key === "image_url") {
              return (
                <div key={key}>
                  <label className="block font-medium mb-1" htmlFor={key}>
                    {meta.label}
                    {badgeNode}
                  </label>
                  <input
                    ref={inlineCoverFileInputRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setUploadingCoverFile(true);
                      updateAutomationStatus("image_url", () => ({
                        loading: false,
                        message: null,
                        error: null,
                      }));
                      try {
                        const uploadedUrl = await uploadCaseHeroImageFile(file, caseIdValue);
                        updateField("image_url", uploadedUrl);
                        updateAutomationStatus("image_url", () => ({
                          loading: false,
                          message: "Image uploaded — click Save to keep changes",
                          error: null,
                        }));
                      } catch (err: unknown) {
                        const msg = err instanceof Error ? err.message : String(err);
                        updateAutomationStatus("image_url", () => ({
                          loading: false,
                          message: null,
                          error: msg,
                        }));
                      } finally {
                        setUploadingCoverFile(false);
                        if (inlineCoverFileInputRef.current) {
                          inlineCoverFileInputRef.current.value = "";
                        }
                        clearAutomationMessageLater("image_url");
                      }
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      name={key}
                      value={formatValue(rawValue)}
                      readOnly={!editable}
                      onChange={(e) => updateField(key, e.target.value)}
                      placeholder={meta.placeholder}
                      aria-describedby={helpId}
                      className={`${inputFieldClass} flex-1 min-w-[220px]`}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => inlineCoverFileInputRef.current?.click()}
                      disabled={!editable || uploadingCoverFile}
                    >
                      {uploadingCoverFile ? "Uploading..." : "Upload file"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleAutoGenerateImage()}
                      disabled={!editable || automation?.loading || uploadingCoverFile}
                    >
                      {automation?.loading ? "Generating..." : "Auto-generate"}
                    </Button>
                  </div>
                  {meta.help && (
                    <p id={helpId} className="mt-1 text-sm text-muted-foreground">
                      {meta.help}
                    </p>
                  )}
                  {automation?.error ? <p className="mt-1 text-sm text-red-600">{automation.error}</p> : null}
                  {automation?.message ? <p className="mt-1 text-sm text-green-600">{automation.message}</p> : null}
                </div>
              );
            }

            // PersonaEditor fields are now handled in the dedicated Personas section above
            // Skip rendering them in the form grid
            if (meta.isPersonaEditor) {
              return null;
            }

            // Legacy avatar selector (hidden in favor of PersonaEditor)
            if (meta.isAvatarSelector) {
              // Skip legacy avatar selectors - they're replaced by PersonaEditor
              return null;
            }

            if (key === "diagnostic_findings") {
              return (
                <div key={key}>
                  <StructuredFindingsEditor
                    nurse={nurseSpecialization}
                    library={{ caseId: caseIdValue, items: mediaDraft, onChange: handleMediaChange, uploading: uploadingResult, setUploading: setUploadingResult }}
                    blocks={structuredFindingsDraft}
                    onChange={updateStructuredFindings}
                    legacyText={formatValue(rawValue, true)}
                    stages={caseStages}
                    readOnly={!editable}
                    onRequestEdit={() => setEditable(true)}
                    label={meta.label}
                    help={meta.help}
                    helpId={helpId}
                    badge={badgeNode}
                    onAutoImport={() => void handleImportStructuredFindingsFromCase()}
                    autoImportLoading={Boolean(automation?.loading)}
                    autoImportDisabled={!canAutoGenerate}
                    autoImportMessage={automation?.message ?? null}
                    autoImportError={automation?.error ?? null}
                  />
                </div>
              );
            }

            if (meta.multiline) {
              return (
                <div key={key}>
                  <label className="block font-medium mb-1" htmlFor={key}>
                    {meta.label}
                    {badgeNode}
                  </label>
                  {legacyOwnerNotes && (
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-700 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                      <span>
                        Notes were found in hidden Owner fields on this case (nothing has been deleted).
                        {!editable ? " Click Edit to copy them into Tutor Instructions." : ""}
                      </span>
                      {editable && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => updateField("veterinarian_instructions", legacyOwnerNotes)}
                        >
                          Copy Owner notes into Tutor Instructions
                        </Button>
                      )}
                    </div>
                  )}
                  <div className="flex items-start gap-2">
                    <textarea
                      value={formatValue(rawValue, true)}
                      id={key}
                      name={key}
                      autoComplete="off"
                      readOnly={!editable}
                      onChange={(e) => updateField(key, e.target.value)}
                      placeholder={meta.placeholder}
                      aria-describedby={helpId}
                      className={textareaFieldClass}
                      rows={meta.rows ?? 3}
                    />
                    <div className="flex flex-col gap-2">
                      <Button type="button" size="sm" onClick={() => setExpandedField(key)}>
                        Expand
                      </Button>
                      {isAutomatable ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleAutoGenerateField(key)}
                          disabled={!canAutoGenerate || automation?.loading}
                        >
                          {automation?.loading ? "Generating..." : "Auto-generate"}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {key === "physical_exam_findings" && <PhysicalExamPreview text={formatValue(rawValue, true)} />}
                  {editable && key === "physical_exam_findings" && <ResultPreparation nurse={nurseSpecialization}
                    text={formatValue(rawValue, true)} onApply={value => updateField(key, value)} />}
                  {meta.help && (
                    <p id={helpId} className="mt-1 text-sm text-muted-foreground">
                      {meta.help}
                    </p>
                  )}
                  {automation?.error ? <p className="mt-1 text-sm text-red-600">{automation.error}</p> : null}
                  {automation?.message ? <p className="mt-1 text-sm text-green-600">{automation.message}</p> : null}
                </div>
              );
            }

            return (
              <div key={key}>
                <label className="block font-medium mb-1" htmlFor={key}>
                  {meta.label}
                  {badgeNode}
                </label>
                <div className="flex items-start gap-2">
                  <input
                    type="text"
                    name={key}
                    value={formatValue(rawValue)}
                    readOnly={!editable}
                    onChange={(e) => updateField(key, e.target.value)}
                    placeholder={meta.placeholder}
                    aria-describedby={helpId}
                    className={inputFieldClass}
                  />
                  {isAutomatable ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleAutoGenerateField(key)}
                      disabled={!canAutoGenerate || automation?.loading}
                    >
                      {automation?.loading ? "Generating..." : "Auto-generate"}
                    </Button>
                  ) : null}
                </div>
                {meta.help && (
                  <p id={helpId} className="mt-1 text-sm text-muted-foreground">
                    {meta.help}
                  </p>
                )}
                {automation?.error ? <p className="mt-1 text-sm text-red-600">{automation.error}</p> : null}
                {automation?.message ? <p className="mt-1 text-sm text-green-600">{automation.message}</p> : null}
              </div>
            );
          })}

        <div className="pt-4 border-t border-border/40">
          <CaseKnowledgeBaseEditor
            value={knowledgeBaseDraft}
            onChange={(next) => {
              remember("form", "knowledge");
              setKnowledgeBaseDraft(next);
              setKnowledgeBaseDirty(true);
              setFormState((prev) =>
                prev
                  ? {
                      ...prev,
                      settings: withCaseKnowledgeBase(prev["settings"], next),
                    }
                  : prev,
              );
            }}
            readOnly={!editable}
            onRequestEdit={() => setEditable(true)}
            authHeaders={authHeaders ?? undefined}
          />
        </div>

        {extraEntries.length > 0 && (
          <div className="pt-4 border-t border-border/40 space-y-4">
            <h2 className="text-lg font-semibold">Additional Fields</h2>
            {extraEntries.map(([key, value]) => (
              <div key={key}>
                <label className="block font-medium mb-1" htmlFor={key}>
                  {key.replace(/_/g, " ")}
                </label>
                <textarea
                  value={formatValue(value, true)}
                  id={key}
                  name={key}
                  autoComplete="off"
                  readOnly={!editable}
                  onChange={(e) => updateField(key, e.target.value)}
                  className={textareaFieldClass}
                  rows={3}
                />
              </div>
            ))}
          </div>
        )}

        {editable && (
          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-border bg-background/95 p-3 shadow-md backdrop-blur">
            {undoButton}
            <Button
              type="button"
              variant="ghost"
              disabled={saving || uploadingResult}
              onClick={() => {
                if (caseRecord) {
                  loadCaseIntoForm(caseRecord);
                  const caseId = formatValue(caseRecord["id"]).trim();
                  if (caseId) {
                    void loadPersonas(caseId, caseRecord["settings"]);
                  }
                }
                setEditable(false);
              }}
            >
              Cancel
            </Button>
            <Button type="button" disabled={saving || uploadingResult} onClick={() => void handleSaveCase()}>
              Save changes
            </Button>
          </div>
        )}

      </form>

      {/* Modal for expanded field */}
      {expandedField && (() => {
        const expandedMeta = getCaseFieldDisplayMeta(expandedField, selectedPersonaRoles);
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-background text-foreground rounded-lg shadow-lg max-h-[90vh] overflow-y-auto max-w-2xl w-full p-6">
              <h2 className="text-lg font-bold mb-2">{expandedMeta?.label ?? expandedField}</h2>
              <textarea
                value={formatValue(formState?.[expandedField], true)}
                id={`${expandedField}-expanded`}
                name={expandedField}
                autoComplete="off"
                readOnly={!editable}
                onChange={(e) => updateField(expandedField, e.target.value)}
                className={`${textareaFieldClass} h-64`}
                rows={expandedMeta?.rows ?? 12}
              />
              {expandedField === "physical_exam_findings" && <PhysicalExamPreview text={formatValue(formState?.[expandedField], true)} />}
              {expandedMeta?.help && <p className="mt-2 text-sm text-muted-foreground">{expandedMeta.help}</p>}
              <div className="flex justify-end mt-4">
                {editable && undoButton}
                <Button type="button" onClick={() => setExpandedField(null)}>
                  Close
                </Button>
              </div>
            </div>
          </div>
        );
      })()}

      <WarningAlertModal
        isOpen={publishModal !== null}
        onClose={() => {
          if (!publishing) setPublishModal(null);
        }}
        title={publishModal === "unpublish" ? "Unpublish this case?" : "Publish this case?"}
        message={
          publishModal === "unpublish"
            ? "This case will be hidden from students and cannot be started in new sessions. Existing attempts are not affected. You can publish it again later."
            : "This case will be visible to students and available in sessions. You can unpublish it later."
        }
        confirmLabel={publishModal === "unpublish" ? "Unpublish" : "Publish"}
        confirming={publishing}
        onConfirm={() => void handleConfirmPublish()}
      />

      {/* Archive confirmation modal (two-step) */}
      {showDeleteModal && formState && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className={`rounded-lg shadow-lg max-w-md w-full p-6 ${deleteStep === 2 ? "bg-amber-500 text-black" : "bg-white text-black"}`}>
            {deleteStep === 1 ? (
              <>
                <h3 className="text-xl font-bold mb-2">Confirm Archive</h3>
                <p className="mb-4">
                  Are you sure you want to archive the case <strong>{formatValue(formState["id"])}</strong>?
                </p>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setShowDeleteModal(false)}>
                    Cancel
                  </Button>
                  <Button type="button" className="bg-yellow-500 text-black hover:bg-yellow-600" onClick={() => setDeleteStep(2)}>
                    Proceed to Archive
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-xl font-bold mb-2">Final Confirmation</h3>
                <p className="mb-4">
                  This case will be moved to the archive and removed from Active Cases (both Published and Unpublished Drafts). You can restore it anytime from Status → Archived.
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setDeleteStep(1);
                    }}
                  >
                    Back
                  </Button>
                  <Button
                    type="button"
                    className="ml-auto bg-white text-red-600 hover:bg-red-100"
                    onClick={async () => {
                      const id = formatValue(formState["id"]);
                      if (!id) return;
                      if (!authHeaders) {
                        alert("You must be signed in to archive cases.");
                        return;
                      }
                      try {
                        setIsDeleting(true);
                        console.log(`[ARCHIVE] Starting archive for case: ${id}`);
                        const resp = await axios.delete(`/api/cases?id=${encodeURIComponent(id)}&mode=archive`, {
                          headers: authHeaders,
                        });
                        console.log(`[ARCHIVE] Response received:`, resp.data);
                        const respData = resp.data as unknown;
                        const respObj = respData as Record<string, unknown>;
                        if (respObj && respObj["success"]) {
                          console.log(`[ARCHIVE] Success confirmed, updating UI`);
                          const markArchived = (entry: CaseRecord): CaseRecord => {
                            const settings =
                              entry["settings"] && typeof entry["settings"] === "object" && !Array.isArray(entry["settings"])
                                ? ({ ...(entry["settings"] as Record<string, unknown>) } as Record<string, unknown>)
                                : {};
                            settings.archived = true;
                            return { ...entry, is_published: false, settings };
                          };
                          setCaseRecord((prev) => (prev ? markArchived(prev) : prev));
                          clearHistory();
                          setFormState((prev) => (prev ? markArchived(prev) : prev));
                          setShowDeleteModal(false);
                          setDeleteStep(1);
                          setEditable(false);
                          setExpandedField(null);
                          console.log(`[ARCHIVE] Archive completed successfully`);
                        } else {
                          const errMsg = typeof respObj["error"] === "string" ? respObj["error"] : undefined;
                          const fullMsg = errMsg ?? "Archive failed";
                          console.error(`[ARCHIVE] API returned error: ${fullMsg}`);
                          throw new Error(fullMsg);
                        }
                      } catch (err) {
                        const errMsg = err instanceof Error ? err.message : String(err);
                        console.error(`[ARCHIVE] Error archiving case:`, err);
                        alert(`Error archiving case: ${errMsg}\n\nPlease check your permissions and try again. Make sure you are logged in as an admin.`);
                        // Keep modal open so user can try again
                        return;
                      } finally {
                        setIsDeleting(false);
                      }
                    }}
                    disabled={isDeleting}
                  >
                    {isDeleting ? "Archiving..." : "Archive Case"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
