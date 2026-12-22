import {
  isDeferredStructuredBlock,
  isGenericSingleFindingBlock,
  isStructuredBlockAvailableAtStage,
  normalizeStructuredFindings,
  slugifyFindingId,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";
import { PHYSICAL_PARAMETER_KEYS } from "@/features/chat/services/physFinder";
import type { StageDataPermissions } from "@/features/stages/utils/stageDataPermissions";
import { classifyFindingPanel, stripInitialQualifierForStudent } from "../utils/resultPanelGrouping";

export const RELEASE_FINDINGS_TOOL_NAME = "release_findings";

/** Human wording used in the lookup query for each canonical physical ID. */
export const PHYSICAL_PARAMETER_LABELS: Readonly<Record<string, string>> = {
  heart_rate: "heart rate",
  pulse: "pulse",
  respiratory_rate: "respiratory rate",
  spo2: "oxygen saturation (SpO2)",
  temperature: "rectal temperature",
  blood_pressure: "blood pressure",
  hydration: "hydration status",
  mucous_membranes: "mucous membranes",
  capillary_refill_time: "capillary refill time",
  abdomen: "abdominal palpation",
  gut_sounds: "gut sounds",
  lymph_nodes: "lymph nodes",
  demeanour: "demeanour",
  thoracic_auscultation: "respiratory auscultation",
  cardiac_auscultation: "cardiac auscultation",
  thoracic_percussion: "thoracic percussion",
  respiratory_effort: "respiratory effort",
  body_condition: "body condition score",
  jugular_refill: "jugular refill",
  gait: "gait",
  larynx: "larynx and cough reflex",
  urine_output: "urine output",
  tracheal_auscultation: "tracheal auscultation",
  rebreathing: "rebreathing bag",
  sinus_percussion: "sinus percussion",
  nasal_discharge: "nasal discharge",
  auscultation: "auscultation",
  rectal_palpation: "rectal palpation",
  nasogastric_intubation: "nasogastric intubation",
  abdominocentesis: "abdominocentesis",
  musculoskeletal: "musculoskeletal palpation",
  neurological: "neurological examination",
  eyes: "ocular examination",
  skin: "skin examination",
  oral: "oral examination",
  digital_pulse: "digital pulses",
};

/** Closed set of physical IDs offered to the model as the tool enum.
 * Excludes generic `auscultation` so the model always picks a specific organ
 * (`thoracic_auscultation`, `cardiac_auscultation`, `tracheal_auscultation`, or `rebreathing`)
 * instead of releasing both lungs and heart together.
 */
export const PHYSICAL_PARAMETER_IDS: readonly string[] = PHYSICAL_PARAMETER_KEYS.filter(
  (key) => key !== "auscultation",
);

const EXTRA_PHYSICAL_ID_ALIASES: Readonly<Record<string, string>> = {
  respiratory_auscultation: "thoracic_auscultation",
  gi_auscultation: "gut_sounds",
  gastrointestinal_auscultation: "gut_sounds",
  abdominal_auscultation: "gut_sounds",
  thoracic_auscultation: "thoracic_auscultation",
  lung_auscultation: "thoracic_auscultation",
  lung_sounds: "thoracic_auscultation",
  chest_auscultation: "thoracic_auscultation",
  pulmonary_auscultation: "thoracic_auscultation",
  heart_auscultation: "cardiac_auscultation",
  heart_sounds: "cardiac_auscultation",
  cardiac_sounds: "cardiac_auscultation",
  rebreathing_bag: "rebreathing",
  rebreathing_examination: "rebreathing",
  rebreathing_exam: "rebreathing",
  rectal_exam: "rectal_palpation",
  rectal_examination: "rectal_palpation",
  transrectal_palpation: "rectal_palpation",
  temp: "temperature",
  rectal_temp: "temperature",
};

function toComparableId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Accepts an enum ID or a human label and returns the canonical ID, else "". */
export function normalizePhysicalParameterId(raw: string): string {
  const compact = toComparableId(raw);
  if (!compact) return "";
  const direct = PHYSICAL_PARAMETER_IDS.find((id) => id === compact);
  if (direct) return direct;
  if (EXTRA_PHYSICAL_ID_ALIASES[compact]) {
    return EXTRA_PHYSICAL_ID_ALIASES[compact];
  }
  const byLabel = PHYSICAL_PARAMETER_IDS.find(
    (id) => toComparableId(PHYSICAL_PARAMETER_LABELS[id] ?? "") === compact,
  );
  return byLabel ?? "";
}

/** Human wording for a physical ID; unknown values fall back to readable text. */
export function physicalParameterLabel(raw: string): string {
  const canonical = normalizePhysicalParameterId(raw) || raw;
  return PHYSICAL_PARAMETER_LABELS[canonical] ?? canonical.replace(/_/g, " ");
}

export type LiveToolFunctionCall = {
  id: string;
  name: string;
  args?: Record<string, unknown>;
};

export type LiveToolFunctionResponse = {
  id: string;
  name: string;
  response: Record<string, unknown>;
};

export type ReleaseFindingsToolArgs = {
  reportIds: string[];
  diagnosticTests: string[];
  physicalParameters: string[];
};

export type ToolFindingsItemLike = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  category?: string;
  panelId?: string;
  panelTitle?: string;
};

