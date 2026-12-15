/**
 * Stepwise first-opinion veterinary workup guardrail.
 *
 * Prevents students (on Easy/Medium cases) from jumping directly from minimal
 * history/exam straight to invasive, sedated, or referral-level procedures
 * (e.g. tracheal wash, BAL, endoscopy, centesis, CSF tap, biopsy) before
 * checking baseline physical examination and simpler, less-invasive
 * first-opinion investigations (routine haematology/biochemistry, faecal testing,
 * urinalysis), while always allowing:
 * - Immediate release once the student reaches that procedure's stage.
 * - Immediate release in Hard (exam) difficulty.
 * - Explicit student override ("proceed anyway", "go ahead anyway", or clicking
 *   "Release anyway" in the Result Panel).
 */

export type WorkupFindingRef = {
  key?: string;
  label: string;
  source: "physical" | "diagnostic";
};

export type HeldWorkupItem = {
  key: string;
  label: string;
  missingSteps: string[];
  message: string;
};

type InvasiveProcedureDef = {
  key: string;
  label: string;
  stageTitleRe: RegExp;
  itemLabelRe: RegExp;
};

const INVASIVE_PROCEDURES: InvasiveProcedureDef[] = [
  {
    key: "tracheal_wash",
    label: "Tracheal wash",
    stageTitleRe: /\b(?:trach(?:eal)?\s+(?:wash|aspirate)|transtracheal|\btta\b|\bttw\b)\b/i,
    itemLabelRe: /\b(?:trach(?:eal)?\s+(?:wash|aspirate)|transtracheal|\btta\b|\bttw\b)\b/i,
  },
  {
    key: "bal",
    label: "Bronchoalveolar lavage (BAL)",
    stageTitleRe: /\b(?:broncho\s*-?\s*alveolar\s+lavage|\bbal\b|\bbalf\b)\b/i,
    itemLabelRe: /\b(?:broncho\s*-?\s*alveolar\s+lavage|\bbal\b|\bbalf\b)\b/i,
  },
  {
    key: "endoscopy",
    label: "Endoscopy",
    stageTitleRe: /\b(?:(?:endoscop|bronchoscop|tracheoscop|gastroscop|rhinoscop|laryngoscop)\w*|guttural\s+pouch(?:es)?)\b/i,
    itemLabelRe: /\b(?:(?:endoscop|bronchoscop|tracheoscop|gastroscop|rhinoscop|laryngoscop)\w*|guttural\s+pouch(?:es)?)\b/i,
  },
  {
    key: "peritoneal_fluid",
    label: "Abdominocentesis / peritoneal fluid",
    stageTitleRe: /\b(?:abdominocentesis|peritoneal\s+fluid|belly\s+tap)\b/i,
    itemLabelRe: /\b(?:abdominocentesis|peritoneal)\b/i,
  },
  {
    key: "pleural_fluid",
    label: "Thoracocentesis / pleural fluid",
    stageTitleRe: /\b(?:thoracocentesis|pleural\s+fluid|chest\s+tap)\b/i,
    itemLabelRe: /\b(?:thoracocentesis|pleural)\b/i,
  },
  {
    key: "synovial_fluid",
    label: "Arthrocentesis / synovial fluid",
    stageTitleRe: /\b(?:arthrocentesis|synovial\s+fluid|joint\s+tap)\b/i,
    itemLabelRe: /\b(?:arthrocentesis|synovial)\b/i,
  },
  {
    key: "csf",
    label: "CSF tap / cerebrospinal fluid",
    stageTitleRe: /\b(?:csf|cerebrospinal)\b/i,
    itemLabelRe: /\b(?:csf|cerebrospinal)\b/i,
  },
];

