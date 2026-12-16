/**
 * Pure client-safe helpers for:
 *  1) Checking whether a stage expects the student to collect results from the
 *     Nurse / Lab Tech before the Veterinary Tutor proposes clicking Next Stage.
 *  2) Passing exam parameters / diagnostic tests already discussed with the
 *     Veterinary Tutor directly to the Nurse when the student manually switches
 *     to the Nurse tab (without needing to repeat the request).
 */

import type { Message } from "@/features/chat/models/chat";
import type { Stage } from "@/features/stages/types";
import { fwecStageDelay, namesFwec, resolveStageDataPermissions } from "@/features/stages/utils/stageDataPermissions";
import { resolveLiveStageType } from "./normalizeStageType";
import type { HeldWorkupItem } from "./clinicalWorkupGuard";
import { classifyFindingPanel } from "./resultPanelGrouping";

function isVeterinarianRoleKey(roleKey?: string | null): boolean {
  return Boolean(roleKey && (roleKey === "veterinarian" || roleKey.startsWith("veterinarian-")));
}

const SPECIFIC_TEST_STAGE_RE =
  /\b(?:exam(?:ination)?|physical|vital\s+signs?|auscultat|ha?ematology|cbc\b|biochemistry|blood\s*(?:work|test|results?)|investigat|diagnostic|lab(?:oratory)?|fa?ecal\s+(?:worm\s+)?egg|fwec\b|fec\b|baermann|trach(?:eal)?\s+(?:wash|aspirate)|bronchoalveolar\s+lavage|\bbal\b|endoscop|radiograph|x\s*-?\s*ray|ultrasound|urinalysis|blood\s+gas|cytology|coagulation|ecg\b|ekg\b|pcr\b|culture|biopsy|abdominocentesis|thoracocentesis|arthrocentesis|centesis)\b/i;

const PURE_DISCUSSION_STAGE_RE =
  /\b(?:immunology|host[–-]parasite|case\s+summary|summary|follow[–-]?up|wrap[–-]?up|debrief|reflection|treatment\s+plan|management\s+plan|client\s+communication|owner\s+communication|discharge|prognosis|biosecurity|prevention|prophylaxis|differentials?\s+only|discussion\s+only|review\s+and\s+follow)\b/i;

/**
 * Returns true when the current stage expects the student to retrieve at least
 * one physical exam or diagnostic result from the Nurse / Lab Tech before the
 * Veterinary Tutor should recommend moving to Next Stage.
 *
 * Pure conceptual/summary stages (e.g. "Host–parasite immunology", "Case summary
 * and follow-up", treatment orders, owner communication) return false so the
 * tutor can still propose advancing once discussion points are covered.
 */
export function doesStageExpectNurseResults(params: {
  stageTitle?: string | null;
  stageDescription?: string | null;
  stageType?: string | null;
  allowPhysical: boolean;
  allowDiagnostics: boolean;
  hasClinicalDataTeam: boolean;
}): boolean {
  if (!params.hasClinicalDataTeam) return false;
  if (!params.allowPhysical && !params.allowDiagnostics) return false;

  const st = String(params.stageType ?? "").trim().toLowerCase();
  if (st === "communication" || st === "recheck_transition" || st === "treatment") {
    return false;
  }

  const title = String(params.stageTitle ?? "").trim();
  const hasExplicitTestInTitle = SPECIFIC_TEST_STAGE_RE.test(title);
  if (PURE_DISCUSSION_STAGE_RE.test(title) && !hasExplicitTestInTitle) {
    return false;
  }

  // History-only stages only expect nurse results if the title explicitly pairs
  // history with examination (e.g. "History and examination").
  if (st === "history" && !hasExplicitTestInTitle) {
    return false;
  }

  return true;
}

/**
 * Checks whether the student has already received relevant results from the
 * nurse during the current stage.
 */
