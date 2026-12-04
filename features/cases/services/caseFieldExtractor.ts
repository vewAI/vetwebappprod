import { generateCaseIntakeJson } from "@/app/api/case-intake/_lib/llm";
import { getCaseSelectedPersonaRoles } from "@/features/cases/utils/casePersonaFields";

export const AI_EXTRACTABLE_CASE_FIELDS = [
  "description",
  "physical_exam_findings",
  "diagnostic_findings",
  "learning_objectives",
  "veterinarian_instructions",
  "nurse_instructions",
  "lab_technician_instructions",
  "history_feedback",
  "owner_background",
  "owner_follow_up",
  "owner_follow_up_feedback",
  "owner_diagnosis",
] as const;

export type AiExtractableCaseField = (typeof AI_EXTRACTABLE_CASE_FIELDS)[number];

const AI_EXTRACTABLE_SET = new Set<string>(AI_EXTRACTABLE_CASE_FIELDS);

export function isAiExtractableCaseField(field: string): field is AiExtractableCaseField {
  return AI_EXTRACTABLE_SET.has(field);
}

/**
 * Detects legacy auto-filled placeholder instruction strings that describe
 * what an educator *should* write instead of containing actual case content.
 */
export function isPlaceholderCaseFieldValue(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return (
    /^List physical exam findings for an? /i.test(trimmed) ||
    /^Provide vital signs and pertinent positive\/negative findings/i.test(trimmed) ||
    /^Share diagnostic results only for investigations/i.test(trimmed) ||
    /^List the diagnostic data that is already available for this case/i.test(trimmed) ||
    /^Role: [^\n]+ \(describe personality, communication style, and concerns\)/i.test(trimmed)
  );
}

function asCleanString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Assembles the fullest available case source text from the edited `details`
 * draft, the saved `cases.details` column, and any saved `case_checkpoints`.
 */
export function resolveBestCaseSourceText(params: {
  caseRow: Record<string, unknown>;
  draftSourceText?: string;
  checkpointPayloads?: Array<Record<string, unknown>>;
}): { sourceText: string; sourceOrigin: string } {
  const { caseRow, draftSourceText, checkpointPayloads } = params;

  const draftClean = typeof draftSourceText === "string" ? draftSourceText.trim() : "";
  const dbDetails = asCleanString(caseRow.details);

  let checkpointDetails = "";
  if (Array.isArray(checkpointPayloads)) {
    for (const payload of checkpointPayloads) {
      const candidate = asCleanString(payload?.details);
      if (candidate.length > checkpointDetails.length) {
        checkpointDetails = candidate;
      }
    }
  }

  let primary = draftClean || dbDetails;
  let sourceOrigin = draftClean ? "current Full Clinical History" : "saved Full Clinical History";

  if (checkpointDetails.length > primary.length) {
    primary = checkpointDetails;
    sourceOrigin = "saved intake checkpoint";
  }

  const parts: string[] = [];
  const title = asCleanString(caseRow.title);
  const species = asCleanString(caseRow.species);
  const condition = asCleanString(caseRow.condition);
  const description = asCleanString(caseRow.description);

  const metaLines = [
    title ? `Title: ${title}` : "",
    species ? `Species: ${species}` : "",
    condition ? `Condition: ${condition}` : "",
  ].filter(Boolean);
  if (metaLines.length > 0) {
    parts.push(`CASE METADATA:\n${metaLines.join("\n")}`);
  }
  if (description && !primary.includes(description.slice(0, 60))) {
    parts.push(`CASE SUMMARY:\n${description}`);
  }
  if (primary) {
    parts.push(`FULL CLINICAL HISTORY / UPLOADED SOURCE DOCUMENT:\n${primary}`);
  }

  // Include existing non-placeholder clinical fields if they add context not in primary
  for (const [label, key] of [
    ["EXISTING PHYSICAL EXAM", "physical_exam_findings"],
    ["EXISTING DIAGNOSTICS", "diagnostic_findings"],
    ["EXISTING OWNER NOTES", "owner_follow_up"],
  ] as const) {
    const val = asCleanString(caseRow[key]);
    if (val && !isPlaceholderCaseFieldValue(val) && !primary.includes(val.slice(0, 60))) {
      parts.push(`${label}:\n${val}`);
    }
  }

  return {
    sourceText: parts.join("\n\n---\n\n").trim(),
    sourceOrigin,
  };
}