const FIRST_OPINION_BLOOD_RE =
  /\b(?:cbc|complete\s+blood\s+count|ha?ematology|ha?emogram|biochem(?:istry)?|chemistry|blood\s*(?:work|test|panel)|wbc|rbc|pcv|hct|ha?emoglobin|neutrophil|lymphocyte|eosinophil|platelet|fibrinogen|saa|serum\s+amyloid|total\s+protein|albumin|globulin|urea|bun|creatinine|glucose|lactate|ck|ast|ggt|gldh|alp|alt|bilirubin|electrolyte|sodium|potassium|chloride|calcium)\b/i;

const FIRST_OPINION_FAECAL_RE =
  /\b(?:fa?ecal\s+(?:worm\s+)?egg|fwec|fec\b|worm\s+count|egg\s+count|mcmaster|flotation|baermann|lungworm\s+larv|parasitolog)\b/i;

const FIRST_OPINION_URINE_RE = /\b(?:urinalysis|urine|usg|specific\s+gravity)\b/i;

export function hasExplicitWorkupOverridePhrase(userText: string): boolean {
  const t = String(userText || "");
  return /\b(?:proceed\s+anyway|go\s+ahead\s+(?:anyway|with\s+it|straight\s+away)|do\s+(?:it|that|them)\s+anyway|run\s+(?:it|that|them)\s+anyway|release\s+(?:it|that|them)?\s*anyway|skip\s+(?:ahead|the\s+earlier|straight)|override|yes[,.\s]+(?:please\s+)?(?:proceed|go\s+ahead|confirm|do\s+the\s+(?:trach|bal|endoscop))|i\s+confirm|still\s+want\s+(?:the|to\s+(?:do|run|perform)))\b/i.test(
    t,
  );
}

export function classifyInvasiveProcedure(label: string): InvasiveProcedureDef | null {
  for (const def of INVASIVE_PROCEDURES) {
    if (def.itemLabelRe.test(label)) return def;
  }
  return null;
}

function summarizeObtainedWorkup(findings: readonly WorkupFindingRef[]) {
  let physCount = 0;
  let hasBlood = false;
  let hasFaecal = false;
  let hasUrine = false;

  for (const f of findings) {
    if (f.source === "physical") {
      physCount += 1;
    } else if (f.source === "diagnostic") {
      const lbl = f.label || "";
      if (classifyInvasiveProcedure(lbl)) continue;
      if (FIRST_OPINION_BLOOD_RE.test(lbl)) hasBlood = true;
      if (FIRST_OPINION_FAECAL_RE.test(lbl)) hasFaecal = true;
      if (FIRST_OPINION_URINE_RE.test(lbl)) hasUrine = true;
    }
  }

  return {
    physCount,
    hasBlood,
    hasFaecal,
    hasUrine,
    hasAnyFirstOpinionDiag: hasBlood || hasFaecal || hasUrine,
  };
}

/**
 * Separates diagnostic items that are safe to release immediately from invasive/advanced
 * procedures requested prematurely before baseline first-opinion steps.
 */
export function partitionPrematureInvasiveFindings<
  T extends { key: string; label: string; value: string; source: "physical" | "diagnostic"; category?: string },