export type ToolHeldWorkupItemLike = {
  key: string;
  label: string;
  message: string;
};

type OpenApiSchema = {
  type: "OBJECT" | "ARRAY" | "STRING";
  description?: string;
  enum?: string[];
  items?: OpenApiSchema;
  properties?: Record<string, OpenApiSchema>;
};

export type LiveToolBundle = {
  functionDeclarations: Array<{
    name: string;
    description: string;
    parameters: OpenApiSchema;
  }>;
};

function isClinicalStaffRole(roleKey: string): boolean {
  return (
    roleKey === "veterinary-nurse" ||
    roleKey.startsWith("veterinary-nurse-") ||
    roleKey === "lab-technician" ||
    roleKey.startsWith("lab-technician-")
  );
}

/**
 * Builds the Gemini Live tool declarations for the active persona.
 * Tools are attached STRICTLY to clinical staff (`veterinary-nurse` and
 * `lab-technician`) in stages where physical or diagnostic data is unlocked —
 * never to the Owner or Veterinary Tutor.
 */
export function buildNurseFindingsToolDeclarations(params: {
  personaRoleKey: string;
  structuredFindings?: readonly StructuredFindingBlock[];
  stagePermissions: Pick<StageDataPermissions, "allowPhysical" | "allowDiagnostics">;
  currentStageIndex?: number;
}): LiveToolBundle[] | undefined {
  const { personaRoleKey, stagePermissions, currentStageIndex } = params;
  if (!isClinicalStaffRole(personaRoleKey)) return undefined;
  if (!stagePermissions.allowPhysical && !stagePermissions.allowDiagnostics) return undefined;

  const allCleanBlocks = normalizeStructuredFindings(params.structuredFindings ?? []);
  const cleanBlocks = allCleanBlocks.filter((block) =>
    isStructuredBlockAvailableAtStage(block, currentStageIndex),
  );
  const hasStructured =
    stagePermissions.allowDiagnostics &&
    cleanBlocks.length > 0 &&
    !isGenericSingleFindingBlock(allCleanBlocks);

  const properties: Record<string, OpenApiSchema> = {};
  const descParts: string[] = [
    "Release explicitly requested clinical examination parameters or diagnostic/laboratory test reports to the student's Result Panel.",
    "Call this tool BEFORE confirming aloud whenever the student asks for any exam measurement, vital sign, or lab/diagnostic test, or asks you to check/update the Result Panel.",
    "Pass ONLY the exact items the student explicitly requested in this turn — NEVER bundle unrequested tests and NEVER include deferred, optional, or not-yet-indicated tests (such as radiography when only biochemistry was requested).",
    "For GI, abdominal or intestinal auscultation request gut_sounds only. Abdominal palpation, rectal examination, nasogastric intubation and abdominocentesis are separate requests.",
    "For digital pulses request digital_pulse alone. Do not include hoof tests or hoof temperature. For PCV + TP/TPP + lactate use the current bedside report only, not the full CBC or chemistry profile.",
    "If the wording is genuinely ambiguous — a bare 'rectal' (temperature or palpation), a bare 'trachea' (auscultation or wash), or a bare 'auscultation' (lungs or heart) — do NOT call this tool yet: ask ONE short clarifying question first.",
    "Keep auscultation sub-exams strictly separate: use thoracic_auscultation ONLY for lung/respiratory auscultation at rest, cardiac_auscultation ONLY when heart auscultation or murmurs were requested, tracheal_auscultation ONLY when tracheal auscultation/pinch/cough reflex was requested, and rebreathing ONLY when a rebreathing bag exam was requested — NEVER bundle cardiac_auscultation, tracheal_auscultation, or rebreathing with thoracic_auscultation unless explicitly asked.",
  ];

  if (hasStructured) {
    const blockIds = cleanBlocks.map((b) => b.id);
    const catalog = cleanBlocks
      .map((b) => {
        const displayTitle = stripInitialQualifierForStudent(b.title);
        return isDeferredStructuredBlock(b)
          ? `${b.id} (${displayTitle} — DEFERRED; do NOT select unless student explicitly asks for ${displayTitle})`
          : `${b.id} (${displayTitle})`;
      })
      .join(", ");
    descParts.push(`Available structured diagnostic report_ids: ${catalog}.`);
    properties.report_ids = {
      type: "ARRAY",
      description:
        "Exact structured diagnostic report ID(s) requested by the student. Select ONLY the matching ID(s) from the enum.",
      items: {
        type: "STRING",
        enum: blockIds,
      },
    };
  }

  if (stagePermissions.allowDiagnostics) {
    descParts.push("PCR and bacterial culture are separate orders even on one swab. For a shared report ID, also pass the requested assay in diagnostic_tests. Never add culture or bacteriology to a PCR-only request.");
    properties.diagnostic_tests = {
      type: "ARRAY",
      description:
        "Specific diagnostic or laboratory test names requested by the student — including individual routine analytes, fluid/airway cytology profiles, imaging, biopsy, microbiology, PCR/serology, and parasitology even when not listed in report_ids (e.g. 'haematology', 'biochemistry', 'fibrinogen', 'SAA', 'peritoneal fluid', 'urinalysis', 'FWEC', 'Baermann', 'tracheal wash', 'BAL', 'bacteriology', 'PCR', 'radiography', 'ultrasound', 'endoscopy', 'MRI', 'CT', 'scintigraphy', 'biopsy'). Leave empty if none requested.",
      items: { type: "STRING" },
    };
  }

  if (stagePermissions.allowPhysical) {
    properties.physical_parameters = {
      type: "ARRAY",
      description:
        "Physical examination parameters requested by the student, as enum IDs. Leave empty if none requested. Never pass a bare anatomical area that maps to two different examinations.",
      items: {
        type: "STRING",
        enum: [...PHYSICAL_PARAMETER_IDS],
      },
    };
  }

  return [
    {
      functionDeclarations: [
        {
          name: RELEASE_FINDINGS_TOOL_NAME,
          description: descParts.join(" "),
          parameters: {
            type: "OBJECT",
            properties,
          },
        },
      ],
    },
  ];
}