export function buildFieldExtractionInstruction(
  field: AiExtractableCaseField,
  selectedRoles?: readonly string[],
): { fieldLabel: string; instructions: string; strictFactOnly: boolean } {
  const hasOwner = !selectedRoles || selectedRoles.length === 0 || selectedRoles.includes("owner");
  const hasNurse = Boolean(selectedRoles?.includes("veterinary-nurse"));
  const hasVet = Boolean(selectedRoles?.includes("veterinarian"));

  switch (field) {
    case "physical_exam_findings":
      return {
        fieldLabel: "Physical Exam Findings (Reference Data)",
        strictFactOnly: true,
        instructions: [
          "Extract ONLY the physical examination findings and vital signs explicitly documented in the source text.",
          "Format as clean, scannable lines: one parameter/system per line using `Label: exact finding with values and units` (e.g., `Temperature: 37.6 °C`, `Heart rate: 36 bpm`, `Respiratory rate: 16 breaths/min`, `Mucous membranes: Pink and moist`, `Respiratory auscultation: ...`).",
          "Include every explicitly documented normal baseline AND abnormal finding verbatim with original units.",
          "For equine cases, keep Digital pulses and Peripheral pulses strictly separate if both appear.",
          "CRITICAL: NEVER invent, guess, or estimate vital signs or findings not stated in the source text. Do NOT include diagnostic/laboratory/imaging tests here. If the source text contains no physical examination findings at all, set found=false.",
        ].join("\n"),
      };

    case "diagnostic_findings":
      return {
        fieldLabel: "Lab & Diagnostic Results (Answer Key)",
        strictFactOnly: true,
        instructions: [
          "Extract ONLY the laboratory, imaging, endoscopy, cytology (e.g. BAL, tracheal wash), microbiology, ECG, or other diagnostic test results explicitly documented in the source text.",
          "Format numeric lab values as a clean Markdown table: `| Test | Analyte | Value | Units | Reference Range | Note |` (leave Reference Range blank unless explicitly given in the source text — never invent reference intervals).",
          "Format imaging, endoscopy, cytology, or narrative test findings as concise bullet points below the table using `- Test / Modality: exact recorded findings`.",
          "Strip out interpretive final-diagnosis labels (e.g. 'consistent with...') so the Result Panel displays raw findings for the student to interpret.",
          "CRITICAL: NEVER invent or fabricate any lab values or test results not stated in the source text. If no diagnostic/lab results exist in the source text, set found=false.",
        ].join("\n"),
      };

    case "veterinarian_instructions":
      return {
        fieldLabel: "Veterinary Tutor Instructions",
        strictFactOnly: false,
        instructions: [
          "Extract and organize all case-specific guidance for the Veterinary Tutor persona from the source document.",
          "Preserve every educator-authored teaching prompt, probing question, clinical reasoning step, differential list to probe, and disclosure boundary present in the source text.",
          hasNurse
            ? "Note that a Veterinary Nurse handles releasing physical exam findings and laboratory/diagnostic results in the Nurse tab, so the tutor should stay calm, objective, and focused purely on guiding student thinking and directing exam/test requests to the nurse."
            : "Note that the tutor should remain calm, objective, and professional, guiding student reasoning and disclosing recorded findings strictly on demand without revealing the diagnosis.",
          "Write clear, structured, directly actionable instructions for the AI tutor (not generic filler).",
        ].join("\n"),
      };

    case "nurse_instructions":
      return {
        fieldLabel: "Veterinary Nurse Case Instructions",
        strictFactOnly: false,
        instructions: [
          "Extract any case-specific procedural, handling, restraint, sample-collection, or reporting notes relevant to the Veterinary Nurse from the source text.",
          "Keep it concise (3-6 bullet points). Remind the nurse to remain neutral, release only requested findings into the Result Panel, and never interpret results or quiz the clinician.",
        ].join("\n"),
      };

    case "lab_technician_instructions":
      return {
        fieldLabel: "Lab Technician Case Instructions",
        strictFactOnly: false,
        instructions: [
          "Extract any laboratory-specific caveats, pending tests, sample quality notes, or turnaround details from the source text for the Lab Technician persona.",
          "Keep it concise (2-5 bullet points) and strictly grounded in the case document.",
        ].join("\n"),
      };

    case "learning_objectives":
      return {
        fieldLabel: "Learning Objectives",
        strictFactOnly: false,
        instructions: [
          "Extract all learning objectives explicitly listed in the source text (verbatim where provided). If none are explicitly listed, derive 4-6 concrete, observable clinical learning objectives directly from the case.",
          "Output ONLY plain lines, ONE objective per line, with NO bullet symbols or numbers at the start of lines.",
        ].join("\n"),
      };

    case "history_feedback":
      return {
        fieldLabel: hasOwner ? "History-Taking Rubric" : "Clinical Reasoning & Assessment Rubric",
        strictFactOnly: false,
        instructions: hasOwner
          ? [
              "Build a concise, case-specific History-Taking Rubric grounded strictly in the facts of the source document.",
              "List the 5-7 key history domains the student must uncover for THIS patient (onset, duration, environment/management, exposure, prior treatments, etc.) and what a thorough student covers in each.",
            ].join("\n")
          : [
              "Build a concise, case-specific Clinical Reasoning & Assessment Rubric for a Veterinary Tutor-led session (NO owner/client communication).",
              "Ground every criterion strictly in the source document: key differentials the student should prioritize, targeted history/physical exam/diagnostic requests they should justify, critical interpretation of abnormal findings, and appropriate management/treatment reasoning.",
              hasVet ? "Align the rubric directly with the tutor's clinical reasoning objectives in the document." : "",
            ]
              .filter(Boolean)
              .join("\n"),
      };

    case "description":
      return {
        fieldLabel: "Learner-Facing Summary",
        strictFactOnly: false,
        instructions: [
          "Write a concise 2-4 sentence learner-facing case summary grounded strictly in the source document.",
          "Include species, signalment, presenting complaint, and clinical setting, WITHOUT spoiling the final diagnosis.",
        ].join("\n"),
      };

    case "owner_background":
      return {
        fieldLabel: "Owner Personality & Context",
        strictFactOnly: false,
        instructions: [
          "Extract the owner's context, observations, management details, concerns, and communication boundaries from the source document.",
          "Stay strictly consistent with the case facts and do not include veterinary jargon, vitals, or diagnoses that a lay owner would not know.",
        ].join("\n"),
      };

    case "owner_follow_up":
      return {
        fieldLabel: "Owner Post-Exam Questions",
        strictFactOnly: false,
        instructions: [
          "Extract or derive 4-6 realistic post-exam talking points and questions the owner would ask about recommended diagnostics, comfort, logistics, and costs, grounded strictly in this case.",
        ].join("\n"),
      };

    case "owner_follow_up_feedback":
      return {
        fieldLabel: "Diagnostic Planning Rubric",
        strictFactOnly: false,
        instructions: [
          "Create a 4-6 point rubric evaluating how well the student prioritized diagnostics, justified test rationale in plain language, and addressed owner concerns/logistics for THIS specific case.",
        ].join("\n"),
      };

    case "owner_diagnosis":
      return {
        fieldLabel: "Owner Diagnosis Reaction",
        strictFactOnly: false,
        instructions: [
          "Describe the owner's realistic reaction and practical follow-up questions (treatment duration, prognosis, home/yard management, monitoring, other animals) grounded strictly in this case.",
        ].join("\n"),
      };
  }
}