>(params: {
  items: T[];
  alreadyRevealed: readonly WorkupFindingRef[];
  currentStageIndex: number;
  currentStageTitle: string;
  allStageTitles: readonly string[];
  caseSourceText: string;
  difficulty?: string | null;
  latestUserText: string;
  overriddenKeys?: readonly string[];
}): {
  releasedItems: T[];
  heldItems: HeldWorkupItem[];
} {
  const {
    items,
    alreadyRevealed,
    currentStageIndex,
    currentStageTitle,
    allStageTitles,
    caseSourceText,
    difficulty,
    latestUserText,
    overriddenKeys = [],
  } = params;

  const diff = String(difficulty ?? "Medium").trim().toLowerCase();
  if (diff === "hard" || hasExplicitWorkupOverridePhrase(latestUserText)) {
    return { releasedItems: items, heldItems: [] };
  }

  const overrideSet = new Set(overriddenKeys.map((k) => k.trim().toLowerCase()));

  // Include non-invasive items being released in this very same request (e.g. student
  // asked for physical exam + haematology + tracheal wash in one go -> check what's present).
  // A row such as "Observation" belongs to its procedure just like its images.
  const procedureFor = (item: T) =>
    classifyInvasiveProcedure(item.category ?? "") ?? classifyInvasiveProcedure(item.label);
  const nonInvasiveInBatch: WorkupFindingRef[] = items.filter(
    (it) => it.source === "physical" || !procedureFor(it),
  );
  const progress = summarizeObtainedWorkup([...alreadyRevealed, ...nonInvasiveInBatch]);

  const caseHasBlood =
    FIRST_OPINION_BLOOD_RE.test(caseSourceText) ||
    allStageTitles.some((t) => FIRST_OPINION_BLOOD_RE.test(t));
  const caseHasFaecal =
    FIRST_OPINION_FAECAL_RE.test(caseSourceText) ||
    allStageTitles.some((t) => FIRST_OPINION_FAECAL_RE.test(t));
  const caseHasUrine =
    FIRST_OPINION_URINE_RE.test(caseSourceText) ||
    allStageTitles.some((t) => FIRST_OPINION_URINE_RE.test(t));

  const releasedItems: T[] = [];
  const heldItems: HeldWorkupItem[] = [];
  const seenHeld = new Set<string>();

  for (const item of items) {
    if (item.source !== "diagnostic") {
      releasedItems.push(item);
      continue;
    }

    const invasive = procedureFor(item);
    if (!invasive) {
      releasedItems.push(item);
      continue;
    }

    // Already released earlier or explicitly overridden by the student
    if (
      overrideSet.has(invasive.key) ||
      overrideSet.has(item.key.toLowerCase()) ||
      alreadyRevealed.some((r) => r.key && r.key === item.key)
    ) {
      releasedItems.push(item);
      continue;
    }

    // Check if the current stage (or an earlier visited stage) explicitly covers this procedure
    const matchedStageIdx = allStageTitles.findIndex((t) => invasive.stageTitleRe.test(t));
    if (
      invasive.stageTitleRe.test(currentStageTitle) ||
      (matchedStageIdx !== -1 && currentStageIndex >= matchedStageIdx)
    ) {
      releasedItems.push(item);
      continue;
    }

    // Determine which earlier, less-invasive first-opinion steps are still missing
    const missingSteps: string[] = [];
    if (progress.physCount === 0) {
      missingSteps.push("Physical examination");
    }

    // Look at earlier stages before this invasive procedure (or general case baseline tests)
    const relevantEarlierTitles =
      matchedStageIdx > 0
        ? allStageTitles.slice(0, matchedStageIdx)
        : allStageTitles.slice(0, Math.max(0, currentStageIndex + 1));

    const earlierHasBlood =
      relevantEarlierTitles.some((t) => FIRST_OPINION_BLOOD_RE.test(t)) ||
      (matchedStageIdx === -1 && caseHasBlood);
    const earlierHasFaecal =
      relevantEarlierTitles.some((t) => FIRST_OPINION_FAECAL_RE.test(t)) ||
      (matchedStageIdx === -1 && caseHasFaecal);
    const earlierHasUrine =
      relevantEarlierTitles.some((t) => FIRST_OPINION_URINE_RE.test(t)) ||
      (matchedStageIdx === -1 && caseHasUrine);

    if (earlierHasBlood && !progress.hasBlood) {
      missingSteps.push("Haematology / biochemistry");
    }
    if (earlierHasFaecal && !progress.hasFaecal) {
      const hasBaermann = /\bbaermann\b/i.test(relevantEarlierTitles.join(" ") + " " + caseSourceText);
      const hasFwec = /\b(?:fwec|fec\b|fa?ecal\s+(?:worm\s+)?egg)\b/i.test(
        relevantEarlierTitles.join(" ") + " " + caseSourceText,
      );
      if (hasFwec && hasBaermann) {
        missingSteps.push("Faecal worm egg count / Baermann test");
      } else if (hasBaermann) {
        missingSteps.push("Baermann test");
      } else {
        missingSteps.push("Faecal worm egg count (FWEC)");
      }
    }
    if (earlierHasUrine && !progress.hasUrine && !earlierHasBlood && !earlierHasFaecal) {
      missingSteps.push("Urinalysis");
    }

    // Also hold if the case has a dedicated later stage for this invasive test AND basic
    // screening isn't done yet, even if stage titles were generic
    if (missingSteps.length === 0 && !progress.hasAnyFirstOpinionDiag && matchedStageIdx > currentStageIndex) {
      missingSteps.push("Initial less-invasive first-opinion investigations");
    }

    if (missingSteps.length === 0) {
      releasedItems.push(item);
      continue;
    }

    if (!seenHeld.has(invasive.key)) {
      seenHeld.add(invasive.key);
      heldItems.push({
        key: invasive.key,
        label: item.category && classifyInvasiveProcedure(item.category) ? invasive.label : item.label,
        missingSteps,
        message: `Consider less-invasive first-opinion steps first: ${missingSteps.join(", ")}.`,
      });
    }
  }

  return { releasedItems, heldItems };
}