/** Stable signature for detecting when a persona/stage switch requires rebinding Live tools. */
export function getToolsSignature(tools?: readonly unknown[]): string {
  if (!Array.isArray(tools) || tools.length === 0) return "";
  try {
    return JSON.stringify(tools);
  } catch {
    return "tools-present";
  }
}

function normalizeStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((v): v is string => typeof v === "string")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  if (typeof raw === "string" && raw.trim()) {
    return raw
      .split(/[,\n;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  return [];
}

export function parseReleaseFindingsToolArgs(
  args?: Record<string, unknown>,
): ReleaseFindingsToolArgs {
  if (!args || typeof args !== "object") {
    return { reportIds: [], diagnosticTests: [], physicalParameters: [] };
  }
  const reportIds = normalizeStringList(args.report_ids ?? args.reportIds).map((id) =>
    slugifyFindingId(id),
  );
  const diagnosticTests = normalizeStringList(args.diagnostic_tests ?? args.diagnosticTests);
  const physicalParameters = normalizeStringList(
    args.physical_parameters ?? args.physicalParameters,
  ).map((value) => normalizePhysicalParameterId(value) || value);
  return {
    reportIds: Array.from(new Set(reportIds)),
    diagnosticTests: Array.from(new Set(diagnosticTests)),
    physicalParameters: Array.from(new Set(physicalParameters)),
  };
}

/**
 * Converts parsed tool arguments into payload fields for `POST /api/live/findings`.
 * Keeps exact `requestedReportIds` separate when structured blocks exist while
 * populating clean `userText` / `latestUserText` for physical parameters,
 * bloodwork overrides, normal-range simulation, and legacy cases.
 */
export function buildFindingsQueryFromToolArgs(
  parsed: ReleaseFindingsToolArgs,
  structuredFindings?: readonly StructuredFindingBlock[],
): {
  requestedReportIds: string[];
  requestedDiagnosticTests: string[];
  userText: string;
  latestUserText: string;
  hasAnyRequest: boolean;
} {
  const cleanBlocks = normalizeStructuredFindings(structuredFindings ?? []);
  const blockById = new Map(cleanBlocks.map((b) => [b.id, b]));

  const textParts: string[] = [];
  for (const rid of parsed.reportIds) {
    const matched = blockById.get(rid);
    textParts.push(matched ? matched.title : rid.replace(/_/g, " "));
  }
  for (const dt of parsed.diagnosticTests) {
    if (!textParts.some((p) => p.toLowerCase() === dt.toLowerCase())) {
      textParts.push(dt);
    }
  }
  for (const pp of parsed.physicalParameters) {
    const label = physicalParameterLabel(pp);
    if (!textParts.some((p) => p.toLowerCase() === label.toLowerCase())) {
      textParts.push(label);
    }
  }

  const combined = textParts.join(", ").trim();
  const hasAnyRequest = parsed.reportIds.length > 0 || combined.length > 0;

  return {
    requestedReportIds: parsed.reportIds,
    requestedDiagnosticTests: parsed.diagnosticTests,
    userText: combined,
    latestUserText: combined,
    hasAnyRequest,
  };
}

function summarizeItemLabels(items: readonly ToolFindingsItemLike[]): string[] {
  const physicalLabels: string[] = [];
  const diagnosticPanels: string[] = [];
  const seenPhys = new Set<string>();
  const seenDiag = new Set<string>();

  for (const it of items) {
    if (it.source === "physical") {
      const label = it.label.trim();
      const key = label.toLowerCase();
      if (label && !seenPhys.has(key)) {
        seenPhys.add(key);
        physicalLabels.push(label);
      }
    } else {
      const panelInfo = classifyFindingPanel({
        label: it.label,
        source: it.source,
        category: it.category,
      });
      const basePanelId = (it.panelId ?? panelInfo.id).split("::")[0];
      const displayLabel =
        basePanelId === "additional"
          ? it.label.trim() || "Additional"
          : it.panelTitle?.trim() || panelInfo.title;
      const key = displayLabel.toLowerCase();
      if (displayLabel && !seenDiag.has(key)) {
        seenDiag.add(key);
        diagnosticPanels.push(displayLabel);
      }
    }
  }

  return [...physicalLabels, ...diagnosticPanels];
}

/**
 * Formats the exact Result Panel update outcome returned to Gemini Live via
 * `sendToolResponse` so the Nurse speaks strictly from confirmed panel state.
 */
export function formatFindingsToolResponseForNurse(params: {
  items: readonly ToolFindingsItemLike[];
  previousKeys: ReadonlySet<string>;
  heldForWorkup?: readonly ToolHeldWorkupItemLike[];
  blockedByStage?: readonly string[];
  notRecorded?: readonly string[];
}): Record<string, unknown> {
  const newlyAddedItems = params.items.filter((it) => it.key && !params.previousKeys.has(it.key));
  const alreadyDisplayedItems = params.items.filter((it) => it.key && params.previousKeys.has(it.key));

  const newlyAddedLabels = summarizeItemLabels(newlyAddedItems);
  const alreadyDisplayedLabels = summarizeItemLabels(alreadyDisplayedItems);
  const held = (params.heldForWorkup ?? []).map((h) => ({
    label: h.label,
    reason: h.message,
  }));
  const blocked = Array.from(new Set((params.blockedByStage ?? []).filter(Boolean)));
  const notRecorded = Array.from(new Set((params.notRecorded ?? []).filter(Boolean)));

  let status: string = "no_request";
  if (newlyAddedLabels.length > 0) status = "added";
  else if (alreadyDisplayedLabels.length > 0) status = "already_displayed";
  else if (held.length > 0) status = "held";
  else if (blocked.length > 0) status = "blocked";
  else if (notRecorded.length > 0) status = "not_recorded";

  const guidanceParts: string[] = [
    "Respond briefly (1 short sentence or 1-2 words if simply added).",
    "NEVER ask interpretation questions, NEVER explain or diagnose, and NEVER read numeric measurements aloud unless the student explicitly asks you to read them out.",
  ];
  if (newlyAddedLabels.length > 0) {
    guidanceParts.push(
      `Confirm ONLY that these are now in the Result Panel: ${newlyAddedLabels.join(", ")}.`,
    );
  }
  if (alreadyDisplayedLabels.length > 0 && newlyAddedLabels.length === 0) {
    guidanceParts.push(
      `Inform the student concisely that these are already displayed in the Result Panel: ${alreadyDisplayedLabels.join(", ")}.`,
    );
  }
  if (held.length > 0) {
    guidanceParts.push(
      `These procedures are held pending first-opinion workup steps: ${held.map((h) => h.label).join(", ")}.`,
    );
  }
  if (blocked.length > 0) {
    guidanceParts.push(
      `These belong to a later diagnostic stage and are not yet unlocked: ${blocked.join(", ")}. Tell the student these cannot be performed yet. Do not report findings for them.`,
    );
  }
  if (notRecorded.length > 0 && newlyAddedLabels.length === 0 && alreadyDisplayedLabels.length === 0) {
    guidanceParts.push(
      `State plainly that these are not recorded / unavailable in this case: ${notRecorded.join(", ")}.`,
    );
  }

  return {
    status,
    newly_added_to_panel: newlyAddedLabels,
    already_displayed_in_panel: alreadyDisplayedLabels,
    held_for_workup: held,
    blocked_by_stage: blocked,
    not_recorded: notRecorded,
    instruction: guidanceParts.join(" "),
  };
}