export function hasReceivedStageResultsFromNurse(params: {
  revealedFindings: ReadonlyArray<{ source: "physical" | "diagnostic"; stageIndex?: number }>;
  currentStageIndex: number;
  allowPhysical: boolean;
  allowDiagnostics: boolean;
  stageTitle?: string | null;
}): boolean {
  const inThisStage = params.revealedFindings.filter(
    (f) => f.stageIndex === params.currentStageIndex,
  );
  if (inThisStage.length === 0) return false;

  // On an exam-only stage, any physical exam finding obtained in this stage satisfies the gate.
  if (params.allowPhysical && !params.allowDiagnostics) {
    return inThisStage.some((f) => f.source === "physical");
  }

  // On a diagnostic/lab stage (e.g. "Initial investigations", "FWEC", "Baermann",
  // "Tracheal wash", "BAL"), prefer seeing at least one diagnostic result in this
  // stage unless the stage title itself is purely an examination stage.
  const title = String(params.stageTitle ?? "");
  const isExamTitled = /\b(?:exam(?:ination)?|physical|vital\s+signs?)\b/i.test(title);
  const isDiagTitled =
    /\b(?:investigat|ha?ematology|cbc\b|biochemistry|blood|fa?ecal|fwec|baermann|trach(?:eal)?\s+wash|bronchoalveolar|\bbal\b|endoscop|radiograph|ultrasound|urinalysis|lab|diagnostic|cytology|pcr|culture|biopsy)\b/i.test(
      title,
    );

  if (params.allowDiagnostics && isDiagTitled && !isExamTitled) {
    return inThisStage.some((f) => f.source === "diagnostic");
  }

  return inThisStage.length > 0;
}