export async function extractCaseFieldFromSource(params: {
  field: AiExtractableCaseField;
  caseRow: Record<string, unknown>;
  draftSourceText?: string;
  checkpointPayloads?: Array<Record<string, unknown>>;
  selectedRoles?: readonly string[];
}): Promise<{
  content: string;
  found: boolean;
  sourceOrigin: string;
  note?: string;
}> {
  const { field, caseRow, draftSourceText, checkpointPayloads } = params;
  const effectiveRoles =
    params.selectedRoles && params.selectedRoles.length > 0
      ? params.selectedRoles
      : getCaseSelectedPersonaRoles(caseRow.settings);

  const { sourceText, sourceOrigin } = resolveBestCaseSourceText({
    caseRow,
    draftSourceText,
    checkpointPayloads,
  });

  if (!sourceText) {
    return {
      content: "",
      found: false,
      sourceOrigin,
      note: "Full Clinical History is empty — paste or upload the case text first.",
    };
  }

  const spec = buildFieldExtractionInstruction(field, effectiveRoles);

  const systemPrompt = [
    "You are a precision veterinary clinical case structuring assistant. Return STRICT JSON only.",
    "Your task is to populate ONE specific case editor field using ONLY the educator's uploaded source document / Full Clinical History.",
    "SACRED DATA INTEGRITY RULES:",
    "- NEVER invent, hallucinate, estimate, or alter numeric clinical measurements, vital signs, lab results, reference ranges, drug doses, or patient demographics not explicitly stated in the source text.",
    "- Preserve every clinical nuance, unit, and educator-supplied note faithfully.",
    "- Output plain, clean text (or Markdown table where requested for diagnostic_findings) ready to paste directly into the case form box — no JSON wrapper inside the `content` string, no meta commentary like 'Here is the extracted data:'.",
  ].join("\n");

  const userPrompt = JSON.stringify(
    {
      targetFieldKey: field,
      targetFieldLabel: spec.fieldLabel,
      strictFactOnly: spec.strictFactOnly,
      fieldInstructions: spec.instructions,
      outputSchema: {
        found: "boolean (true if relevant data/context existed in the source to populate this field; false if strictFactOnly=true and no such findings appear in the source)",
        content: "string (clean formatted text ready for the textarea, or empty string if found=false)",
        note: "string (optional short 1-sentence note if something was absent from the source)",
      },
      sourceText: sourceText.slice(0, 60_000),
    },
    null,
    2,
  );

  const parsed = await generateCaseIntakeJson<{
    found?: boolean;
    content?: string;
    note?: string;
  }>({
    systemPrompt,
    userPrompt,
    temperature: spec.strictFactOnly ? 0.1 : 0.2,
    maxOutputTokens: 3000,
  });

  const content = typeof parsed?.content === "string" ? parsed.content.trim() : "";
  const found = typeof parsed?.found === "boolean" ? parsed.found && content.length > 0 : content.length > 0;
  const note = typeof parsed?.note === "string" && parsed.note.trim() ? parsed.note.trim() : undefined;

  return {
    content: found ? content : "",
    found,
    sourceOrigin,
    note,
  };
}