/**
 * Formats a compact objective `[WORKUP PROGRESS]` snapshot injected into Tutor
 * and Nurse context replay so both personas accurately know what the student
 * has and has NOT completed yet before allowing invasive/advanced procedures.
 */
export function buildWorkupProgressContext(params: {
  revealedFindings: readonly WorkupFindingRef[];
  currentStageIndex?: number;
  allStageTitles?: readonly string[];
}): string {
  const { revealedFindings, currentStageIndex, allStageTitles = [] } = params;
  const p = summarizeObtainedWorkup(revealedFindings);

  const lines: string[] = ["[WORKUP PROGRESS — objective summary of steps completed so far:]"];
  if (allStageTitles.length > 0 && typeof currentStageIndex === "number" && allStageTitles[currentStageIndex]) {
    lines.push(
      `- Current stage: ${currentStageIndex + 1}/${allStageTitles.length} ("${allStageTitles[currentStageIndex]}")`,
    );
    const upcoming = allStageTitles.slice(currentStageIndex + 1).filter(Boolean);
    if (upcoming.length > 0) {
      lines.push(
        `- Upcoming later stages (INTERNAL ONLY — do NOT mention, preview, or recommend these stages or their tests until reached): ${upcoming.join(" -> ")}`,
      );
    }
  }

  lines.push(
    p.physCount > 0
      ? `- Physical examination findings obtained: ${p.physCount}`
      : "- Physical examination findings obtained: NONE yet (student has NOT completed physical exam).",
  );

  const obtainedBasic: string[] = [];
  if (p.hasBlood) obtainedBasic.push("haematology/biochemistry");
  if (p.hasFaecal) obtainedBasic.push("faecal testing / parasitology");
  if (p.hasUrine) obtainedBasic.push("urinalysis");
  lines.push(
    obtainedBasic.length > 0
      ? `- First-opinion minimally invasive diagnostics obtained: ${obtainedBasic.join(", ")}.`
      : "- First-opinion minimally invasive diagnostics obtained: NONE yet (no routine bloodwork/haematology/biochemistry or faecal tests obtained yet).",
  );

  const missingBasics: string[] = [];
  if (p.physCount === 0) missingBasics.push("physical examination");
  if (!p.hasBlood && (allStageTitles.length === 0 || allStageTitles.some((t) => FIRST_OPINION_BLOOD_RE.test(t)))) {
    missingBasics.push("haematology/biochemistry");
  }
  if (!p.hasFaecal && allStageTitles.some((t) => FIRST_OPINION_FAECAL_RE.test(t))) {
    missingBasics.push("faecal worm egg count / Baermann test");
  }
  if (missingBasics.length > 0) {
    lines.push(
      `- Missing baseline steps before any invasive/advanced procedure (ONLY mention if the student proposes one prematurely — never name unrequested procedures yourself): ${missingBasics.join(", ")}.`,
    );
  }

  return lines.join("\n");
}