const NEGATED_OR_DEFERRED_CLAUSE_RE =
  /^(?:not\s+(?!only\b))|\b(?:don'?t|do\s+not|wouldn'?t|would\s+not|shouldn'?t|should\s+not|won'?t|will\s+not|isn'?t|aren'?t|is\s+not|are\s+not|let'?s\s+not\b|not\s+(?:yet|now|at\s+this\s+stage|right\s+now|just\s+yet|do(?:ing)?|run(?:ning)?|order(?:ing)?|perform(?:ing|ed)?|need(?:ed)?|indicated|necessary|required|request(?:ing|ed)?)|no\s+need\s+(?:for|to)|no\s+(?:radiograph\w*|x\s*-?\s*rays?|ultrasound\w*|endoscop\w*|bal\b|trach(?:eal)?\s+wash)|hold(?:ing)?\s+off(?:\s+on)?|skip(?:ping)?|avoid(?:ing)?|omit(?:ting)?|exclud(?:e|ing)|leave\s+[^.,;!?]{1,40}\s+(?:for\s+now|for\s+later|out)|defer(?:red|ring)?|delay(?:ed|ing)?|postpon(?:e|ed|ing)|wait(?:ing)?\s+(?:on|before|until)|can\s+wait|is\s+optional|are\s+optional|later\s+(?:we\s+(?:could|might|can)|on)|rather\s+than|instead\s+of|without\s+(?:doing|running|needing|radiograph\w*|x\s*-?\s*rays?)|before\s+(?:we\s+)?(?:jump(?:ing)?\s+to|do(?:ing)?|run(?:ning)?|consider(?:ing)?|perform(?:ing)?)|rule\s+out\s+with|if\s+(?:needed|indicated|inconclusive|necessary|required|those\s+(?:are|come\s+back)|that\s+(?:is|comes\s+back))|down\s+the\s+line|second[\s-]line|in\s+the\s+next\s+stage|at\s+a\s+later\s+stage|for\s+later|save\s+(?:that|those|it|them)\s+for\s+later|reserve\s+(?:that|those|it|them)\s+for|subsequently|eventually)\b|\b(?:might|may|could)\s+(?:also\s+)?(?:consider|think\s+about|do|run|perform|order)\b[^.,;!?]*\b(?:later|next|after(?:wards?)?|depending\s+on|if\s+)\b/i;

const DEFINITIONAL_QUESTION_RE =
  /^(?:why\s+(?:would|do|does|is|are)|how\s+(?:does|do|is|are)|what\s+(?:is|are)\s+(?:a|an)\s+|what\s+about\b|should\s+we\s+(?:do|run|consider|order|perform|get)\b|do\s+we\s+need\b|is\s+(?:a\s+|an\s+|the\s+)?[\w\s-]{2,40}\s+(?:indicated|needed|necessary|useful|helpful)\b|are\s+[\w\s-]{2,40}\s+(?:indicated|needed|necessary|useful|helpful)\b|would\s+(?:a\s+|an\s+|the\s+|any\s+)?[\w\s-]{2,40}\s+(?:help|be\s+(?:useful|helpful|needed|indicated|worthwhile))\b|explain\s+(?:what|how)|tell\s+me\s+about\s+the\s+(?:mechanism|life\s+cycle|pathophysiology|immunology))\b/i;

const SHORT_AGREEMENT_RE =
  /^(?:(?:yes|yeah|yep|yup|ok|okay|sure|great|perfect|good|good\s+idea|sounds\s+good|agreed|let'?s\s+do\s+(?:that|those|it|them)|will\s+do|i'?ll\s+(?:ask|check|go\s+ask|request)(?:\s+(?:the\s+nurse|her|him|sarah))?(?:\s+(?:for\s+)?(?:that|those|them|it))?|thanks?|thank\s+you|right|fine|alright|please)[\s.,!?]*)+$/i;

export function stripNegatedClauses(rawText: string): string {
  // Split into clauses on sentence punctuation and contrast/deferral conjunctions
  const clauses = rawText
    .replace(/\b(rather\s+than|instead\s+of|as\s+opposed\s+to)\b[^.,;!?]*/gi, " ")
    .replace(/\bbefore\s+(?:we\s+)?(?:jump(?:ing)?\s+to|do(?:ing)?|run(?:ning)?|perform(?:ing)?|order(?:ing)?)\b[^.,;!?]*/gi, " ")
    .split(/(?:[.!?;]+|\s*,\s*(?=(?:but|however|not|don'?t|(?:we|i)\s+(?:don'?t|do\s+not|won'?t|will\s+not|shouldn'?t|should\s+not|wouldn'?t|would\s+not|might|may|could)|no\s+(?:need|radiograph\w*|x\s*-?\s*rays?|ultrasound\w*|endoscop\w*|bal\b|trach(?:eal)?\s+wash)|though|although|skip|hold\s+off|wait|except|maybe|perhaps|or\s+(?:later|maybe))\b)|\s+\bbut\b\s+)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const kept: string[] = [];
  for (const clause of clauses) {
    if (NEGATED_OR_DEFERRED_CLAUSE_RE.test(clause)) continue;
    if (DEFINITIONAL_QUESTION_RE.test(clause)) continue;
    kept.push(clause);
  }
  return kept.join(", ").trim();
}

/** Only a current, affirmative tutor invitation should point students at the Nurse tab. */
export function nurseInvitationId(messages: readonly Message[], stageIndex: number): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.stageIndex !== stageIndex || m.role !== "assistant") continue;
    if (!isVeterinarianRoleKey(m.personaRoleKey) && !/^professor(?:-|$)/.test(m.personaRoleKey ?? "")) return null;
    const invited = m.content.split(/[.!?;\n]+/).some(sentence => {
      if (/\b(?:don['’]?t|not|before|later|once you|when you have|next stage|no need|shouldn['’]?t|avoid|wait|already)\b/i.test(sentence)) return false;
      return /\b(?:click(?: on)?|tap(?: on)?|select|switch to|go (?:over )?to|head (?:over )?to|visit|speak (?:with|to)|ask|check with|see|open)\s+(?:the |our |your )?(?:veterinary )?nurse\b/i.test(sentence) ||
        /\b(?:collect|get|obtain|request|pick up|check|fetch)\b.{0,85}\b(?:from|with|via)\s+(?:the |our |your )?nurse\b/i.test(sentence);
    });
    return invited ? m.id : null;
  }
  return null;
}

function extractNurseDirectiveFromTutorReply(tutorText: string): string {
  if (!tutorText || typeof tutorText !== "string") return "";
  // Only pull an explicit positive handoff clause ("ask the nurse for ...",
  // "click the nurse (icon/tab) to pick up / collect ...", "request ... from the nurse").
  const match =
    tutorText.match(
      /\b(?:ask|click(?:\s+on)?|switch\s+to)\s+(?:the\s+)?nurse(?:\s+(?:icon|tab|button|avatar))?(?:\s+(?:to\s+(?:pick\s+up|collect|get|obtain|request|run|check|provide|give\s+you)|to|for))?\s+(?:for\s+|the\s+)?([^.!?]{3,220})/i,
    ) ??
    tutorText.match(
      /\b(?:request|collect|pick\s+up|get|obtain|check)\s+(?:the\s+)?([^.!?]{3,200}?)\s+(?:from|with)\s+(?:the\s+)?nurse\b/i,
    );
  if (!match?.[1]) return "";
  const candidate = match[1]
    .replace(/\b(?:and\s+then|then\s+(?:return|come\s+back|tell|let|we'?ll)|so\s+we\s+can|together\b|all\s+at\s+once\b)\b.*$/i, "")
    .replace(/\bresults?\s*$/i, "")
    .trim();
  if (
    !candidate ||
    /^(?:those|them|that|these|it|all\s+of\s+(?:those|them|these)|the\s+agreed|the\s+planned|your|our)?\s*(?:results?|findings?|tests?|values?|parameters?|checks?)?$/i.test(
      candidate,
    )
  ) {
    return "";
  }
  return stripNegatedClauses(candidate);
}

/**
 * Extracts a clean, non-negated query of tests / exam parameters that the
 * student recently discussed with the Veterinary Tutor in the current stage
 * and has NOT yet handed over to the Nurse.
 */
export function extractPendingVetRequestQuery(params: {
  messages: ReadonlyArray<Message>;
  currentStageIndex: number;
  alreadyHandedOverIds: ReadonlySet<string>;
}): { query: string; consumedMessageIds: string[] } {
  const { messages, currentStageIndex, alreadyHandedOverIds } = params;
  const stageMsgs = messages.filter(
    (m) =>
      m.stageIndex === currentStageIndex &&
      typeof m.content === "string" &&
      m.content.trim().length > 0 &&
      !m.content.startsWith("[SYS_TRIGGER]") &&
      !m.content.startsWith("[HANDOFF]"),
  );

  // Only inspect VET messages AFTER the student's most recent message to clinical staff
  // in this stage, so older pre-visit VET discussion isn't re-forwarded endlessly.
  let startIdx = 0;
  for (let i = stageMsgs.length - 1; i >= 0; i--) {
    const m = stageMsgs[i];
    const rk = String(m.personaRoleKey ?? "");
    if (m.role === "user" && (rk === "veterinary-nurse" || rk === "lab-technician")) {
      startIdx = i + 1;
      break;
    }
  }

  const recentSlice = stageMsgs.slice(startIdx);
  const consumedMessageIds: string[] = [];
  const cleanedUserParts: string[] = [];
  let sawShortAgreement = false;
  let lastVetAssistantBeforeAgreement = "";

  for (let i = 0; i < recentSlice.length; i++) {
    const m = recentSlice[i];
    if (m.role !== "user" || !isVeterinarianRoleKey(m.personaRoleKey)) continue;
    if (alreadyHandedOverIds.has(m.id)) continue;
    consumedMessageIds.push(m.id);

    const text = m.content.trim();
    if (SHORT_AGREEMENT_RE.test(text)) {
      sawShortAgreement = true;
      for (let j = i - 1; j >= 0; j--) {
        const prev = recentSlice[j];
        if (prev.role !== "user" && isVeterinarianRoleKey(prev.personaRoleKey)) {
          lastVetAssistantBeforeAgreement = prev.content.trim();
          break;
        }
      }
      continue;
    }

    const cleaned = stripNegatedClauses(text);
    if (cleaned) cleanedUserParts.push(cleaned);
  }

  // If the student only gave a short confirmation ("Yes, let's do that") after
  // Dr. Aaron explicitly asked them to request a named test from the nurse,
  // carry that directive forward too. Also, in the 4-step workflow where Dr. Aaron
  // recommends a missing test and summarizes the full agreed list in his final single
  // handoff turn right before the student clicks Nurse, merge any extra named tests
  // from that summary directive (without re-forwarding already-consumed turns).
  if (consumedMessageIds.length > 0) {
    if (cleanedUserParts.length === 0 && sawShortAgreement && lastVetAssistantBeforeAgreement) {
      const directive = extractNurseDirectiveFromTutorReply(lastVetAssistantBeforeAgreement);
      if (directive) {
        cleanedUserParts.push(directive);
      }
    } else {
      let lastVetAssistant = "";
      for (let i = recentSlice.length - 1; i >= 0; i--) {
        const m = recentSlice[i];
        if (m.role !== "user" && isVeterinarianRoleKey(m.personaRoleKey)) {
          lastVetAssistant = m.content.trim();
          break;
        }
      }
      if (lastVetAssistant) {
        const directive = extractNurseDirectiveFromTutorReply(lastVetAssistant);
        if (directive) {
          const existingNorm = cleanedUserParts.join(" ").toLowerCase().replace(/\s+/g, " ");
          const directiveNorm = directive.toLowerCase().replace(/\s+/g, " ");
          if (directiveNorm && !existingNorm.includes(directiveNorm)) {
            cleanedUserParts.push(directive);
          }
        }
      }
    }
  }

  return {
    query: cleanedUserParts.join(", ").slice(-1000).trim(),
    consumedMessageIds,
  };
}

const DEFERRED_DIAGNOSTIC_TEST_PATTERNS: ReadonlyArray<{
  id: string;
  label: string;
  re: RegExp;
  revealedRe: RegExp;
}> = [
  {
    id: "haematology",
    label: "haematology",
    re: /\b(?:ha?ematolog\w*|cbc\b|complete\s+blood\s+count|full\s+blood\s+count|blood\s+count)\b/i,
    revealedRe: /\b(?:ha?ematolog|wbc|rbc|pcv|neutrophil|lymphocyte|platelet)\b/i,
  },
  {
    id: "biochemistry",
    label: "biochemistry",
    re: /\b(?:biochem\w*|serum\s+chem\w*|chemistry\s+panel|biochemical\s+profile|liver\s+(?:enzymes?|panel)|renal\s+panel)\b/i,
    revealedRe: /\b(?:biochem|ast|ggt|albumin|globulin|total\s+protein|urea|bun|creatinine|glucose)\b/i,
  },
  {
    id: "fwec",
    label: "faecal worm egg count (FWEC)",
    re: /\b(?:fa?ecal\s+(?:worm\s+|warm(?:\s+up)?\s+)?egg\s+count|worm\s+egg\s+count|fwec\b|fweck\b|fec\b|strongyle\s+egg)\b/i,
    revealedRe: /\b(?:fa?ecal\s+(?:worm\s+)?egg|fwec|epg)\b/i,
  },
  {
    id: "baermann",
    label: "Baermann test",
    re: /\b(?:ba?ermann|bear\s+man(?:n)?\s+test)\b/i,
    revealedRe: /\bba?ermann\b/i,
  },
  {
    id: "tracheal_wash",
    label: "tracheal wash",
    re: /\b(?:trach(?:eal)?\s+(?:wash|aspirate)|ttw\b)\b/i,
    revealedRe: /\btrach(?:eal)?\s+(?:wash|aspirate)\b/i,
  },
  {
    id: "bal",
    label: "bronchoalveolar lavage (BAL)",
    re: /\b(?:broncho[\s-]*alveol\w*\s+lavage|\bbal\b|\bbalf\b)\b/i,
    revealedRe: /\b(?:bronchoalveolar|\bbal\b)\b/i,
  },
  {
    id: "endoscopy",
    label: "endoscopy",
    re: /\b(?:endoscop\w*|bronchoscop\w*|tracheoscop\w*|gastroscop\w*)\b/i,
    revealedRe: /\b(?:endoscop|bronchoscop|tracheoscop|gastroscop)\b/i,
  },
  {
    id: "radiographs",
    label: "radiographs",
    re: /\b(?:radiograph\w*|x\s*-?\s*rays?|chest\s+films?)\b/i,
    revealedRe: /\b(?:radiograph|x\s*-?\s*ray)\b/i,
  },
  {
    id: "ultrasound",
    label: "ultrasound",
    re: /\b(?:ultrasound|ultrasonograph\w*|echocardiogra\w*|thoracic\s+scan)\b/i,
    revealedRe: /\b(?:ultrasound|ultrasonograph|echocardiogra)\b/i,
  },
  {
    id: "urinalysis",
    label: "urinalysis",
    re: /\b(?:urinalysis|urine\s+(?:test|sample|analysis|dipstick))\b/i,
    revealedRe: /\b(?:urinalysis|usg|urine\s+ph)\b/i,
  },
  {
    id: "fibrinogen",
    label: "fibrinogen",
    re: /\b(?:fibrinogen|fibrogen)\b/i,
    revealedRe: /\bfibrinogen\b/i,
  },
  {
    id: "saa",
    label: "serum amyloid A (SAA)",
    re: /\b(?:serum\s+amyloid\s+a|\bsaa\b)\b/i,
    revealedRe: /\b(?:serum\s+amyloid|\bsaa\b)\b/i,
  },
  {
    id: "blood_gas",
    label: "blood gas",
    re: /\b(?:blood\s+gas(?:es)?|arterial\s+blood\s+gas|\babg\b|venous\s+blood\s+gas)\b/i,
    revealedRe: /\b(?:blood\s+gas|pao2|pco2|lactate)\b/i,
  },
  {
    id: "coagulation",
    label: "coagulation profile",
    re: /\b(?:coagulation|clotting\s+profile|\bpt\b|\baptt\b)\b/i,
    revealedRe: /\b(?:coagulation|\bpt\b|\baptt\b)\b/i,
  },
  {
    id: "pcr",
    label: "PCR",
    re: /\bpcr\b/i,
    revealedRe: /\bpcr\b/i,
  },
  {
    id: "culture",
    label: "bacterial culture",
    re: /\b(?:bacterial\s+culture|culture\s+and\s+sensitivity|microbiolog\w*)\b/i,
    revealedRe: /\b(?:culture|microbiolog)\b/i,
  },
  {
    id: "bloodwork",
    label: "routine bloodwork",
    re: /\b(?:blood\s*work|blood\s+(?:tests?|panel|sample|profile)|bloods)\b/i,
    revealedRe: /\b(?:ha?ematolog|biochem|wbc|ast|albumin)\b/i,
  },
];

/**
 * Returns diagnostic tests that the student already mentioned during an EARLIER
 * stage where diagnostics were NOT unlocked yet (e.g. mentioning haematology and
 * biochemistry during Stage 1 physical examination), excluding any test that has
 * already been released into the Result Panel.
 *
 * Used when entering a diagnostic-enabled stage so the Veterinary Tutor recalls
 * the student's earlier ideas naturally and asks them to justify those tests as
 * part of their complete plan.
 */
export function extractEarlierDeferredTests(params: {
  messages: ReadonlyArray<Message>;
  stages: ReadonlyArray<Stage>;
  currentStageIndex: number;
  revealedFindings?: ReadonlyArray<{ label: string; panelTitle?: string; source: "physical" | "diagnostic" }>;
  isNonOwnerTutorCase?: boolean;
}): string[] {
  const { messages, stages, currentStageIndex, revealedFindings = [], isNonOwnerTutorCase = false } = params;
  if (currentStageIndex <= 0) return [];
  const currentStage = stages[currentStageIndex];
  if (!currentStage) return [];

  const currentPerms = resolveStageDataPermissions(
    currentStage.settings,
    resolveLiveStageType(currentStage) || "custom",
    { isNonOwnerTutorCase },
  );
  // Only recall earlier diagnostic tests when the current stage actually unlocks diagnostics
  if (!currentPerms.allowDiagnostics) return [];

  const lockedStageIndices = new Set<number>();
  for (let i = 0; i < currentStageIndex; i++) {
    const s = stages[i];
    if (!s) continue;
    const p = resolveStageDataPermissions(s.settings, resolveLiveStageType(s) || "custom", {
      isNonOwnerTutorCase,
    });
    if (!p.allowDiagnostics) lockedStageIndices.add(i);
  }
  const stageTitles = stages.map(stage => stage.title);
  const fwecDue = isNonOwnerTutorCase && stageTitles.findIndex(namesFwec) === currentStageIndex;
  if (!lockedStageIndices.size && !fwecDue) return [];

  const revealedDiagBlob = revealedFindings
    .filter((f) => f.source === "diagnostic")
    .map((f) => `${f.panelTitle ?? ""} ${f.label}`)
    .join(" ");

  const earlyTurns = messages
    .filter(
      (m) =>
        m.role === "user" &&
        typeof m.stageIndex === "number" &&
        m.stageIndex < currentStageIndex &&
        typeof m.content === "string" &&
        m.content.trim().length > 0 &&
        !m.content.startsWith("[SYS_TRIGGER]") &&
        !m.content.startsWith("[HANDOFF]"),
    )
    .map(m => ({ stage: m.stageIndex!, text: stripNegatedClauses(m.content) }));
  const earlyUserText = earlyTurns.filter(m => lockedStageIndices.has(m.stage)).map(m => m.text).join(" . ");

  const matchedIds = new Set<string>();
  const labels: string[] = [];
  for (const spec of DEFERRED_DIAGNOSTIC_TEST_PATTERNS) {
    if (spec.id === "bloodwork" && (matchedIds.has("haematology") || matchedIds.has("biochemistry"))) {
      continue;
    }
    if (spec.id === "fwec" && isNonOwnerTutorCase && fwecStageDelay(stageTitles, currentStageIndex)) continue;
    const mentioned = spec.id === "fwec" && fwecDue
      ? earlyTurns.some(m => spec.re.test(m.text))
      : spec.re.test(earlyUserText);
    if (!mentioned) continue;
    if (revealedDiagBlob && spec.revealedRe.test(revealedDiagBlob)) continue;
    matchedIds.add(spec.id);
    labels.push(spec.label);
  }

  return labels;
}

/**
 * Summarizes newly handed-over findings into clean, human-speakable panel/test
 * names (collapsing multi-analyte CBC/biochemistry runs into "Haematology" /
 * "Biochemistry" instead of reading 25 individual analyte names aloud).
 */
export function summarizeHandoverPanelLabels(
  items: ReadonlyArray<{
    label: string;
    source: "physical" | "diagnostic";
    category?: string;
    panelId?: string;
    panelTitle?: string;
  }>,
): string[] {
  const byPanel = new Map<string, { title: string; order: number; labels: string[]; source: "physical" | "diagnostic" }>();

  for (const it of items) {
    const classified =
      it.panelId && it.panelTitle
        ? { id: it.panelId, title: it.panelTitle, order: classifyFindingPanel(it).order }
        : classifyFindingPanel(it);
    let bucket = byPanel.get(classified.id);
    if (!bucket) {
      bucket = { title: classified.title, order: classified.order, labels: [], source: it.source };
      byPanel.set(classified.id, bucket);
    }
    if (!bucket.labels.includes(it.label)) {
      bucket.labels.push(it.label);
    }
  }

  const ordered = Array.from(byPanel.entries()).sort((a, b) => a[1].order - b[1].order);
  const names: string[] = [];
  for (const [id, bucket] of ordered) {
    if (id === "physical") {
      if (bucket.labels.length <= 4) {
        names.push(...bucket.labels);
      } else {
        names.push("the requested physical examination parameters");
      }
      continue;
    }
    if (
      (id === "haematology" || id === "biochemistry" || id === "coagulation" || id === "blood_gas" || id === "urinalysis") &&
      bucket.labels.length <= 2
    ) {
      names.push(...bucket.labels);
      continue;
    }
    names.push(bucket.title);
  }
  return names;
}

function formatNaturalList(items: ReadonlyArray<string>): string {
  const unique = Array.from(new Set(items.map((s) => s.trim()).filter(Boolean)));
  if (unique.length === 0) return "the requested tests";
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return `${unique.slice(0, -1).join(", ")}, and ${unique[unique.length - 1]}`;
}

/**
 * Builds the hidden `[SYS_TRIGGER]` instructing the Nurse to acknowledge the
 * test(s) automatically forwarded from the student's discussion with the Tutor.
 */
export function buildNurseHandoverAnnouncementTrigger(params: {
  tutorDisplayName?: string | null;
  releasedItems: ReadonlyArray<{
    label: string;
    source: "physical" | "diagnostic";
    category?: string;
    panelId?: string;
    panelTitle?: string;
  }>;
  heldItems?: ReadonlyArray<HeldWorkupItem>;
}): string | null {
  const tutor = (params.tutorDisplayName ?? "").trim() || "the veterinarian";
  const released = params.releasedItems;
  const held = params.heldItems ?? [];

  if (released.length === 0 && held.length === 0) return null;

  if (released.length > 0) {
    const listText = formatNaturalList(summarizeHandoverPanelLabels(released));
    const heldClause =
      held.length > 0
        ? ` Also briefly mention in a short second clause that ${formatNaturalList(held.map((h) => h.label))} is currently held pending earlier baseline checks (${held[0].missingSteps.join(", ")}) unless they prefer to click Release anyway.`
        : "";
    return `[SYS_TRIGGER] The student has just switched to you after discussing tests with ${tutor}. The system has ALREADY placed the results for ${listText} into the Result Panel. Reply in ONE brief, natural, professional sentence following this phrasing: "As discussed with ${tutor}, these are the results for ${listText}, which you can find in the Result Panel."${heldClause} Do NOT recite individual numbers, values, or abnormalities aloud, and do NOT ask what they think of the results.`;
  }

  const heldList = formatNaturalList(held.map((h) => h.label));
  const missing = held[0]?.missingSteps?.join(", ") || "baseline physical examination and simpler first-opinion tests";
  return `[SYS_TRIGGER] The student discussed ${heldList} with ${tutor} and just switched to you, so the system held ${heldList} pending earlier first-opinion baseline checks (${missing}). Reply in ONE brief, polite sentence noting that you saw ${heldList} mentioned with ${tutor}, asking whether they'd like to start with ${missing} first or click Release anyway to proceed.`;
}
