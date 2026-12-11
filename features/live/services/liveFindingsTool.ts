import {
  isGenericSingleFindingBlock,
  normalizeStructuredFindings,
  slugifyFindingId,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";
import type { StageDataPermissions } from "@/features/stages/utils/stageDataPermissions";
import { classifyFindingPanel } from "../utils/resultPanelGrouping";

export const RELEASE_FINDINGS_TOOL_NAME = "release_findings";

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
  return roleKey === "veterinary-nurse" || roleKey === "lab-technician";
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
}): LiveToolBundle[] | undefined {
  const { personaRoleKey, stagePermissions } = params;
  if (!isClinicalStaffRole(personaRoleKey)) return undefined;
  if (!stagePermissions.allowPhysical && !stagePermissions.allowDiagnostics) return undefined;

  const cleanBlocks = normalizeStructuredFindings(params.structuredFindings ?? []);
  const hasStructured =
    stagePermissions.allowDiagnostics &&
    cleanBlocks.length > 0 &&
    !isGenericSingleFindingBlock(cleanBlocks);

  const properties: Record<string, OpenApiSchema> = {};
  const descParts: string[] = [
    "Release explicitly requested clinical examination parameters or diagnostic/laboratory test reports to the student's Result Panel.",
    "Call this tool BEFORE confirming aloud whenever the student asks for any exam measurement, vital sign, or lab/diagnostic test, or asks you to check/update the Result Panel.",
    "Pass ONLY the exact items the student explicitly requested in this turn — NEVER bundle unrequested tests and NEVER include deferred, optional, or not-yet-indicated tests (such as radiography when only biochemistry was requested).",
  ];

  if (hasStructured) {
    const blockIds = cleanBlocks.map((b) => b.id);
    const catalog = cleanBlocks.map((b) => `${b.id} (${b.title})`).join(", ");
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
    properties.diagnostic_tests = {
      type: "ARRAY",
      description:
        "Specific diagnostic or laboratory test names requested by the student (e.g. 'haematology', 'biochemistry', 'FWEC', 'Baermann', 'tracheal wash', 'BAL', 'urinalysis', 'radiography'). Leave empty if none requested.",
      items: { type: "STRING" },
    };
  }

  if (stagePermissions.allowPhysical) {
    properties.physical_parameters = {
      type: "ARRAY",
      description:
        "Specific physical examination parameters or vitals requested by the student (e.g. 'heart rate', 'respiratory rate', 'rectal temperature', 'respiratory auscultation', 'rebreathing bag', 'mucous membranes', 'digital pulses', 'lymph nodes'). Leave empty if none requested.",
      items: { type: "STRING" },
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
  );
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
    if (!textParts.some((p) => p.toLowerCase() === pp.toLowerCase())) {
      textParts.push(pp);
    }
  }

  const combined = textParts.join(", ").trim();
  const hasAnyRequest = parsed.reportIds.length > 0 || combined.length > 0;

  return {
    requestedReportIds: parsed.reportIds,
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
      const panelTitle =
        it.panelTitle?.trim() ||
        classifyFindingPanel({
          label: it.label,
          source: it.source,
          category: it.category,
        }).title;
      const key = panelTitle.toLowerCase();
      if (panelTitle && !seenDiag.has(key)) {
        seenDiag.add(key);
        diagnosticPanels.push(panelTitle);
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
      `These belong to a later diagnostic stage and are not yet unlocked: ${blocked.join(", ")}.`,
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
