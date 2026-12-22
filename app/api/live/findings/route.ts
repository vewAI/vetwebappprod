export function extractFindingsFromDetails(details: string): { physical: string; diagnostic: string } {
  if (!details || typeof details !== "string") return { physical: "", diagnostic: "" };
  const cleanedDetails = stripNonClinicalMetadataSections(details);
  if (!cleanedDetails) return { physical: "", diagnostic: "" };

  let physical = "";
  let diagnostic = "";

  // 1. Section 4: Physical examination
  const p4 = cleanedDetails.match(/4\s+Physical examination[\s\S]*?(?=5\s+Diagnostics|$)/i);
  if (p4) {
    const lines = p4[0].split("\n").map((l) => l.trim()).filter(Boolean);
    const entries: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^4\.(\d+)\s+(.+)/);
      if (m) {
        const rawLabel = m[2].trim();
        let nextIdx = i + 1;
        const valLines: string[] = [];
        while (
          nextIdx < lines.length &&
          !lines[nextIdx].match(/^4\.(\d+)\s+/) &&
          !lines[nextIdx].match(/^[45]\s+[A-Z]/)
        ) {
          const vl = lines[nextIdx];
          if (!vl.startsWith("Essential") && !vl.startsWith("Useful") && !vl.startsWith("Background")) {
            valLines.push(vl);
          }
          nextIdx++;
        }
        let val = valLines.join(" ");
        if (
          valLines.length >= 2 &&
          /^(Abnormal|Examined and normal|Normal if examined|Minor finding if examined|Not examined|Unknown|N\/A)$/i.test(
            valLines[0]
          )
        ) {
          val = valLines.slice(1).join(" ");
        }
        let cleanLabel = rawLabel;
        if (/Heart rate/i.test(rawLabel)) cleanLabel = "Heart rate";
        else if (/Respiratory rate/i.test(rawLabel)) cleanLabel = "Respiratory rate";
        else if (/Temperature/i.test(rawLabel)) cleanLabel = "Temperature";
        else if (/Body weight/i.test(rawLabel)) cleanLabel = "Body weight";
        else if (/Body condition/i.test(rawLabel)) cleanLabel = "Body condition score";
        else if (/Mucous membrane/i.test(rawLabel)) cleanLabel = "Mucous membranes";
        else if (/Capillary refill/i.test(rawLabel)) cleanLabel = "Capillary refill time";
        else if (/Hydration/i.test(rawLabel)) cleanLabel = "Hydration";
        else if (/Cardiovascular/i.test(rawLabel)) cleanLabel = "Cardiovascular";
        else if (/Respiratory:/i.test(rawLabel)) cleanLabel = "Respiratory";
        else if (/Gastrointestinal/i.test(rawLabel)) cleanLabel = "Abdomen & GI";
        else if (/Lymph nodes/i.test(rawLabel)) cleanLabel = "Lymph nodes";
        else if (/Demeanour/i.test(rawLabel)) cleanLabel = "Demeanour";
        else if (/Digital pulse|Digital pulses|Hoof|Hooves|Feet/i.test(rawLabel)) cleanLabel = "Digital pulses";
        else if (/Musculoskeletal|Muscle|Locomotor|Lameness|Epaxial/i.test(rawLabel)) cleanLabel = "Musculoskeletal";
        else if (/Nervous|Neurolog/i.test(rawLabel)) cleanLabel = "Neurological";
        else if (/Ophthalmic|Eyes?/i.test(rawLabel)) cleanLabel = "Eyes & Vision";
        else if (/Integument|Skin|Coat/i.test(rawLabel)) cleanLabel = "Skin & Coat";
        else if (/Rectal/i.test(rawLabel)) cleanLabel = "Rectal examination";
        else if (/Oral|Teeth|Mouth/i.test(rawLabel)) cleanLabel = "Oral & Teeth";
        else if (/Urogenital/i.test(rawLabel)) cleanLabel = "Urogenital";

        if (val && !/^(Examination time|Handling, welfare|Specialty grading)/i.test(rawLabel)) {
          entries.push(`${cleanLabel}: ${val}`);
        }
      }
    }
    physical = entries.join("\n");
  }

  // 2. Section 5: Diagnostics and results
  const p5 = cleanedDetails.match(/5\s+Diagnostics and results[\s\S]*?(?=6\s+Diagnosis|$)/i);
  if (p5) {
    const lines = p5[0].split("\n").map((l) => l.trim()).filter(Boolean);
    const entries: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^5\.(\d+)\s+(.+)/);
      if (m) {
        const rawLabel = m[2].trim();
        let nextIdx = i + 1;
        const valLines: string[] = [];
        while (
          nextIdx < lines.length &&
          !lines[nextIdx].match(/^5\.(\d+)\s+/) &&
          !lines[nextIdx].match(/^[56]\s+[A-Z]/)
        ) {
          const vl = lines[nextIdx];
          if (!vl.startsWith("Essential") && !vl.startsWith("Useful") && !vl.startsWith("Background")) {
            valLines.push(vl);
          }
          nextIdx++;
        }
        let val = valLines.join(" ");
        if (
          val &&
          !/^(Tests to make available|When available|Release details|Missing results|Optional|Method, source)/i.test(
            rawLabel
          )
        ) {
          entries.push(`${rawLabel}: ${val}`);
        }
      }
    }
    diagnostic = entries.join("\n");
  }

  // 3. Generic fallback for non-numbered teaching case documents (e.g.
  //    "History and examination", "Clinical examination", "Initial investigations",
  //    "Haematology", "Faecal worm egg count", "Baermann test", "Tracheal wash", "BAL").
  //    Always merge specialised diagnostic blocks (FWEC, Baermann, etc.) from the
  //    flexible parser even when Section 5 produced some entries so standalone
  //    headings outside Section 5 are never missed.
  const flex = extractFlexibleFindingsFromDetails(cleanedDetails);
  if (!physical && flex.physical) physical = flex.physical;
  if (!diagnostic && flex.diagnostic) {
    diagnostic = flex.diagnostic;
  } else if (diagnostic && flex.diagnostic) {
    const existingLow = diagnostic.toLowerCase();
    const extraDiagLines = flex.diagnostic
      .split("\n")
      .filter((line) => {
        const clean = line.trim();
        if (!clean) return false;
        return !existingLow.includes(clean.toLowerCase().slice(0, 40));
      });
    if (extraDiagLines.length > 0) {
      diagnostic = `${diagnostic}\n${extraDiagLines.join("\n")}`;
    }
  }

  return { physical, diagnostic };
}

function extractFlexibleFindingsFromDetails(details: string): { physical: string; diagnostic: string } {
  const lines = details.split(/\r?\n/);
  const physLines: string[] = [];
  const diagLines: string[] = [];
  let section: "none" | "physical" | "diagnostic" = "none";
  let currentDiagHeading = "";
  let currentDiagHeadingHadStructuredItem = false;
  let currentDiagProse: string[] = [];

  const flushDiagProse = () => {
    if (
      currentDiagHeading &&
      !currentDiagHeadingHadStructuredItem &&
      currentDiagProse.length > 0
    ) {
      const combined = currentDiagProse.join(" ").trim();
      if (combined.length >= 2 || /\d/.test(combined)) {
        diagLines.push(`${currentDiagHeading}: ${combined.slice(0, 600)}`);
      }
    }
    currentDiagProse = [];
  };

  const isSpecificDiagHeading = (heading: string) =>
    /\b(?:ha?ematology|cbc|biochemistry|fa?ecal\s+(?:worm\s+)?egg|fa?ecal\s+(?:flotation|parasitology|exam(?:ination)?|analysis|test)|mcmaster|parasitology|fwec|fec\b|baermann|trach(?:eal)?\s+(?:wash|aspirate)|bronchoalveolar\s+lavage|\bbal\b|endoscop|radiograph|x\s*-?\s*ray|ultrasound|urinalysis|blood\s+gas|coagulation|ecg|ekg|cytology|microbiology|pcr\b|culture)\b/i.test(
      heading,
    );

  const isNonResultTeachingLine = (line: string) =>
    /^(?:learning\s+objectives?|tutor\s+(?:note|prompt|tip|question)|teaching\s+(?:note|point)|discussion|ask\s+the\s+student|prompt\s+students|students?\s+should|facilitator|timing|duration|goal|aim|key\s+question|key\s+takeaway|references?|further\s+reading|recommended\s+reading|resources?|useful\s+links?|external\s+links?|web\s+links?|bibliography|see\s+also|adapted\s+from|source\s*:|moredun\b)/i.test(
      line,
    ) || /(?:https?:\/\/|www\.|doi\.org\/)/i.test(line);

  const isPhysHeading = (line: string) =>
    /^(?:#+\s*|\*\*|stage\s+\d+[:.\-–—\s]+|part\s+\d+[:.\-–—\s]+)?(?:clinical\s+exam(?:ination)?|physical\s+exam(?:ination)?|history\s+and\s+(?:clinical\s+|physical\s+)?exam(?:ination)?|examination\s+findings|vital\s+signs|respiratory\s+exam(?:ination)?)\b/i.test(
      line,
    );
  const isDiagHeading = (line: string) =>
    /^(?:#+\s*|\*\*|stage\s+\d+[:.\-–—\s]+|part\s+\d+[:.\-–—\s]+)?(?:initial\s+investigations?|investigations?|diagnostics?|diagnostic\s+(?:findings|results|tests|workup)|laboratory|lab\s+results|blood\s*(?:work|results)|ha?ematology|biochemistry|fa?ecal\s+(?:worm\s+)?egg(?:\s+count)?|fa?ecal\s+(?:flotation|parasitology|analysis)|mcmaster|parasitology|fwec|fec\b|baermann|parasite\s+life\s+cycles?\s+and\s+baermann|tracheal\s+wash|bronchoalveolar\s+lavage|bal\b|endoscopy|imaging|radiograph|ultrasound|cytology|microbiology|urinalysis|blood\s+gas)\b/i.test(
      line,
    );
  const isOtherHeading = (line: string) =>
    /^(?:#+\s*|\*\*|stage\s+\d+[:.\-–—\s]+|part\s+\d+[:.\-–—\s]+)?(?:host[–-]parasite\s+immunology|immunology|final\s+diagnosis|diagnosis\s+and\s+treatment|treatment\s+plan|management\s+plan|case\s+summary|follow[–-]?up|learning\s+objectives?|references?(?:\s*(?:&|and)\s*(?:resources?|links?|sources?))?|further\s+reading|recommended\s+reading|reading\s+list|useful\s+links?|external\s+links?|online\s+resources?|resources?|bibliography|sources?(?:\s*(?:&|and)\s*(?:provenance|evidence|notes?))?|evidence\s+(?:base|table)|clinical\s+guidance|guidance(?:\s+notes?)?|guidelines?|tutor\s+(?:notes|questions|discussion)|teaching\s+notes|educator\s+notes|facilitator\s+notes|case\s+(?:design|metadata|provenance)|image\s+(?:provenance|notes?|validation|credits?)|specimen\s+(?:provenance|notes?)|provenance|discussion\s+questions|prognosis|appendix|acknowledgements?)\b/i.test(
      line,
    );

  const isTerminalMetadataHeading = (line: string) =>
    /^(?:#+\s*|\*\*)?(?:\d+(?:\.\d+)*\.?\s+)?(?:references?(?:\s*(?:&|and)\s*(?:resources?|links?|sources?))?|further\s+reading|recommended\s+reading|reading\s+list|bibliography|sources?(?:\s*(?:&|and)\s*(?:provenance|evidence|notes?))?|evidence\s+(?:base|table)|clinical\s+guidance|guidance(?:\s+notes?)?|guidelines?|teaching\s+notes|educator\s+notes|facilitator\s+notes|case\s+(?:design|metadata|provenance)|image\s+(?:provenance|notes?|validation|credits?)|specimen\s+(?:provenance|notes?)|provenance|appendix|acknowledgements?)\b/i.test(
      line,
    );
  let inTerminalMetadataSection = false;

  const explicitPhysLabelRe =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:rectal\s+temp(?:erature)?|temp(?:erature)?|heart\s+rate|hr|pulse(?:s)?|peripheral\s+pulse(?:s)?|digital\s+pulse(?:s)?|respiratory\s+rate|resp(?:iration)?\s+rate|rr|mucous\s+membranes?|mm|capillary\s+refill(?:\s+time)?|crt|hydration|demeanou?r|mentation|body\s+condition(?:\s+score)?|bcs|body\s+weight|weight|respiratory(?:\s+(?:exam(?:ination)?|auscultat\w*|system|tract|sounds?))?|thoracic\s+(?:auscultat\w*|percuss\w*)|lung\s+(?:auscultat\w*|sounds?)|cardiac\s+auscultat\w*|cardiovascular|tracheal\s+(?:auscultat\w*|sounds?|pinch|reflex|palpat\w*)|trachea|cough\s+reflex|rebreathing(?:\s+(?:bag|exam(?:ination)?|test))?|sinus(?:es)?(?:\s+percuss\w*)?|(?:frontal|maxillary|paranasal)\s+sinus(?:es)?|facial\s+percuss\w*|nasal\s+(?:discharge|airflow)|nostrils?|lymph\s+nodes?|submandibular\s+lymph\s+nodes?|gut\s+sounds?|borborygmi|gastrointestinal|abdomen|abdominal|musculoskeletal|muscle\s+(?:palpation|tone)|epaxial|gluteal|oral|eyes?|ophthalmic|skin|coat|integument|neurolog\w*)(?:\*\*)?\s*:\s*(.+)$/i;

  for (const rawLine of lines) {
    const clean = rawLine.trim().replace(/\*\*/g, "");
    if (!clean) continue;

    // Detect section transitions on reasonably short heading-like lines (no mid-sentence colon value)
    const looksLikeHeading =
      clean.length <= 100 &&
      (/^#+\s*/.test(rawLine.trim()) ||
        /^\*\*[^*]+\*\*$/.test(rawLine.trim()) ||
        /^(?:stage|part|phase|step)\s+\d+\s*[:.\-–—]/i.test(clean) ||
        !clean.includes(":") ||
        /:\s*$/.test(clean));

    if (looksLikeHeading) {
      if (isOtherHeading(clean)) {
        flushDiagProse();
        currentDiagHeading = "";
        currentDiagHeadingHadStructuredItem = false;
        section = "none";
        if (isTerminalMetadataHeading(clean)) {
          inTerminalMetadataSection = true;
        }
        continue;
      }
      if (isPhysHeading(clean)) {
        inTerminalMetadataSection = false;
        flushDiagProse();
        currentDiagHeading = "";
        currentDiagHeadingHadStructuredItem = false;
        section = "physical";
        continue;
      }
      if (isDiagHeading(clean) && !inTerminalMetadataSection && !isNonClinicalCommentaryOrMetadata(clean, "")) {
        flushDiagProse();
        section = "diagnostic";
        const headingLabel = clean
          .replace(/^#+\s*/, "")
          .replace(/\s*[—–-]\s*\d+\s*(?:min(?:utes?)?|hrs?|hours?)\b.*$/i, "")
          .replace(/:\s*$/, "")
          .trim();
        currentDiagHeading = headingLabel;
        currentDiagHeadingHadStructuredItem = false;
        if (headingLabel) {
          diagLines.push(`${headingLabel}:`);
        }
        continue;
      }
    }

    if (inTerminalMetadataSection) continue;

    // Even outside an explicit heading, recognize clearly labelled vital/exam lines
    if (explicitPhysLabelRe.test(clean) && !clean.includes("?")) {
      const stripped = clean.replace(/^[-*•]\s*/, "").trim();
      if (!isLegacyGenericLine(stripped)) {
        physLines.push(stripped);
      }
      continue;
    }

    if (section === "physical") {
      if (clean.includes("?")) continue; // skip tutor probing questions
      if (clean.includes("|") || (/^[-*•]?\s*[^:]{2,90}:\s*\S/.test(clean) && !/^(?:note|tip|tutor|question|prompt|timing|duration|objective|discussion)\s*:/i.test(clean))) {
        const stripped = clean.replace(/^[-*•]\s*/, "").trim();
        if (!isLegacyGenericLine(stripped)) {
          physLines.push(stripped);
        }
      }
    } else if (section === "diagnostic") {
      if (clean.includes("?")) continue;
      // Always strip inline external URLs, bare domains (e.g. moredun.org.uk/...), and
      // trailing citation parentheticals so real FWEC values are preserved cleanly.
      const cleanedDiagLine = stripUrlsAndCitations(clean);
      if (
        !cleanedDiagLine ||
        isResourceOrUrlEntry("", cleanedDiagLine) ||
        isNonClinicalCommentaryOrMetadata("", cleanedDiagLine)
      ) {
        continue;
      }
      if (
        cleanedDiagLine.includes("|") ||
        (/^[-*•]?\s*[^:]{2,90}:\s*\S/.test(cleanedDiagLine) &&
          !/^(?:note|tip|tutor|question|prompt|timing|duration|objective|discussion|reference|source|link|resource|further\s+reading|moredun)\s*:/i.test(
            cleanedDiagLine,
          ))
      ) {
        currentDiagHeadingHadStructuredItem = true;
        diagLines.push(cleanedDiagLine.replace(/^[-*•]\s*/, "").trim());
      } else if (
        currentDiagHeading &&
        isSpecificDiagHeading(currentDiagHeading) &&
        !isNonResultTeachingLine(cleanedDiagLine.replace(/^[-*•]\s*/, ""))
      ) {
        // Capture plain non-colon prose paragraphs directly beneath a specific test
        // heading (including concise lines such as "0 epg", "< 50 epg", "Negative").
        const stripped = cleanedDiagLine.replace(/^[-*•]\s*/, "").trim();
        if ((stripped.length >= 2 || /\d/.test(stripped)) && currentDiagProse.length < 6) {
          currentDiagProse.push(stripped);
        }
      }
    }
  }

  flushDiagProse();

  return {
    physical: physLines.join("\n"),
    diagnostic: diagLines.join("\n"),
  };
}

function isLegacyGenericLine(line: string): boolean {
  return (
    /Assess lymph nodes, nasal discharge, and gut sounds for early infectious disease clues/i.test(line) ||
    /Document hydration, abdominal palpation changes, and stool character/i.test(line) ||
    /Describe quarter-specific udder changes, milk appearance/i.test(line)
  );
}

import { NextResponse } from "next/server";
import { LYMPH_NODE_PHRASE, parseRequestedKeys, PHYS_SYNONYMS } from "@/features/chat/services/physFinder";
import { normalizeCaseMedia, resultMediaFile, type ResultMedia } from "@/features/cases/models/caseMedia";
import { examField, examFields, separateExamFields } from "@/features/live/services/examRelease";
import { capitalizeLabel, extractFindingsEntries, type FindingsEntry } from "@/features/cases/utils/physicalExamFindings";
export { capitalizeLabel, extractFindingsEntries, extractLabelledPairs, splitCompoundEntries, type FindingsEntry } from "@/features/cases/utils/physicalExamFindings";
import { normalizeStageType } from "@/features/live/utils/normalizeStageType";
import { requireUser } from "@/app/api/_lib/auth";
import { consumeRateLimit } from "@/app/api/_lib/rateLimit";
import {
  getPanelAnalytesFromBundles,
  getDefaultBundledTests,
} from "@/features/personas/utils/bundledTests";
import {
  getCasePersonaInstructions,
  getCaseSelectedPersonaRoles,
} from "@/features/cases/utils/casePersonaFields";
import { sanitizeTeachingMetaRow } from "@/features/live/utils/lessonMetaText";
import {
  isCultureTest,
  isDeferredStructuredBlock,
  isGenericSingleFindingBlock,
  isStructuredBlockAvailableAtStage,
  matchStructuredFindings,
  matchStructuredFindingsByIds,
  normalizedRepeatSeriesBaseKey,
  parseMarkdownPipeTableLines,
  readStructuredFindings,
  requestsRespiratoryPcr,
  respiratoryPcrPanels,
  selectRepeatStructuredBlocks,
  serializeStructuredFindingsToText,
  structuredFindingEntries,
  structuredFindingText,
  type StructuredFindingBlock,
} from "@/features/cases/models/structuredFindings";
import {
  isNonOwnerTutorTeamRoles,
  fwecStageDelay,
  namesFwec,
  resolveStageDataPermissions,
} from "@/features/stages/utils/stageDataPermissions";
import { isPlaceholderCaseFieldValue } from "@/features/cases/utils/caseFieldPlaceholders";
import { matchFindingsSemantically } from "@/features/live/services/liveFindingsMatcher";
import {
  detectLabCompartment,
  detectSpecialisedModalityKey,
  findMatchingReferenceEntry,
  NON_BLOOD_FLUID_COMPARTMENTS,
  parseAuthorLabDirectives,
  resolveBloodDirective,
  reconcileWbcWithDifferential,
  resolveUnrecordedWithNormalSimulation,
  type AuthorLabOverride,
  type NurseReferenceProfile,
  type SpecialisedModalityKey,
} from "@/features/live/services/normalRangeSimulator";
import {
  CANONICAL_AUSCULTATION_AT_REST,
  CANONICAL_AUSCULTATION_REBREATHING,
  classifyFindingPanel,
  evaluateAbnormalFlag,
  extractRepeatQualifier,
  isBareClinicalHeading,
  isBedsideBloodPanel,
  isLabGenerationInstructionRow,
  isNonClinicalCommentaryOrMetadata,
  isResourceOrUrlEntry,
  normalizeResultRowLabelAndValue,
  splitInlineReferenceRange,
  stripInitialQualifierForStudent,
  stripNonClinicalMetadataSections,
  stripUrlsAndCitations,
  type AbnormalFlag,
} from "@/features/live/utils/resultPanelGrouping";
import { stripNegatedClauses } from "@/features/live/utils/nurseHandover";
import {
  getNurseForSpecies,
  resolveCaseSpeciesKey,
} from "@/features/personas/services/nurseSpecializationService";
import {
  getDefaultNurseSpecialization,
  isLegacyEquineSeedLabRanges,
  mergeRestoredEquineLabRanges,
} from "@/features/personas/data/defaultNurseSpecializations";
import { extractSpecializationFromMetadata } from "@/features/personas/services/speciesKnowledgeFormatter";
import { normalizeSpokenNumbersToDigits } from "@/features/live/utils/normalizeSpokenNumbers";
import {
  extractDeclarativeNurseRelayText,
  hasExplicitFindingsRequestIntent,
  RETRY_OR_PANEL_FOLLOWUP_RE,
} from "@/features/live/utils/findingsLookupState";
import {
  partitionPrematureInvasiveFindings,
  type HeldWorkupItem,
  type WorkupFindingRef,
} from "@/features/live/utils/clinicalWorkupGuard";

// Diagnostic/lab synonym groups — specific test modalities and panels.
// Generic "labs" is intentionally excluded so asking "what labs do we have?"
// does not match and dump all diagnostic results into the panel.
export const DIAG_SYNONYMS: Record<string, string[]> = {
  bhb: ["beta-hydroxybutyrate", "bhb", "ketone", "ketones"],
  cbc: [
    "cbc",
    "complete blood count",
    "haematology",
    "hematology",
    "haemat",
    "hemat",
    "haemogram",
    "hemogram",
    "blood count",
    "full blood count",
    "fbc",
    "white cell count",
    "wbc",
    "white blood cell",
    "eosinophils",
    "neutrophils",
    "lymphocytes",
    "monocytes",
  ],
  chem: [
    "chem",
    "chemistry",
    "chemistry panel",
    "blood chemistry",
    "blood chemistry panel",
    "biochem",
    "biochemistry",
    "serum biochem",
    "blood biochem",
    "biochemical panel",
    "biochemical profile",
    "metabolic panel",
    "serum chemistry",
  ],
  glucose: ["glucose", "blood sugar", "sugar"],
  ck: ["ck", "cpk", "creatine kinase"],
  ast: ["ast", "aspartate aminotransferase"],
  lactate: ["lactate", "lactic acid"],
  pcv_tpp: ["pcv", "tpp", "packed cell volume", "total protein", "total plasma protein"],
  urinalysis: ["urinalysis", "urine", "urine test", "urine analysis"],
  usg: ["usg", "urine specific gravity", "specific gravity"],
  xray: ["x-ray", "xray", "radiograph", "radiographs", "radiography", "x rays"],
  ultrasound: ["ultrasound", "echography", "echo", "sonogram"],
  ecg: ["ecg", "ekg", "electrocardiogram", "ecg tracing", "ecg report"],
  calcium: ["calcium", "ca"],
  electrolytes: ["electrolytes", "lytes", "sodium", "potassium", "chloride"],
  blood_gas: ["blood gas", "abg", "vbg", "venous blood gas", "arterial blood gas"],
  coagulation: ["coagulation", "coag", "pt", "aptt", "clotting"],
  creatinine: ["creatinine", "creat"],
  urea: ["urea", "bun", "blood urea nitrogen"],
  total_protein: ["total protein", "tp"],
  albumin: ["albumin"],
  globulin: ["globulin"],
  fibrinogen: ["fibrinogen"],
  platelets: ["platelets", "plt", "thrombocytes"],
  troponin: ["troponin", "ctni"],
  liver_enzymes: ["liver enzymes", "liver panel", "ggt", "gldh", "sdh", "alp", "alt"],
  bilirubin: ["bilirubin"],
  bile_acids: ["bile acids"],
  sdma: ["sdma"],
  saa: ["saa", "serum amyloid a", "amyloid a", "acute phase protein", "inflammatory markers"],
  fwec: [
    "fwec",
    "f w e c",
    "f wec",
    "fweck",
    "fwek",
    "f wek",
    "eff weck",
    "eff wek",
    "efwec",
    "ef wec",
    "f rec",
    "f reck",
    "feck",
    "fec",
    "f e c",
    "faecal egg count",
    "fecal egg count",
    "faecal egg",
    "fecal egg",
    "faecal worm egg count",
    "fecal worm egg count",
    "faecal worm",
    "fecal worm",
    "faecal warm up egg count",
    "fecal warm up egg count",
    "faecal warm egg count",
    "fecal warm egg count",
    "warm up egg count",
    "warm egg count",
    "worm up egg count",
    "faecal count",
    "fecal count",
    "worm egg count",
    "worm count",
    "warm count",
    "worm eggs",
    "warm eggs",
    "egg count",
    "parasite egg count",
    "strongyle egg count",
    "strongyle eggs",
    "small strongyle",
    "small strongyles",
    "large strongyle",
    "large strongyles",
    "cyathostomin",
    "cyathostomins",
    "parascaris",
    "anoplocephala",
    "tapeworm egg",
    "redworm",
    "eggs per gram",
    "epg",
    "faecal flotation",
    "fecal flotation",
    "faecal parasitology",
    "fecal parasitology",
    "faecal analysis",
    "fecal analysis",
    "faecal test",
    "fecal test",
    "faecal sample",
    "fecal sample",
    "faeces test",
    "feces test",
    "poo sample",
    "poo test",
    "dung sample",
    "dung test",
    "manure sample",
    "mcmaster",
    "strongyle",
  ],
  baermann: [
    "baermann",
    "baerman",
    "bairmann",
    "bairman",
    "berman",
    "bearman",
    "barman",
    "baermann test",
    "baermann sedimentation",
    "baermann technique",
    "lungworm larvae",
    "lungworm test",
    "larval recovery",
    "larval count",
  ],
  endoscopy: [
    "endoscopy",
    "endoscope",
    "airway endoscopy",
    "airway scope",
    "videoendoscopy",
    "bronchoscopy",
    "tracheoscopy",
    "rhinoscopy",
    "laryngoscopy",
    "guttural pouch endoscopy",
    "guttural pouch scope",
    "guttural pouch lavage",
    "upper airway endoscopy",
  ],
  tracheal_wash: [
    "tracheal wash",
    "trach wash",
    "tracheal aspirate",
    "trach aspirate",
    "transtracheal wash",
    "transtracheal aspirate",
    "airway wash",
    "tta",
    "ttw",
    "tw",
  ],
  bal: [
    "bronchoalveolar lavage",
    "broncho alveolar lavage",
    "bronchoalveolar",
    "broncho alveolar",
    "bronchoalveolar fluid",
    "bal",
    "balf",
    "bal fluid",
    "lung wash",
  ],
  bacteriology: [
    "bacterial culture",
    "bacterial c&s",
    "bacterial c and s",
    "bacteriology",
    "culture and sensitivity",
    "aerobic culture",
    "anaerobic culture",
    "microbiology",
    "culture",
  ],
  pcr_serology: [
    "pcr",
    "serology",
    "elisa",
    "coggins",
    "nasopharyngeal swab",
    "nasal swab",
    "virus isolation",
  ],
  mri: ["mri", "magnetic resonance", "magnetic resonance imaging"],
  ct: ["ct", "ct scan", "computed tomography", "cat scan"],
  scintigraphy: ["scintigraphy", "bone scan", "nuclear scintigraphy"],
  biopsy: ["biopsy", "histopathology", "histology", "tissue biopsy"],
  peritoneal_fluid: [
    "peritoneal fluid",
    "peritoneal tap",
    "abdominal tap",
    "belly tap",
    "abdominocentesis",
    "abdominocentesis fluid",
    "paracentesis",
    "peritoneal",
  ],
  pleural_fluid: [
    "pleural fluid",
    "pleural tap",
    "chest tap",
    "thoracocentesis",
    "thoracentesis",
  ],
  synovial_fluid: [
    "synovial fluid",
    "synovial tap",
    "joint fluid",
    "joint tap",
    "arthrocentesis",
  ],
  csf: ["csf", "cerebrospinal fluid", "cerebrospinal"],
  cytology: ["cytology", "fluid cytology"],
};

const DEFAULT_BUNDLE_SETS = getPanelAnalytesFromBundles(getDefaultBundledTests());

export const PANEL_ANALYTES: Record<string, Set<string>> = {
  chem: new Set([
    ...Array.from(DEFAULT_BUNDLE_SETS.biochemistry ?? []),
    "potassium", "chloride", "calcium", "glucose", "ast", "ggt", "gldh",
    "creatinine", "bun", "urea", "total protein", "albumin", "globulin",
    "lactate", "bhb", "beta hydroxybutyrate", "nefa", "bicarbonate",
    "sodium", "phosphorus", "phosphate", "magnesium", "alp", "alt",
    "bilirubin", "ck", "cpk", "cholesterol", "triglycerides", "sdma",
    "sdh", "ldh", "lipase", "amylase", "troponin", "blood bhb"
  ]),
  cbc: new Set([
    ...Array.from(DEFAULT_BUNDLE_SETS.haematology ?? []),
    "wbc", "rbc", "platelets", "pcv", "hct", "hematocrit", "haematocrit",
    "haematology", "hematology", "hemoglobin", "haemoglobin", "mcv", "mch",
    "mchc", "rdw", "reticulocytes", "neutrophils", "band neutrophils",
    "segmented neutrophils", "lymphocytes", "monocytes", "eosinophils",
    "basophils", "plt", "thrombocytes", "fibrinogen", "blood smear"
  ]),
  electrolytes: new Set([
    "sodium", "potassium", "chloride", "bicarbonate", "calcium",
    "phosphorus", "phosphate", "magnesium", "anion gap"
  ]),
  coagulation: new Set([
    ...Array.from(DEFAULT_BUNDLE_SETS.coagulation ?? []),
    "coagulation", "coag", "pt", "aptt", "act", "clotting"
  ]),
  urinalysis: new Set([
    ...Array.from(DEFAULT_BUNDLE_SETS.urinalysis ?? []),
    "urine", "urine ketone bodies", "urine ph", "usg", "specific gravity",
    "urine protein", "urine glucose", "urine bilirubin", "urine sediment",
    "sediment", "ketones", "casts", "crystals"
  ]),
  tracheal_wash: new Set([...Array.from(DEFAULT_BUNDLE_SETS.tracheal_wash ?? [])]),
  bal: new Set([...Array.from(DEFAULT_BUNDLE_SETS.bronchoalveolar_lavage ?? [])]),
  peritoneal_fluid: new Set([...Array.from(DEFAULT_BUNDLE_SETS.peritoneal_fluid ?? [])]),
  pleural_fluid: new Set([...Array.from(DEFAULT_BUNDLE_SETS.pleural_fluid ?? [])]),
  synovial_fluid: new Set([...Array.from(DEFAULT_BUNDLE_SETS.synovial_fluid ?? [])]),
  csf: new Set([...Array.from(DEFAULT_BUNDLE_SETS.cerebrospinal_fluid ?? [])]),
  cytology: new Set([
    ...Array.from(DEFAULT_BUNDLE_SETS.tracheal_wash ?? []),
    ...Array.from(DEFAULT_BUNDLE_SETS.bronchoalveolar_lavage ?? []),
  ]),
  ultrasound: new Set([
    "ultrasound", "dorsal findings", "ventral findings", "abomasal position",
    "usg", "echo", "echography", "sonogram"
  ]),
  xray: new Set([
    "xray", "x ray", "radiograph", "radiographs", "radiography"
  ]),
};

const BLOOD_PANEL_KEYS = new Set([
  "cbc",
  "chem",
  "electrolytes",
  "coagulation",
  "blood_gas",
  "pcv_tpp",
  "liver_enzymes",
]);

const BLOOD_DIAG_KEYS = new Set([
  "cbc",
  "chem",
  "pcv_tpp",
  "electrolytes",
  "blood_gas",
  "coagulation",
  "glucose",
  "ck",
  "ast",
  "lactate",
  "calcium",
  "creatinine",
  "urea",
  "total_protein",
  "albumin",
  "globulin",
  "fibrinogen",
  "platelets",
  "troponin",
  "liver_enzymes",
  "bilirubin",
  "bile_acids",
  "sdma",
  "saa",
  "bhb",
]);

export function doesEntryBelongToPanel(
  entryLabel: string,
  panelKey: string,
  category = "",
  customBundles?: Record<string, string[]> | null
): boolean {
  const normLabel = normalizeForMatch(entryLabel);
  const normCat = normalizeForMatch(category);
  const entryComp = detectLabCompartment(entryLabel, category);

  // Strict blood vs non-blood fluid/parasitology/imaging isolation:
  // e.g. asking for "Haematology" (cbc) or "Biochemistry" (chem) MUST NEVER match
  // Tracheal Wash / BALF / Peritoneal / Pleural / CSF / Synovial / Urinalysis rows
  // even when they share cell/analyte names ("Neutrophils", "Lymphocytes", "Eosinophils",
  // "Protein", "Glucose", "WBC", "RBC").
  if (BLOOD_PANEL_KEYS.has(panelKey) && NON_BLOOD_FLUID_COMPARTMENTS.has(entryComp)) {
    return false;
  }

  if (customBundles && Object.keys(customBundles).length > 0) {
    const customSets = getPanelAnalytesFromBundles(customBundles);
    const customSet = customSets[panelKey];
    if (customSet) {
      for (const a of customSet) {
        if (normLabel === a || normLabel.startsWith(a + " ") || normLabel.endsWith(" " + a)) {
          return true;
        }
      }
    }
  }

  if (panelKey === "chem") {
    if (normCat.includes("chem") || normCat.includes("biochem") || normCat.includes("metabolic")) return true;
    if (normCat.includes("bloodwork") && !PANEL_ANALYTES.cbc?.has(normLabel)) return true;
  }
  if (panelKey === "cbc") {
    if (normCat.includes("cbc") || normCat.includes("haemat") || normCat.includes("hemat")) return true;
    if (normCat.includes("bloodwork") && PANEL_ANALYTES.cbc?.has(normLabel)) return true;
  }
  if (panelKey === "coagulation") {
    if (normCat.includes("coag") || normCat.includes("clotting") || normLabel.includes("coag")) return true;
  }
  const isBloodCategory =
    normCat.includes("biochem") ||
    normCat.includes("chem") ||
    normCat.includes("haemat") ||
    normCat.includes("hemat") ||
    normCat.includes("cbc") ||
    normCat.includes("blood") ||
    normCat.includes("serum");

  if (panelKey === "fwec") {
    if (isBloodCategory) return false;
    const isOtherSpecialised =
      /\b(?:ba?ermann|dictyocaul\w*|lungworm|larva\w*|cytolog\w*|culture|microbiolog\w*|sensitivity|pcr)\b/.test(
        normLabel,
      ) ||
      /\b(?:ba?ermann|cytolog\w*|culture|microbiolog\w*|pcr)\b/.test(normCat);
    if (isOtherSpecialised) return false;
    return /\b(?:fwec|fec|fecal\s+(?:worm\s+)?egg|worm\s+egg|mcmaster|fecal\s+(?:flotation|parasitology)|parasitology)\b/.test(
      normCat,
    );
  }
  if (panelKey === "baermann") {
    if (isBloodCategory) return false;
    if (/\b(?:fwec|egg\s+count|strongyle|cytolog\w*|culture|microbiolog\w*|pcr)\b/.test(normLabel)) {
      return false;
    }
    return (
      /\bba?ermann\b/.test(normCat) ||
      /\bba?ermann\b/.test(normLabel) ||
      (/\bparasitology\b/.test(normCat) && /\b(?:dictyocaul\w*|lungworm|larva\w*)\b/.test(normLabel))
    );
  }
  if (panelKey === "tracheal_wash") {
    if (isBloodCategory) return false;
    return normCat.includes("tracheal") || normCat.includes("wash") || normLabel.includes("tracheal wash") || normLabel.includes("tracheal aspirate");
  }
  if (panelKey === "bal") {
    if (isBloodCategory) return false;
    return normCat.includes("broncho") || normCat.includes("bal") || normCat.includes("lavage") || normLabel.includes("broncho") || /\bbal\b/.test(normLabel);
  }
  if (panelKey === "peritoneal_fluid") {
    if (isBloodCategory) return false;
    return normCat.includes("periton") || normCat.includes("abdomino") || normLabel.includes("periton") || normLabel.includes("abdomino");
  }
  if (panelKey === "pleural_fluid") {
    if (isBloodCategory) return false;
    return normCat.includes("pleural") || normCat.includes("thoraco") || normLabel.includes("pleural");
  }
  if (panelKey === "synovial_fluid") {
    if (isBloodCategory) return false;
    return normCat.includes("synovial") || normCat.includes("joint") || normLabel.includes("synovial") || normLabel.includes("joint fluid");
  }
  if (panelKey === "csf") {
    if (isBloodCategory) return false;
    return normCat.includes("csf") || normCat.includes("cerebrospinal") || normLabel.includes("csf") || normLabel.includes("cerebrospinal");
  }
  if (panelKey === "cytology") {
    if (isBloodCategory) return false;
    if (
      /\b(?:culture|microbiolog\w*|sensitivity|pcr|fwec|ba?ermann|egg\s+count)\b/.test(normLabel) &&
      !normLabel.includes("cytology")
    ) {
      return false;
    }
    if (
      /\b(?:culture|microbiolog\w*|pcr|fwec|ba?ermann|parasitology)\b/.test(normCat) &&
      !normCat.includes("cytology") &&
      !normLabel.includes("cytology")
    ) {
      return false;
    }
    return normCat.includes("fluid") || normCat.includes("cytology") || normCat.includes("wash") || normCat.includes("lavage") || normCat.includes("csf") || normLabel.includes("cytology");
  }
  if (panelKey === "bacteriology") {
    if (isBloodCategory) return false;
    if (
      /\b(?:cytolog\w*|fwec|ba?ermann|egg\s+count|pcr|serolog\w*|elisa|coggins)\b/.test(normLabel) &&
      !/\b(?:culture|microbiolog\w*|bacteriolog\w*|sensitivity)\b/.test(normLabel)
    ) {
      return false;
    }
    return (
      /\b(?:culture|microbiolog\w*|bacteriolog\w*|sensitivity|antibiogram)\b/.test(normCat) ||
      /\b(?:culture|microbiolog\w*|bacteriolog\w*|sensitivity|antibiogram)\b/.test(normLabel)
    );
  }
  if (panelKey === "pcr_serology") {
    if (isBloodCategory) return false;
    if (
      /\b(?:cytolog\w*|fwec|ba?ermann|egg\s+count|culture|bacteriolog\w*)\b/.test(normLabel) &&
      !/\b(?:pcr|serolog\w*|elisa|coggins|swab)\b/.test(normLabel)
    ) {
      return false;
    }
    return (
      /\b(?:pcr|serolog\w*|elisa|coggins|swab)\b/.test(normCat) ||
      /\b(?:pcr|serolog\w*|elisa|coggins|swab)\b/.test(normLabel)
    );
  }
  if (panelKey === "endoscopy") {
    return /\b(?:endoscop\w*|bronchoscop\w*|tracheoscop\w*|gastroscop\w*|rhinoscop\w*|laryngoscop\w*)\b/.test(`${normCat} ${normLabel}`);
  }
  if (panelKey === "ecg") {
    return /\b(?:ecg|ekg|electrocardiogra\w*)\b/.test(`${normCat} ${normLabel}`);
  }
  if (panelKey === "mri") {
    return /\b(?:mri|magnetic\s+resonance)\b/.test(`${normCat} ${normLabel}`);
  }
  if (panelKey === "ct") {
    return /\b(?:ct|computed\s+tomograph\w*)\b/.test(`${normCat} ${normLabel}`);
  }
  if (panelKey === "scintigraphy") {
    return /\b(?:scintigraph\w*|bone\s+scan)\b/.test(`${normCat} ${normLabel}`);
  }
  if (panelKey === "biopsy") {
    return /\b(?:biops\w*|histopath\w*|histolog\w*)\b/.test(`${normCat} ${normLabel}`);
  }
  if (panelKey === "ultrasound") {
    if (normCat.includes("ultrasound") || normCat.includes("echo") || normLabel.includes("ultrasound")) return true;
  }
  if (panelKey === "xray") {
    if (normCat.includes("radiograph") || normCat.includes("xray") || normCat.includes("x ray") || normLabel.includes("radiograph") || normLabel.includes("xray")) return true;
  }
  if (panelKey === "urinalysis") {
    if (normCat.includes("urine") || normCat.includes("urinalys") || normLabel.includes("urine")) return true;
  }
  if (panelKey === "electrolytes") {
    if (normCat.includes("electrolyte") || normCat.includes("lyte")) return true;
  }

  const analytes = PANEL_ANALYTES[panelKey];
  if (!analytes) return false;

  for (const a of analytes) {
    if (normLabel === a || normLabel.startsWith(a + " ") || normLabel.endsWith(" " + a)) {
      return true;
    }
  }
  return false;
}

export const GENERIC_CLINICAL_STOPWORDS = new Set([
  "normal", "abnormal", "negative", "positive", "present", "absent",
  "within", "limits", "minute", "minutes", "response", "without",
  "degree", "degrees", "severe", "moderate", "mild", "mildly",
  "bilateral", "bilaterally", "sound", "sounds", "clear", "pressure",
  "noted", "observed", "detected", "findings", "examination", "record",
  "value", "values", "result", "results", "about", "other", "there",
  "which", "where", "these", "those", "their", "after", "before",
  "performed", "evaluated", "checked", "tested", "assessment",
]);

export type FindingItem = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  category?: string;
  panelId?: string;
  panelTitle?: string;
  referenceRange?: string;
  abnormalFlag?: AbnormalFlag;
  simulated?: boolean;
  media?: ResultMedia[];
};


export function normalizeForMatch(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    // Collapse British digraphs so "haematology" matches "hemat" stems
    .replace(/ae/g, "e")
    .replace(/oe/g, "e")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function maskNonDiagnosticCollidingPhrases(rawText: string): string {
  return String(rawText || "")
    // Physical exam phrases that otherwise collide with diagnostic test keywords
    .replace(/\b(?:submandibular|mandibular|prescapular|retropharyngeal|popliteal)?\s*lymph[\s-]*nodes?\b/gi, " ")
    .replace(/\bguttural\s+pouch\s+palpat\w*\b/gi, " ")
    .replace(/\burine\s+output\b/gi, " ")
    .replace(/\btrachea(?:l)?\s+(?:auscultat\w*|pinch|reflex|palpat\w*|sounds?)\b/gi, " ")
    // Fluid cytology cell names scoped to a fluid test (e.g. "tracheal wash neutrophils" -> "tracheal wash")
    .replace(
      /\b(tracheal\s+wash|trach\s+wash|tracheal\s+aspirate|bronchoalveolar\s+lavage|balf|bal|peritoneal\s+fluid|pleural\s+fluid|synovial\s+fluid|csf)\s+(?:cytology\s+)?(?:neutrophils?|lymphocytes?|monocytes?|eosinophils?|basophils?|macrophages?|protein|glucose|wbc|rbc)\b/gi,
      "$1",
    );
}

export function findMatchingSynonymKeys(text: string, groups: Record<string, string[]>): Set<string> {
  const matched = new Set<string>();
  const preparedText = groups === DIAG_SYNONYMS ? maskNonDiagnosticCollidingPhrases(text) : text;
  const lower = normalizeForMatch(preparedText);
  if (!lower) return matched;
  const textWords = lower.split(" ").filter(Boolean);

  for (const [key, synonyms] of Object.entries(groups)) {
    const hit = synonyms.some((s) => {
      const ns = normalizeForMatch(s);
      if (!ns) return false;

      // Multi-word synonyms (e.g. "tracheal wash", "blood urea nitrogen", "total protein")
      // MUST match the entire phrase with word boundaries — NEVER just their first word.
      if (ns.includes(" ")) {
        return new RegExp(`(?:^| )${escapeRegExp(ns)}(?:$| )`).test(lower);
      }

      // Short single-word aliases (<= 4 chars, e.g. "ca", "cbc", "bun", "urea", "ck", "tp")
      // require exact whole-word match.
      if (ns.length <= 4) {
        return new RegExp(`(?:^| )${escapeRegExp(ns)}(?:$| )`).test(lower);
      }

      // Longer single-word aliases (>= 5 chars): exact whole-word match, plural/inflection
      // starting with the full alias (e.g. "radiographs" -> "radiograph"), or a >=6-char
      // user stem prefix of the alias (never letting 5-char words like "lymph" -> "lymphocytes"
      // or "plate" -> "platelets" trigger CBC!).
      if (new RegExp(`(?:^| )${escapeRegExp(ns)}(?:s|es)?(?:$| )`).test(lower)) {
        return true;
      }
      return textWords.some(
        (tw) =>
          (tw.length >= 6 && ns.startsWith(tw)) ||
          (ns.length >= 6 && tw.startsWith(ns)),
      );
    });
    if (hit) matched.add(key);
  }
  return matched;
}

// A spoken phrase reveals an entry when the full label appears in it, or
// when multiple significant non-generic label words do.
export function labelSpokenIn(label: string, haystack: string): boolean {
  const labelNorm = normalizeForMatch(label);
  if (labelNorm.length < 3) return false;
  if (haystack.includes(labelNorm)) return true;

  const sigWords = labelNorm
    .split(" ")
    .filter((w) => w.length >= 4 && !GENERIC_CLINICAL_STOPWORDS.has(w));
  if (sigWords.length === 0) return false;

  // Single significant word (e.g. "temperature", "pulse"): require whole word in haystack
  if (sigWords.length === 1) {
    const w = sigWords[0];
    return new RegExp(`(?:^| )${w}(?:$| )`).test(haystack);
  }

  // Multi-word label (e.g. "heart rate", "respiratory rate", "mucous membranes"):
  // require at least 2 significant words to match
  const matchedCount = sigWords.filter((w) =>
    new RegExp(`(?:^| )${w}(?:$| )`).test(haystack)
  ).length;
  return matchedCount >= 2 && matchedCount >= Math.ceil(sigWords.length * 0.5);
}

// Inquiries about test availability ("what labs do we have?", "what tests are available?")
// are informational queries that must not reveal findings before the user actually asks for them.
export function isAvailabilityInquiry(text: string): boolean {
  const norm = normalizeForMatch(text);
  const hasQuestionWord = /\b(what|which|do we have|any|are there)\b/.test(norm);
  const hasDiagWord = /\b(labs?|tests?|diagnostics?|results?|bloodwork|bloods)\b/.test(norm);
  const hasAvailabilityWord = /\b(have|available|ready|exist|done|run|there|back)\b/.test(norm);
  const hasActionVerb = /\b(run|order|send|perform|check|show|display|see|view|pull up)\s+(all|the|them|me)\b/.test(norm);
  return hasQuestionWord && hasDiagWord && hasAvailabilityWord && !hasActionVerb;
}

// Requests to see all results ("show all results", "run all tests", "get all the diagnostic tests").
// Strictly excludes everyday phrases like "check haematology, that's all" or "not all tests".
export function isAllLabsRequest(text: string): boolean {
  const positive = stripNegatedClauses(text);
  const norm = normalizeForMatch(positive);
  if (!norm) return false;
  if (
    /\b(?:all\s+(?:the\s+|available\s+)?(?:labs?|lab\s+(?:tests?|results?)|tests?|results?|diagnostics?|diagnostic\s+(?:tests?|results?))|every\s+(?:lab|test|diagnostic(?:\s+test)?))\b/.test(
      norm,
    )
  ) {
    return true;
  }
  return /\b(?:run|order|show|display|get|see|give|release|send)\s+(?:me\s+|us\s+)?(?:everything|all\s+of\s+(?:the\s+)?(?:labs?|tests?|results?|diagnostics?))\b/.test(
    norm,
  );
}

// General requests for "blood work" / "bloods" reveal routine hematology + biochemistry panels
export function isGeneralBloodworkRequest(text: string): boolean {
  const norm = normalizeForMatch(text);
  if (isAvailabilityInquiry(text)) return false;
  return /\b(blood\s*work|bloodwork|bloods|blood\s*tests?|blood\s*panel|routine\s*bloods|routine\s*blood\s*work|cbc\s*(?:and|&)\s*chem|hematology\s*(?:and|&)\s*biochemistry|haematology\s*(?:and|&)\s*biochemistry)\b/.test(
    norm
  );
}

// Stage gating: findings reveal ONLY while the consultation is IN their
// proper stage — physical findings during the Physical Examination stage,
// lab results during Laboratory & Tests. Other stages (History, Diagnostic
// Planning, Treatment, Communication) never reveal. Accumulated entries
// persist in the panel afterwards; unknown/missing types never reveal.
const STAGE_ORDER = ["history", "physical", "diagnostic", "laboratory", "treatment", "communication"];
export function stageAllowsReveal(source: "physical" | "diagnostic", stageType: string): boolean {
  const normalized = normalizeStageType(stageType);
  if (source === "physical") return normalized === "physical";
  return normalized === "laboratory";
}

// Diagnostic records may embed interpretive conclusions (or a full
// diagnostics_summary). Strip them — the student must reach those alone.
function sanitizeDiagnosticText(text: string): string {
  let t = text;
  t = t.replace(/["']?diagnostics_summary["']?\s*:\s*"(?:[^"\\]|\\.)*["']?\s*,?/gi, "");
  t = t.replace(/["']?diagnosis["']?\s*:\s*"(?:[^"\\]|\\.)*["']?\s*,?/gi, "");
  t = t.replace(
    /[^."'\n]*(?:consistent with|suggestive of|diagnostic of|confirms?\s+(?:a\s+)?diagnosis\s+of|final diagnosis)[^."'\n]*\.?/gi,
    "",
  );
  // Strip inline web URLs / resource citations line-by-line while preserving JSON & lab newlines
  t = t
    .split(/\r?\n/)
    .map((line) => (/(?:https?:\/\/|www\.|doi\.org\/)/i.test(line) ? stripUrlsAndCitations(line) : line))
    .join("\n");
  return t
    .trim()
    .replace(/^[,\s"-]+|[,."\s-]+$/g, "")
    .replace(/,\s*,/g, ",")
    .replace(/["']{2,}/g, '"')
    .trim();
}

export function canonicalKeysForLabel(label: string): string[] {
  const normalizedLabel = normalizeForMatch(label);
  const keys: string[] = [];
  for (const [canon, aliases] of Object.entries(PHYS_SYNONYMS)) {
    if (canon === "lymph_nodes") {
      if (LYMPH_NODE_PHRASE.test(normalizedLabel)) {
        keys.push(canon);
        continue;
      }
      // The bare location is also an alias for nodes, but a pulse there is a separate finding.
      if (/\bsubmandibular\s+pulses?\b/.test(normalizedLabel)) continue;
    }
    // Match a whole alias at the start, end, or surrounded by delimiters
    if (
      aliases.some((alias) => {
        const normalizedAlias = normalizeForMatch(alias);
        return (
          normalizedLabel === normalizedAlias ||
          normalizedLabel.startsWith(`${normalizedAlias} `) ||
          normalizedLabel.endsWith(` ${normalizedAlias}`) ||
          normalizedLabel.includes(` ${normalizedAlias} `) ||
          normalizedLabel.includes(`(${normalizedAlias})`)
        );
      })
    ) {
      keys.push(canon);
    }
  }
  // Disambiguate digital_pulse from heart_rate and peripheral pulse:
  if (keys.includes("digital_pulse")) {
    return keys.filter((k) => k !== "heart_rate" && k !== "pulse");
  }
  // If label has pulse without digital, make sure it does not get digital_pulse or heart_rate
  if (keys.includes("pulse") && !normalizedLabel.includes("digit")) {
    return keys.filter((k) => k !== "heart_rate" && k !== "digital_pulse");
  }
  // If label has heart_rate without pulse, make sure it does not get pulse
  if (keys.includes("heart_rate") && !normalizedLabel.includes("pulse")) {
    return keys.filter((k) => k !== "pulse" && k !== "digital_pulse");
  }
  // Never let generic "auscultation" cross-match specific organ auscultation labels
  // (e.g. "Respiratory auscultation" vs "Cardiac auscultation" vs "Tracheal auscultation").
  let filtered = keys;
  if (keys.includes("gut_sounds")) {
    filtered = filtered.filter(k => k !== "abdomen" && k !== "auscultation");
  }
  if (
    filtered.includes("auscultation") &&
    (filtered.includes("thoracic_auscultation") ||
      filtered.includes("cardiac_auscultation") ||
      filtered.includes("tracheal_auscultation") ||
      filtered.includes("rebreathing"))
  ) {
    filtered = filtered.filter((k) => k !== "auscultation");
  }
  if (filtered.includes("temperature") && !normalizedLabel.includes("palp")) {
    filtered = filtered.filter((k) => k !== "rectal_palpation");
  }
  if (
    filtered.includes("thoracic_auscultation") &&
    !/\brate\b|\brr\b/.test(normalizedLabel)
  ) {
    filtered = filtered.filter((k) => k !== "respiratory_rate");
  }
  return filtered;
}

const CLINICAL_SHORT_WORDS = new Set([
  "gut", "eye", "ear", "jaw", "rib", "hip", "toe", "leg", "gum", "bcs", "crt", "tpp", "pcv", "bun", "ast", "ggt", "alp", "ldh", "ck"
]);

function words(s: string): string[] {
  return normalizeForMatch(s)
    .split(" ")
    .filter((w) => (w.length >= 4 || CLINICAL_SHORT_WORDS.has(w)) && !GENERIC_CLINICAL_STOPWORDS.has(w));
}

function commonPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

export const GENERIC_EXAM_WORDS = new Set([
  "rate",
  "rates",
  "exam",
  "examination",
  "test",
  "tests",
  "check",
  "sound",
  "sounds",
  "feel",
  "area",
  "part",
  "side",
  "left",
  "right",
  "body",
  "sign",
  "signs",
  "note",
  "with",
  "from",
  "have",
  "this",
  "that",
  "were",
  "been",
  "will",
  "would",
  "could",
  "should",
  "please",
]);

// Vocabulary match: requires exact match, prefix match of >= 4 chars, or >= 5-char common stem,
// after filtering out generic clinical stopwords and generic exam words.
export function entryMatchesUserText(entryLabel: string, userText: string): boolean {
  const labelWords = words(entryLabel).filter((w) => !GENERIC_EXAM_WORDS.has(w));
  const userWords = words(userText).filter((w) => !GENERIC_EXAM_WORDS.has(w));
  if (labelWords.length === 0 || userWords.length === 0) return false;
  return labelWords.some((lw) =>
    userWords.some((uw) => {
      if (lw === uw) return true;
      if (lw.length >= 4 && uw.length >= 4) {
        if (lw.startsWith(uw) || uw.startsWith(lw)) return true;
        // Support cross-matching for musculoskeletal <-> muscle/muscles
        if (lw.startsWith("musc") && uw.startsWith("musc")) return true;
      }
      return commonPrefixLength(lw, uw) >= 5;
    })
  );
}

export function physicalEntryMatchesUserText(
  entryLabel: string,
  userText: string,
  entryValue = "",
): boolean {
  const normLabel = normalizeForMatch(entryLabel);
  const normValue = normalizeForMatch(entryValue);
  const normUser = userText.toLowerCase();

  // 1. Digital pulses vs peripheral pulse vs heart rate vs cardiac auscultation mutual exclusion
  const labelIsDigital = normLabel.includes("digit") || normLabel.includes("hoof") || normLabel.includes("feet");
  const userHasDigital = /\b(?:digital|palmar|plantar|hoof|foot)\s+pulses?\b|\bdigit\b/i.test(normUser);
  const labelIsPeripheralPulse = (normLabel.includes("pulse") || normLabel.includes("arterial")) && !labelIsDigital;
  const normUserForPulse = normUser
    .replace(/\bpulse\s+ox(?:imetr\w*)?\b/gi, " ")
    .replace(/\bjugular\s+pulses?\b/gi, " ");
  const userHasPeripheralPulse =
    /\b(?:peripheral|arterial|facial|transverse\s+facial|submandibular|coccygeal|metatarsal|femoral)\s+pulses?\b|\bpulse\s+quality\b/i.test(
      normUserForPulse,
    ) ||
    (/\bpulses?\b/i.test(normUserForPulse) && !userHasDigital);
  const labelIsCardiacAuscultation =
    /\b(?:cardiac\s+auscultat\w*|heart\s+auscultat\w*|heart\s+sounds?|cardiac\s+sounds?|murmur\w*|arrhythmia\w*|cardiovascular)\b/.test(
      normLabel,
    );
  const labelIsHeartRate =
    !labelIsCardiacAuscultation &&
    (normLabel.includes("heart") || normLabel.includes("cardiac") || /\bhr\b/.test(normLabel));
  const userHasCardiacAuscultation =
    /\b(?:cardiac\s+auscultat\w*|heart\s+auscultat\w*|heart\s+sounds?|cardiac\s+sounds?|murmurs?|arrhythmias?|cardiovascular)\b/i.test(
      normUser,
    );
  const userHasHeartRate =
    /\b(?:heart\s+rate|heartrate|cardiac\s+rate|heart\s+rhythm|bpm|hr|heart\s+(?:and\s+)?(?:resp\w*\s+)?rate)\b/i.test(
      normUser,
    ) ||
    (/\b(?:heart|cardiac)\b/i.test(normUser) && !userHasCardiacAuscultation);

  if (labelIsDigital && !userHasDigital) return false;
  if (userHasDigital && !labelIsDigital) {
    if (!userHasPeripheralPulse && labelIsPeripheralPulse) return false;
    if (!userHasHeartRate && labelIsHeartRate) return false;
  }
  if (labelIsPeripheralPulse && !userHasPeripheralPulse) return false;
  if (labelIsCardiacAuscultation && !userHasCardiacAuscultation) return false;
  if (labelIsHeartRate && !userHasHeartRate) return false;

  // 1b. Rectal temperature vs rectal examination/palpation mutual exclusion
  const labelIsTemperature = /\btemp(?:erature)?\b/.test(normLabel);
  const labelIsRectalExam = /\brectal\b/.test(normLabel) && !labelIsTemperature;
  const userHasTemperature = /\b(?:temp(?:erature)?|fever|pyrexia|febrile)\b/i.test(normUser);
  const normUserWithoutRectalTemp = normUser.replace(/\brectal\s+temp(?:erature)?\b/gi, "temperature");
  const userHasRectalExam =
    /\brectal\s+(?:palp\w*|exam\w*)\b|\bper\s+rectum\b/i.test(normUserWithoutRectalTemp) ||
    /\brectal\b/i.test(normUserWithoutRectalTemp);

  if (labelIsRectalExam) return userHasRectalExam;
  if (labelIsTemperature && userHasTemperature) return true;

  // 2. Respiratory auscultation / tracheal auscultation / rebreathing bag matching
  // Keep strict isolation from bare "respiratory rate" requests while reliably matching
  // rebreathing bag & tracheal auscultation entries (including grouped "Respiratory:" entries).
  const labelIsRespiratoryRate =
    /\brespiratory\s+rate\b|\bresp(?:iration)?\s+rate\b|\brr\b/.test(normLabel);
  const labelIsRespiratoryExam =
    !labelIsRespiratoryRate &&
    (/\brespiratory\b|\bthoracic\b|\bauscultat|\blung|\bpulmonary\b|\bairway\b|\btrachea|\brebreath/.test(normLabel));
  const normUserAscii = normUserWithoutRectalTemp.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // Exclude diagnostic sampling & colliding physical-modifier phrases so asking for
  // "tracheal wash", "lungworm", "muscle enzymes", "skin tent", "hoof testers", etc.
  // never leaks unrelated physical examination findings.
  const normUserForTracheal = normUserAscii
    .replace(
      /\btrachea(?:l)?\s+(?:wash(?:es)?|aspirat\w*|lavage|fluid|cytolog\w*|cultur\w*|swab\w*|endoscop\w*)\b/gi,
      " ",
    )
    .replace(/\blung\s+(?:wash|lavage|biops\w*|worms?)\b|\blungworms?\b/gi, " ")
    .replace(/\bmuscle\s+enzymes?\b|\bjoint\s+fluid\b/gi, " ")
    .replace(/\bskin\s+(?:tent|turgor)\b/gi, "hydration")
    .replace(/\bsubmandibular\s+pulses?\b/gi, "peripheral pulse")
    .replace(/\bnostril\s+flar\w*\b/gi, "respiratory effort")
    .replace(/\bhoof\s+testers?\b/gi, "lameness")
    .replace(/\babdominal\s+effort\b/gi, "respiratory effort");
  const userHasRebreathing = /\b(?:rebreath\w*|bag\s+test)\b/i.test(normUserAscii);
  const userHasTracheal = /\b(?:trachea(?:l)?|windpipe|cough\s+reflex)\b/i.test(normUserForTracheal);
  const userHasSinus =
    /\b(?:sinus(?:es)?|(?:frontal|maxillary|paranasal|facial)\s+(?:sinus(?:es)?|percuss\w*)|(?:ensayos|silence|science|signs?)\s+percusi?on)\b/i.test(
      normUserAscii,
    );
  const userHasNasal = /\b(?:nasal\s+(?:discharge|airflow|secretions?)|nostrils?|nares)\b/i.test(normUserAscii);
  const userHasLungAuscultation =
    /\b(?:lung\s+sounds?|lung\s+auscultat\w*|thoracic\s+auscultat\w*|thoracic\s+percuss\w*|respiratory\s+auscultat\w*|chest\s+auscultat\w*|chest\s+sounds?|pulmonary\s+auscultat\w*)\b/i.test(
      normUserAscii,
    );

  const userAskedOnlyRespRate =
    /\b(?:respiratory\s+rate|resp(?:iration)?\s+rate|breathing\s+rate|\brr\b)\b/i.test(normUserAscii) &&
    !userHasRebreathing &&
    !userHasTracheal &&
    !userHasSinus &&
    !userHasNasal &&
    !userHasLungAuscultation &&
    !/\b(?:respiratory\s+(?:exam|system|auscultat|findings|tract|sounds))\b/i.test(normUserAscii);

  if (labelIsRespiratoryExam && userAskedOnlyRespRate) {
    return false;
  }
  const userHasRespRate =
    /\b(?:respiratory\s+rate|resp(?:iration)?\s+rate|breathing\s+rate|respiration\s+count|\brr\b|\btpr\b|vitals?|vital\s+signs?|breaths?(?:\s+per\s+min)?|respiratory\s+and\s+heart\s+rate|heart\s+and\s+respiratory\s+rate)\b/i.test(
      normUserAscii,
    );
  if (labelIsRespiratoryRate && (userHasLungAuscultation || /\brespiratory\s+effort\b/i.test(normUserAscii)) && !userHasRespRate) {
    return false;
  }

  const labelIsTracheal = /\b(?:trachea(?:l)?|windpipe|cough\s+reflex|upper\s+airway)\b/.test(normLabel);
  const labelIsRebreathing = /\brebreath|\bbag\s+test\b/.test(normLabel);
  const labelIsSinus = /\b(?:sinus(?:es)?|paranasal|facial\s+percuss)/.test(normLabel);
  const labelIsNasal = /\b(?:nasal|nostrils?|nares)\b/.test(normLabel);
  const labelIsAbdominal = /\b(?:abdom\w*|gut|bowel|gastrointestin\w*|gi|borborygm\w*|rumen)\b/.test(normLabel);
  const labelIsLaryngeal = /\b(?:laryn\w*|pharyn\w*|guttural)\b/.test(normLabel);

  // Strict sub-exam isolation so asking for "respiratory auscultation" releases ONLY
  // lung/thoracic auscultation at rest — never Tracheal auscultation, Rebreathing bag,
  // Sinus percussion, Nasal discharge, Abdominal auscultation, or Larynx unless requested.
  if (labelIsTracheal) return userHasTracheal;
  if (labelIsRebreathing) return userHasRebreathing;
  if (labelIsSinus) return userHasSinus;
  if (labelIsNasal) return userHasNasal;

  if (userHasRebreathing) {
    if (labelIsRespiratoryExam && normValue.includes("rebreath")) {
      return true;
    }
  }
  if (userHasTracheal) {
    if (labelIsRespiratoryExam && normValue.includes("trachea")) {
      return true;
    }
  }
  if (userHasSinus) {
    if (
      (labelIsRespiratoryExam || normLabel.includes("head") || normLabel.includes("upper airway")) &&
      normValue.includes("sinus")
    ) {
      return true;
    }
  }
  if (userHasNasal) {
    if (labelIsRespiratoryExam && normValue.includes("nasal")) {
      return true;
    }
  }
  if (userHasLungAuscultation && labelIsRespiratoryExam && !labelIsAbdominal && !labelIsLaryngeal) {
    if (
      normLabel.includes("auscultat") ||
      normLabel.includes("lung") ||
      normLabel.includes("thoracic") ||
      normLabel.includes("pulmonary") ||
      normLabel === "respiratory"
    ) {
      return true;
    }
  }

  const labelWords = words(entryLabel).filter((word) => !GENERIC_EXAM_WORDS.has(word));
  if (labelWords.length === 0) return false;
  if (labelWords.every((word) => entryMatchesUserText(word, normUserForTracheal))) {
    return true;
  }
  if (
    labelWords.some((w) => w.startsWith("musc")) &&
    normUserForTracheal.includes("musc")
  ) {
    return true;
  }
  if (labelIsDigital && userHasDigital) {
    return true;
  }
  if (labelIsPeripheralPulse && userHasPeripheralPulse) {
    return true;
  }
  return false;
}


export function extractDiagPairs(diagText: string): FindingsEntry[] {
  const sanitized = sanitizeDiagnosticText(diagText);
  const entries: FindingsEntry[] = [];

  // 1. Try parsing full JSON if possible
  try {
    const parsed = JSON.parse(sanitized);
    if (typeof parsed === "object" && parsed !== null) {
      function traverse(obj: Record<string, unknown>, parentKey = "") {
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === "object" && v !== null && !Array.isArray(v)) {
            traverse(v as Record<string, unknown>, k);
          } else {
            entries.push({
              label: k.replace(/_/g, " ").trim(),
              value: String(v || "").trim(),
              category: parentKey,
            });
          }
        }
      }
      traverse(parsed);
      if (entries.length > 0) return entries;
    }
  } catch {
    // Not valid JSON, continue with regex/line parsing
  }

  // 2. Regex for JSON-like blocks with category context (e.g. "bloodwork": { ... }, "ultrasound_left_side": { ... })
  const blockRe = /["']([a-z0-9_\- ]{2,48})["']\s*:\s*\{([^}]+)\}/gi;
  let bMatch: RegExpExecArray | null;
  while ((bMatch = blockRe.exec(sanitized))) {
    const parentKey = bMatch[1].replace(/_/g, " ").trim();
    const blockBody = bMatch[2];
    const itemRe = /["']([a-z0-9_\- ]{2,48})["']\s*:\s*["']([^"']*)["']/gi;
    let iMatch: RegExpExecArray | null;
    while ((iMatch = itemRe.exec(blockBody))) {
      entries.push({
        label: iMatch[1].replace(/_/g, " ").trim(),
        value: iMatch[2].trim(),
        category: parentKey,
      });
    }
  }

  // Also extract flat quoted pairs not inside blocks
  const flatItemRe = /["']([a-z0-9_\- ]{2,48})["']\s*:\s*["']([^"']*)["']/gi;
  let fMatch: RegExpExecArray | null;
  while ((fMatch = flatItemRe.exec(sanitized))) {
    const label = fMatch[1].replace(/_/g, " ").trim();
    if (!entries.some((e) => e.label.toLowerCase() === label.toLowerCase())) {
      entries.push({
        label,
        value: fMatch[2].trim(),
        category: "",
      });
    }
  }

  if (entries.length > 0) return entries;

  // 3. Markdown / Pipe tables & Bullet lists
  // Walk line-by-line so headings directly above a pipe table (e.g. "Tracheal Wash" or
  // "Haematology (Day 2)") stay attached as `currentCategory` while contiguous pipe rows
  // are parsed cleanly via `parseMarkdownPipeTableLines` (preserving empty Units cells
  // and dropping educator `Note` columns).
  const rawLines = sanitized.split(/\r?\n/);
  let currentCategory = "";
  let lineIdx = 0;
  while (lineIdx < rawLines.length) {
    const line = rawLines[lineIdx];
    if (line.includes("|")) {
      const pipeBlock: string[] = [];
      while (lineIdx < rawLines.length && rawLines[lineIdx].includes("|")) {
        pipeBlock.push(rawLines[lineIdx]);
        lineIdx += 1;
      }
      const { entries: pipeEntries } = parseMarkdownPipeTableLines(
        pipeBlock.join("\n"),
        currentCategory,
      );
      for (const pe of pipeEntries) {
        entries.push({
          label: pe.label,
          value: pe.value,
          category: pe.category || currentCategory,
          ...(pe.referenceRange ? { referenceRange: pe.referenceRange } : {}),
        });
      }
      continue;
    }
    lineIdx += 1;
    {
      const trimmedPlain = line.trim().replace(/\*\*/g, "");
      if (!trimmedPlain) continue;
      const headerMatch = trimmedPlain.match(
        /^(?:#+\s*|[-*•]\s*)?(?:(?:stage|part)\s+\d+\s*[:.\-–—]\s*)?(?:(?:parasitology|initial\s+investigations?|investigations?|diagnostics?)\s*[:/\-–—]\s*)?([A-Z\s]{3,32}|CBC|Biochemistry|Serum\s+Biochemistry|Ha?ematology|Urinalysis|Coagulation|Blood\s+Gas|FWEC(?:\s*\([^)]{2,40}\))?|FEC(?:\s*\([^)]{2,40}\))?|Fa?ecal\s+(?:Worm\s+)?Egg\s+Count(?:\s*\([^)]{2,40}\))?|Fa?ecal\s+Count(?:\s*\([^)]{2,40}\))?|Fa?ecal\s+(?:Flotation|Parasitology)|(?:Modified\s+(?:Wisconsin[- ])?)?McMaster(?:\s+(?:Fa?ecal\s+(?:Worm\s+)?)?Egg\s+Count|\s+Test)?|Baermann(?:\s+(?:Test|Sedimentation))?|Tracheal\s+(?:Wash|Aspirate)(?:\s+Cytology)?|Broncho[\s-]*Alveolar\s+Lavage(?:\s*\(BAL\))?(?:\s+Cytology)?|BALF?(?:\s+Cytology)?|Peritoneal\s+Fluid(?:\s+Analysis)?|Pleural\s+Fluid(?:\s+Analysis)?|Synovial\s+Fluid(?:\s+Analysis)?|(?:Cerebrospinal\s+Fluid|CSF)(?:\s+Analysis)?|Endoscopy|Radiographs?|Ultrasound|Cytology|PCR|Bacterial\s+Culture)(?:\s+results?)?(?:\s*[—–-]\s*\d+\s*min(?:ute)?s?)?:?$/i,
      );
      if (headerMatch) {
        currentCategory = headerMatch[1].trim();
        continue;
      }
      const isSpecificTestCategory =
        /\b(?:fwec|fec|fa?ecal\s+(?:worm\s+)?egg|fa?ecal\s+count|fa?ecal\s+(?:flotation|parasitology)|mcmaster|baermann|trach(?:eal)?\s+(?:wash|aspirate)|broncho[\s-]*alveolar\s+lavage|bal\b|balf\b|endoscop|radiograph|ultrasound|cytology|pcr\b|bacterial\s+culture)/i.test(
          currentCategory,
        );
      // Check whole-line no-colon specialised diagnostic formats BEFORE splitting on ` - `
      // so lines like "FWEC - 0 epg (no strongyle eggs)" or "Faecal worm egg count - negative"
      // are never split apart and discarded.
      const wholeLinePart = trimmedPlain.replace(/^[-*•]\s*/, "").trim();
      const noColonSpecialTestRe =
        /^(fa?ecal\s+(?:worm\s+)?egg\s+count(?:\s*\((?:fwec|fec)\))?|fa?ecal\s+count(?:\s*\((?:fwec|fec)\))?|fwec(?:\s*\([^)]{2,40}\))?|fec|strongyle\s+eggs?(?:\s+count)?|parascaris\s+eggs?|mcmaster(?:\s+fa?ecal\s+egg\s+count)?|baermann(?:\s+(?:test|sedimentation))?|trach(?:eal)?\s+(?:wash|aspirate)|broncho[\s-]*alveolar\s+lavage(?:\s*\(bal\))?|balf?(?:\s+cytology)?)\s*(?:[=—–-]\s*|\s+(?=(?:[<>≤≥~≈]?\s*\d|negative|positive|none|no\s+|zero|nil|absent|present|normal|wnl|low|moderate|high|mild|marked|detected|undetected|dictyocaulus|strongyle|parascaris|cyathostomin|larva|eggs?|neutrophil|eosinophil|macrophage)))/i;
      const wholeNoColonMatch = !wholeLinePart.includes(":")
        ? wholeLinePart.match(noColonSpecialTestRe)
        : null;
      if (wholeNoColonMatch) {
        const lbl = wholeNoColonMatch[1].trim();
        const rawRest = wholeLinePart.slice(wholeNoColonMatch[0].length).trim();
        const cleanedVal = stripUrlsAndCitations(rawRest);
        if (cleanedVal && !cleanedVal.includes("?") && !isResourceOrUrlEntry(lbl, cleanedVal)) {
          entries.push({
            label: lbl,
            value: cleanedVal,
            category: currentCategory || lbl,
          });
          continue;
        }
      }
      const parts = trimmedPlain.replace(/\r?\n/g, " - ").split(/\s-\s+/);
      for (const partRaw of parts) {
        const part = partRaw.trim().replace(/^[-*•]\s*/, "");
        if (!part) continue;
        const colonIdx = part.indexOf(":");
        // Guard against matching ":" inside a URL like "https://..." when there is no label colon
        const colonIsUrlScheme =
          colonIdx > 0 && /^https?:\/\//i.test(part.slice(Math.max(0, colonIdx - 5)));
        if (colonIdx > 0 && colonIdx <= 60 && !colonIsUrlScheme) {
          const label = part.slice(0, colonIdx).trim();
          const value = stripUrlsAndCitations(part.slice(colonIdx + 1).trim());
          // Standalone section headers like "Tracheal wash:" or "FWEC:" have no value;
          // treat them as category context instead of emitting empty bogus diagnostic entries.
          if (!value) {
            if (label.length >= 2 && !isResourceOrUrlEntry(label, "")) {
              currentCategory = label;
            }
            continue;
          }
          entries.push({
            label,
            value,
            category: currentCategory,
          });
          continue;
        }

        // Handle no-colon specialised diagnostic lines (e.g. "FWEC 350 epg",
        // "Faecal worm egg count — 0 epg (<200)", "Baermann test = Dictyocaulus larvae seen")
        const noColonTestMatch = part.match(noColonSpecialTestRe);
        if (noColonTestMatch) {
          const lbl = noColonTestMatch[1].trim();
          const rawRest = part.slice(noColonTestMatch[0].length).trim();
          const cleanedVal = stripUrlsAndCitations(rawRest);
          if (cleanedVal && !cleanedVal.includes("?") && !isResourceOrUrlEntry(lbl, cleanedVal)) {
            entries.push({
              label: lbl,
              value: cleanedVal,
              category: currentCategory || lbl,
            });
          }
          continue;
        }

        // Pair a plain result line sitting directly beneath a specific test heading
        // (e.g. "Faecal worm egg count\n0 epg — no strongyle eggs seen").
        if (isSpecificTestCategory && !part.includes("?")) {
          const cleanedVal = stripUrlsAndCitations(part);
          if (
            (cleanedVal.length >= 2 || /\d/.test(cleanedVal)) &&
            cleanedVal.length <= 280 &&
            !isResourceOrUrlEntry("", cleanedVal) &&
            !/^(?:ask|prompt|quiz|discuss|tell|explain|do\s+not|never|if\s+the\s+student|when\s+the\s+student|tutor|teaching|learning|objective|note|hint|timing|duration|suggested)\b/i.test(
              cleanedVal,
            ) &&
            /(?:\d|\b(?:epg|eggs?|negative|positive|none|no\s+(?:eggs?|ova|larva\w*|parasites?|worm\w*|strongyle\w*|growth|abnormalit\w*)|nil|zero|normal|wnl|unremarkable|larva\w*|strongyle\w*|dictyocaulus|parascaris|cyathostomin\w*|eosinophil\w*|neutrophil\w*|macrophage\w*|mucus|bacteria|detected|seen|observed|identified|within\s+normal)\b)/i.test(
              cleanedVal,
            )
          ) {
            const existingIdx = entries.findIndex(
              (e) =>
                e.label.toLowerCase() === currentCategory.toLowerCase() &&
                e.category?.toLowerCase() === currentCategory.toLowerCase(),
            );
            if (existingIdx !== -1) {
              entries[existingIdx] = {
                ...entries[existingIdx],
                value: `${entries[existingIdx].value}; ${cleanedVal}`.slice(0, 500),
              };
            } else {
              entries.push({
                label: currentCategory,
                value: cleanedVal,
                category: currentCategory,
              });
            }
          }
        }
      }
    }
  }

  return entries;
}

const GENERIC_DIAG_QUALIFIERS = new Set([
  "total",
  "serum",
  "plasma",
  "blood",
  "count",
  "level",
  "levels",
  "panel",
  "percent",
  "percentage",
  "ratio",
  "concentration",
  "activity",
  "index",
  "admission",
  "initial",
  "repeat",
  "follow",
  "day",
  "sample",
  "fluid",
]);

function diagnosticEntryMatchesUserText(entryLabel: string, userText: string): boolean {
  const normLabel = normalizeForMatch(entryLabel);
  const normUser = normalizeForMatch(userText);
  if (!normLabel || !normUser) return false;

  // Exact whole-phrase label match (e.g. "total protein", "urea", "serum amyloid a")
  if (normLabel.length >= 3 && new RegExp(`(?:^| )${escapeRegExp(normLabel)}(?:s|es)?(?:$| )`).test(normUser)) {
    return true;
  }

  const allWords = words(entryLabel).filter((w) => !GENERIC_EXAM_WORDS.has(w));
  const specificWords = allWords.filter((w) => !GENERIC_DIAG_QUALIFIERS.has(w));
  if (specificWords.length === 0) return false;

  const userWordSet = new Set(normUser.split(" ").filter(Boolean));
  const userWordList = Array.from(userWordSet);

  // Require ALL specific non-qualifier words in the analyte label to appear in the user's request
  // (e.g. "Total Protein" -> must mention "protein"; "Tracheal wash" -> must mention BOTH "tracheal" AND "wash").
  return specificWords.every((sw) => {
    if (sw.length <= 4) {
      return userWordSet.has(sw) || userWordSet.has(`${sw}s`);
    }
    return userWordList.some(
      (uw) => uw === sw || uw === `${sw}s` || uw === `${sw}es` || (sw.length >= 6 && uw.startsWith(sw)),
    );
  });
}

export function matchDiagnosticFinding(
  entry: FindingsEntry,
  userDiagKeys: Set<string>,
  userText: string,
  isAll: boolean,
  isBloodwork: boolean
): boolean {
  if (isAll) return true;

  const entryComp = detectLabCompartment(entry.label, entry.category);
  const entryDiagKeys = findMatchingSynonymKeys(entry.label, DIAG_SYNONYMS);

  // Strict compartment isolation for non-blood fluids, parasitology, imaging, and microbiology:
  // A Tracheal Wash "Neutrophils" row or CSF "Glucose" row MUST NEVER match when the student
  // only requested bloodwork / Haematology / Biochemistry or blood "Neutrophils"/"Glucose"!
  if (NON_BLOOD_FLUID_COMPARTMENTS.has(entryComp)) {
    const nonBloodKeyMatch = [...entryDiagKeys].some(
      (k) => !BLOOD_DIAG_KEYS.has(k) && userDiagKeys.has(k),
    );
    const nonBloodPanelMatch = [...userDiagKeys].some(
      (pk) => !BLOOD_DIAG_KEYS.has(pk) && doesEntryBelongToPanel(entry.label, pk, entry.category),
    );
    // Only allow label-vocabulary match for a non-blood row when the label itself carries
    // its non-blood modality (e.g. "Abdominal radiographs", "Tracheal wash"), NOT bare
    // shared analyte names like "Neutrophils", "Protein", or "Glucose".
    const labelCarriesOwnModality = detectLabCompartment(entry.label) === entryComp;
    const vocabMatch = labelCarriesOwnModality && diagnosticEntryMatchesUserText(entry.label, userText);
    return nonBloodKeyMatch || nonBloodPanelMatch || vocabMatch;
  }

  const keyMatch = [...entryDiagKeys].some((k) => userDiagKeys.has(k));
  const panelMatch = [...userDiagKeys].some((pk) => doesEntryBelongToPanel(entry.label, pk, entry.category));
  const vocabMatch = diagnosticEntryMatchesUserText(entry.label, userText);
  const bloodworkMatch =
    isBloodwork &&
    (entryDiagKeys.has("cbc") ||
      entryDiagKeys.has("chem") ||
      entryDiagKeys.has("pcv_tpp") ||
      entryDiagKeys.has("electrolytes") ||
      entryDiagKeys.has("blood_gas") ||
      doesEntryBelongToPanel(entry.label, "chem", entry.category) ||
      doesEntryBelongToPanel(entry.label, "cbc", entry.category) ||
      doesEntryBelongToPanel(entry.label, "electrolytes", entry.category) ||
      doesEntryBelongToPanel(entry.label, "blood_gas", entry.category));

  return keyMatch || panelMatch || vocabMatch || bloodworkMatch;
}

// Prettify raw record keys ("respiratory_rate" -> "Respiratory Rate").
export function prettifyLabel(label: string): string {
  return capitalizeLabel(String(label || "").replace(/_+/g, " ").trim());
}

// Stored records sometimes contain clarifying questions, prompt fragments, or
// pure external URL/resource links — never patient findings.
// Strips inline URLs/citations FIRST so genuine measurements with an attached
// citation (e.g. "250 epg (see Moredun https://...)") are NOT dropped as garbage!
export function isGarbageEntry(label: string, value: string): boolean {
  const rawLabel = String(label || "").trim();
  const rawValue = String(value || "").trim();
  if (`${rawLabel} ${rawValue}`.includes("?")) return true;
  // Never dump raw unparsed Markdown pipe tables into the Result Panel
  if (rawLabel.includes("|") || (rawValue.match(/\|/g) ?? []).length >= 3) return true;
  if (isResourceOrUrlEntry(rawLabel, "")) return true;
  if (rawValue) {
    const strippedVal = stripUrlsAndCitations(rawValue);
    if (!strippedVal) return true;
    if (isResourceOrUrlEntry(rawLabel, strippedVal)) return true;
  } else if (isResourceOrUrlEntry(rawLabel, rawValue)) {
    return true;
  }
  if (/which\s+specific|do you want to know|please (ask|specify)|tell me what/i.test(`${rawLabel} ${rawValue}`)) {
    return true;
  }
  return false;
}

export function extractFindingsFromDescription(description: string, condition = ""): FindingsEntry[] {
  const combined = `${description || ""}\n${condition || ""}`.trim();
  if (!combined) return [];

  const entries: FindingsEntry[] = [];
  const sentences = combined
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // 1. Muscle palpation / tone / soreness
  const muscleRegex = /(?:epaxial|gluteal|hindquarter|lumbar|neck|shoulder)?\s*(?:muscles?|musculature|muscle tone|muscle palpation)[^.\n;]*(?:hard|firm|tense|rigid|spasm|cramp|fasciculat\w*|painful|sore|stiff|swollen|tender|hyperton\w*|atroph\w*)[^.\n;]*/i;
  const muscleRegexAlt = /(?:hard|firm|tense|rigid|painful|sore|stiff|swollen|tender|cramped)\s+(?:epaxial|gluteal|hindquarter|lumbar|neck|shoulder)?\s*(?:muscles?|musculature)[^.\n;]*/i;

  for (const s of sentences) {
    const m = s.match(muscleRegex) || s.match(muscleRegexAlt);
    if (m) {
      entries.push({
        label: "Musculoskeletal / Muscle palpation",
        value: s.replace(/^[-*•\s]+/, "").trim(),
      });
      break;
    }
  }

  // 2. Gait & Locomotion
  const gaitRegex = /(?:reluctance|reluctant|refuses?|refusal|unwilling)\s+to\s+(?:move|walk|bear weight)|stiff\s+gait|lameness|short-strided/i;
  for (const s of sentences) {
    if (gaitRegex.test(s)) {
      entries.push({
        label: "Gait & Locomotion",
        value: s.replace(/^[-*•\s]+/, "").trim(),
      });
      break;
    }
  }

  // 3. Sweating / Integument
  const sweatRegex = /\b(?:profuse(?:ly)?\s+sweating|sweating|patchy\s+sweat|tacky\s+coat)\b/i;
  for (const s of sentences) {
    if (sweatRegex.test(s)) {
      entries.push({
        label: "Integument / Sweating",
        value: s.replace(/^[-*•\s]+/, "").trim(),
      });
      break;
    }
  }

  return entries;
}

export const EQUINE_NORMAL_PHYSICAL_BASELINES: Record<string, { label: string; value: string }> = {
  pulse: {
    label: "Pulse",
    value: "Strong, regular, synchronous with heartbeat (facial / transverse facial artery)",
  },
  digital_pulse: {
    label: "Digital pulse",
    value: "Normal (faint, equal in all 4 feet, no bounding or increased pulsation)",
  },
  gut_sounds: {
    label: "Gut sounds",
    value: "Present in all 4 quadrants (normal borborygmi every 10–20 seconds)",
  },
  musculoskeletal: {
    label: "Musculoskeletal / Muscle palpation",
    value: "Normal muscle tone throughout, soft and non-painful on palpation, no fasciculations",
  },
  temperature: {
    label: "Rectal temperature",
    value: "37.8 °C (100.0 °F)",
  },
  respiratory_rate: {
    label: "Respiratory rate",
    value: "12 breaths/min (resting, eupneic)",
  },
  heart_rate: {
    label: "Heart rate",
    value: "36 bpm (regular rhythm)",
  },
  capillary_refill_time: {
    label: "Capillary refill time",
    value: "< 2 seconds",
  },
  mucous_membranes: {
    label: "Mucous membranes",
    value: "Pink, moist",
  },
  hydration: {
    label: "Hydration",
    value: "Normal skin turgor (< 2s skin tent), moist gums",
  },
};

function cleanValue(value: string): string {
  return String(value || "")
    .replace(/^["'`,.\s-]+/, "")
    .replace(/["'`,\s]+$/, "")
    .trim();
}

const CANONICAL_DISPLAY_LABELS: Record<string, string> = {
  temperature: "Temperature",
  heart_rate: "Heart rate",
  respiratory_rate: "Respiratory rate",
  pulse: "Pulse",
  digital_pulse: "Digital pulses",
  blood_pressure: "Blood pressure",
  mucous_membranes: "Mucous membranes",
  capillary_refill_time: "Capillary refill time",
  hydration: "Hydration",
  thoracic_auscultation: "Respiratory / thoracic auscultation",
  tracheal_auscultation: "Tracheal auscultation",
  rebreathing: "Rebreathing bag examination",
  sinus_percussion: "Sinus percussion",
  nasal_discharge: "Nasal discharge",
  lymph_nodes: "Lymph nodes",
  demeanour: "Demeanour",
  abdomen: "Abdominal palpation",
  gut_sounds: "Gut sounds",
  musculoskeletal: "Musculoskeletal / muscle palpation",
  rectal_palpation: "Rectal examination",
  nasogastric_intubation: "Nasogastric intubation",
  abdominocentesis: "Abdominocentesis",
  neurological: "Neurological examination",
  eyes: "Ophthalmic examination",
  skin: "Skin & coat",
  oral: "Oral examination",
  cardiac_auscultation: "Cardiac auscultation",
  thoracic_percussion: "Thoracic percussion",
  respiratory_effort: "Respiratory effort",
  body_condition: "Body condition score",
  jugular_refill: "Jugular refill",
  gait: "Gait / lameness",
  larynx: "Laryngeal / throat palpation",
  spo2: "Oxygen saturation (SpO2)",
  urine_output: "Urine output",
};

const DIAG_DISPLAY_LABELS: Record<string, string> = {
  xray: "Radiographs / X-ray",
  ultrasound: "Ultrasound",
  ecg: "ECG",
  endoscopy: "Endoscopy",
  scintigraphy: "Scintigraphy",
  mri: "MRI",
  ct: "CT",
  biopsy: "Biopsy / Histopathology",
  baermann: "Baermann test",
  fwec: "Faecal worm egg count (FWEC)",
  tracheal_wash: "Tracheal wash",
  bal: "Bronchoalveolar lavage (BAL)",
  peritoneal_fluid: "Peritoneal fluid analysis",
  pleural_fluid: "Pleural fluid analysis",
  synovial_fluid: "Synovial fluid analysis",
  csf: "Cerebrospinal fluid (CSF)",
  cytology: "Fluid cytology",
  bacteriology: "Bacteriology",
  pcr_serology: "PCR / Serology",
};

async function loadNurseReferenceProfile(
  db: unknown,
  caseId: string,
  speciesKey: string | null,
): Promise<(NurseReferenceProfile & { behaviorPrompt?: string | null }) | null> {
  const client = db as { from?: (table: string) => any } | null;

  // Start from the canonical default species seed (when available for this species),
  // then overlay case_personas snapshot, then overlay live nurse_specializations
  // so admin-saved ranges ALWAYS win while newly added standard analytes (e.g. Albumin,
  // Globulin, Eosinophils) still resolve cleanly within species normal limits.
  const seed = speciesKey ? getDefaultNurseSpecialization(speciesKey) : null;
  let vitalRanges: Record<string, string> = seed ? { ...seed.vital_reference_ranges } : {};
  let labRanges: Record<string, string> = seed ? { ...seed.lab_reference_ranges } : {};
  let bundledTests: Record<string, string[]> | null =
    (seed?.metadata?.bundled_tests as Record<string, string[]> | undefined) ?? null;
  let resolvedSpecies: string | null = seed?.species_key ?? speciesKey;
  let behaviorPrompt: string | null = null;
  let foundAny = Boolean(seed);

  if (client && typeof client.from === "function") {
    try {
      const { data: personaRow } = await client
        .from("case_personas")
        .select("metadata, behavior_prompt")
        .eq("case_id", caseId)
        .eq("role_key", "veterinary-nurse")
        .maybeSingle();
      if (typeof (personaRow as { behavior_prompt?: unknown } | null)?.behavior_prompt === "string") {
        behaviorPrompt = (personaRow as { behavior_prompt: string }).behavior_prompt;
      }
      const spec = extractSpecializationFromMetadata(
        (personaRow as { metadata?: Record<string, unknown> | null } | null)?.metadata,
      );
      if (spec) {
        if (spec.vitalReferenceRanges && Object.keys(spec.vitalReferenceRanges).length > 0) {
          vitalRanges = { ...vitalRanges, ...spec.vitalReferenceRanges };
          foundAny = true;
        }
        if (spec.labReferenceRanges && Object.keys(spec.labReferenceRanges).length > 0) {
          const isLegacyEquineSnapshot =
            (speciesKey === "equine" || spec.speciesKey?.trim().toLowerCase() === "equine") &&
            isLegacyEquineSeedLabRanges(spec.labReferenceRanges);
          labRanges = isLegacyEquineSnapshot
            ? mergeRestoredEquineLabRanges(spec.labReferenceRanges, labRanges)
            : { ...labRanges, ...spec.labReferenceRanges };
          foundAny = true;
        }
        if (spec.bundledTests && Object.keys(spec.bundledTests).length > 0) {
          bundledTests = spec.bundledTests;
        }
        if (spec.speciesKey) resolvedSpecies = spec.speciesKey;
      }
    } catch {
      // Non-blocking fallback when case_personas query isn't supported in minimal mocks
    }

    if (speciesKey) {
      try {
        const nurse = await getNurseForSpecies(client as any, speciesKey);
        if (nurse) {
          if (nurse.vitalReferenceRanges && Object.keys(nurse.vitalReferenceRanges).length > 0) {
            vitalRanges = { ...vitalRanges, ...nurse.vitalReferenceRanges };
            foundAny = true;
          }
          if (nurse.labReferenceRanges && Object.keys(nurse.labReferenceRanges).length > 0) {
            labRanges = { ...labRanges, ...nurse.labReferenceRanges };
            foundAny = true;
          }
          if (nurse.bundledTests && Object.keys(nurse.bundledTests).length > 0) {
            bundledTests = nurse.bundledTests;
          }
          if (nurse.speciesKey) resolvedSpecies = nurse.speciesKey;
        }
      } catch {
        // Non-blocking fallback
      }
    }
  }

  if (!foundAny && !behaviorPrompt) return null;
  return {
    speciesKey: resolvedSpecies,
    vitalReferenceRanges: Object.keys(vitalRanges).length > 0 ? vitalRanges : null,
    labReferenceRanges: Object.keys(labRanges).length > 0 ? labRanges : null,
    bundledTests,
    ...(behaviorPrompt ? { behaviorPrompt } : {}),
  };
}

const CONVERSATIONAL_ONLY_RE =
  /^(?:(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok|okay|yes|no|sure|please|go\s+ahead|great|perfect|awesome|cheers|recorded|sarah|amanda|nurse|doctor|i\s+want\s+to\s+know|can\s+you\s+(?:tell|give|show|check)\s+me|let'?s\s+(?:start|begin)|um+|uh+|er+|ah+|sorry|pardon|repeat|read\s+(?:it|that|them)\s+(?:out|aloud)|it'?s?\s+not\s+(?:showing|there|in\s+the\s+panel))[\s.,!?]*)+$/i;

/**
 * Decides whether a request actually needs the ~1-3 s LLM semantic matcher,
 * allowing standard English exam/lab queries to return immediately (~1 ms)
 * via our deterministic parser + species normal-range simulator.
 */
const SHORT_DOMAIN_STEMS = new Set([
  "egg",
  "epg",
  "fec",
  "bal",
  "pcr",
  "ecg",
  "ekg",
  "saa",
  "wbc",
  "rbc",
  "pcv",
  "hct",
  "ast",
  "ggt",
  "alp",
  "alt",
  "sdh",
  "ldh",
  "bun",
  "usg",
]);

const GENERIC_RESULT_SUBLABEL_RE =
  /^(?:results?|findings?|outcome|summary|report|value|count|interpretation|status|notes?)$/i;

function diagEntryIdentityKey(label: string, category?: string): string {
  const labelNorm = normalizeForMatch(label);
  if (!labelNorm) return "";
  const repeatQ = extractRepeatQualifier(category ?? "") ?? extractRepeatQualifier(label);
  const repeatSuffix = repeatQ ? `@${repeatQ.slug}` : "";
  const comp = detectLabCompartment(label, category);
  const compartment = comp === "blood" ? "" : comp + ":";
  const categoryKey = category && GENERIC_RESULT_SUBLABEL_RE.test(labelNorm)
    ? normalizeForMatch(category) + ":" : "";
  const bedside = isBedsideBloodPanel(category ?? "") ? ":bedside" : "";
  return `${compartment}${categoryKey}${labelNorm}${repeatSuffix}${bedside}`;
}

const PROSE_FALLBACK_DIAG_PATTERNS: Record<string, RegExp> = {
  fwec: /\b(?:fwec|fec\b|fa?ecal\s+(?:worm\s+)?egg\s+count|fa?ecal\s+count|worm\s+egg\s+count|eggs?\s*(?:per|\/)\s*g|\bepg\b|mcmaster|strongyle\s+eggs?)\b/i,
  baermann: /\b(?:ba?ermann|dictyocaulus\s+arnfieldi|lungworm\s+larva\w*)\b/i,
  tracheal_wash: /\b(?:trach(?:eal)?\s+(?:wash|aspirate)|transtracheal\s+(?:wash|aspirate)|\bttw\b|\btta\b)\b/i,
  bal: /\b(?:broncho[\s-]*alveolar\s+lavage|\bbal\b|\bbalf\b)\b/i,
  cytology: /\b(?:cytolog\w*)\b/i,
  bacteriology: /\b(?:bacterial\s+culture|bacterial\s+c\s*(?:&|and)\s*s|bacteriolog\w*|culture\s+and\s+sensitivity|microbiolog\w*)\b/i,
  pcr_serology: /\b(?:nasopharyngeal\s+swab|nasal\s+swab|\bpcr\b|serolog\w*|\belisa\b|coggins)\b/i,
  biopsy: /\b(?:biops\w*|histopath\w*)\b/i,
  mri: /\b(?:mri|magnetic\s+resonance)\b/i,
  ct: /\b(?:ct\s+scan|computed\s+tomograph\w*)\b/i,
  scintigraphy: /\b(?:scintigraph\w*|bone\s+scan)\b/i,
  xray: /\b(?:radiograph\w*|x\s*-?\s*rays?)\b/i,
  ultrasound: /\b(?:ultrasound|sonogram|echocardiograph\w*)\b/i,
  endoscopy: /\b(?:endoscop\w*|bronchoscop\w*|tracheoscop\w*|guttural\s+pouch\s+endoscop\w*)\b/i,
};

const PROSE_FACTUAL_RESULT_SIGNAL_RE =
  /(?:\d|\b(?:epg|negative|positive|none|no\s+(?:eggs?|ova|larva\w*|strongyle\w*|parasites?|worm\w*|growth|significant\s+growth|abnormalit\w*|lesions?)|nil|zero|normal|wnl|unremarkable|detected|undetected|seen|observed|identified|absent|present|low|moderate|high|mild|marked|eosinophil\w*|neutrophil\w*|macrophage\w*|strongyle\w*|dictyocaul\w*|larva\w*|growth|within\s+normal)\b)/i;

const PROSE_NON_RESULT_INSTRUCTION_RE =
  /\b(?:do\s+not\s+(?:ask|explain|quiz|interpret|speak|release|volunteer)|never\s+(?:ask|explain|quiz|interpret|read\s+out|volunteer)|ask\s+the\s+student|tell\s+the\s+student|direct\s+the\s+student|click\s+the\s+nurse|next\s+stage|learning\s+objective|if\s+the\s+student|when\s+the\s+student|would\s+you\s+like|consider\s+(?:a|an|running|performing)|recommend(?:ed)?\s+(?:to|for|if)|should\s+be\s+(?:performed|run|ordered|collected)|collect\s+\d|submit\s+\d|used\s+to\s+detect|not\s+(?:recorded|available|performed|run|unlocked))\b/i;

/**
 * Deterministic prose fallback strictly for explicitly requested specialised
 * diagnostics (e.g. FWEC, Baermann) authored as narrative sentences inside
 * `details`, `diagnostic_findings`, or persona/stage instructions when
 * structured `label: value` parsing missed them.
 */
function extractProseDiagnosticFromCorpus(
  diagKey: string,
  corpusTexts: readonly string[],
): FindingsEntry | null {
  const testRe = PROSE_FALLBACK_DIAG_PATTERNS[diagKey];
  if (!testRe) return null;
  const displayLabel = DIAG_DISPLAY_LABELS[diagKey] ?? capitalizeLabel(diagKey.replace(/_/g, " "));

  for (const src of corpusTexts) {
    if (!src || !src.trim()) continue;
    const rawLines = src.split(/\r?\n/);
    for (let i = 0; i < rawLines.length; i++) {
      const cleanedLine = stripUrlsAndCitations(rawLines[i].replace(/\*\*/g, "").trim());
      if (!cleanedLine || cleanedLine.includes("?")) continue;
      if (isResourceOrUrlEntry("", cleanedLine)) continue;
      if (!testRe.test(cleanedLine)) continue;

      // Split long paragraphs into individual sentences so we only pull the
      // factual sentence describing the requested test (never neighboring tests).
      const sentences = cleanedLine
        .split(/(?<=[.!])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const sentence of sentences) {
        if (sentence.includes("?")) continue;
        if (PROSE_NON_RESULT_INSTRUCTION_RE.test(sentence)) continue;
        if (isNonClinicalCommentaryOrMetadata("", sentence)) continue;
        if (!testRe.test(sentence)) continue;
        if (PROSE_FACTUAL_RESULT_SIGNAL_RE.test(sentence) && sentence.length <= 320) {
          // Strip redundant leading test title ("FWEC: ..." / "Faecal worm egg count - ...")
          const trimmedVal = sentence
            .replace(
              /^(?:[-*•]\s*)?(?:fa?ecal\s+(?:worm\s+)?egg\s+count(?:\s*\([^)]{2,30}\))?|fa?ecal\s+count|fwec(?:\s*\([^)]{2,30}\))?|fec|ba?ermann(?:\s+test)?|trach(?:eal)?\s+(?:wash|aspirate)|broncho[\s-]*alveolar\s+lavage(?:\s*\(bal\))?|bal|cytology|bacterial\s+culture)\s*(?:[:=—–-]\s*|(?:is|was|shows?|showed|came\s+back|revealed|returned|demonstrated)\s+)/i,
              "",
            )
            .trim();
          const finalVal = stripUrlsAndCitations(trimmedVal || sentence);
          if (finalVal && !isResourceOrUrlEntry(displayLabel, finalVal)) {
            return {
              label: displayLabel,
              value: finalVal,
              category: displayLabel,
            };
          }
        }
      }

      // Also check the immediate next non-empty line when the current line was a
      // bare prose heading (e.g. "Faecal worm egg count (Moredun)\nNegative, 0 epg").
      for (let j = i + 1; j < Math.min(rawLines.length, i + 3); j++) {
        const nextLine = stripUrlsAndCitations(rawLines[j].replace(/\*\*/g, "").trim());
        if (!nextLine) continue;
        if (nextLine.includes("?")) break;
        if (isResourceOrUrlEntry("", nextLine)) continue;
        if (isNonClinicalCommentaryOrMetadata("", nextLine)) break;
        if (PROSE_NON_RESULT_INSTRUCTION_RE.test(nextLine)) break;
        if (PROSE_FACTUAL_RESULT_SIGNAL_RE.test(nextLine) && nextLine.length <= 280) {
          return {
            label: displayLabel,
            value: nextLine.replace(/^[-*•]\s*/, "").trim(),
            category: displayLabel,
          };
        }
        break;
      }
    }
  }
  return null;
}

const ASSISTANT_REFUSAL_OR_GREETING_RE =
  /\b(?:not\s+recorded|not\s+available|unavailable|not\s+unlocked|not\s+(?:yet\s+)?(?:run|performed|ordered)|held\s+until|next\s+stage|ready\s+to\s+assist|please\s+request|let\s+me\s+know\s+which|don't\s+have\s+(?:that|those|any)|cannot\s+release|can't\s+release)\b/i;

function extractInstructionDiagnosticEntries(text: string): FindingsEntry[] {
  if (!text || !text.trim()) return [];
  const raw = extractDiagPairs(text);
  return raw.filter((e) => {
    if (isGarbageEntry(e.label, e.value)) return false;
    const cleanVal = stripUrlsAndCitations(e.value);
    if (!cleanVal || cleanVal.length > 320) return false;
    // Skip behavioural / role instructions written with a colon (e.g. "Tone: stay calm")
    if (
      /^(?:role|tone|rule|rules|personality|behaviour|behavior|instruction|instructions|note|notes|goal|aim|stage|timing|duration|prompt|warning|important|critical|strict|never|always|do\s+not)\b/i.test(
        e.label.trim(),
      )
    ) {
      return false;
    }
    if (
      /\b(?:do\s+not\s+(?:ask|explain|quiz|interpret|speak)|never\s+(?:ask|explain|quiz|interpret|read\s+out)|ask\s+the\s+student|tell\s+the\s+student|direct\s+the\s+student|click\s+the\s+nurse|next\s+stage)\b/i.test(
        cleanVal,
      )
    ) {
      return false;
    }
    const keys = findMatchingSynonymKeys(e.label, DIAG_SYNONYMS);
    const catKeys = e.category ? findMatchingSynonymKeys(e.category, DIAG_SYNONYMS) : new Set<string>();
    return (
      keys.size > 0 ||
      catKeys.size > 0 ||
      /\b(?:epg|eggs?\s*(?:per|\/)\s*g|larva\w*|strongyle\w*|mcmaster)\b/i.test(`${e.label} ${cleanVal}`)
    );
  });
}

  // 2. If a requested parameter wasn't captured deterministically, only invoke
  //    the LLM when a keyword stem of that parameter ACTUALLY exists inside
  //    `detailsText` (with ae->e / oe->e folding so "faecal" matches "fecal",
  //    plus 3-char domain stems like "epg"/"egg"/"fec"/"bal"). If no stem
  //    appears anywhere in the case corpus, skip LLM and simulate normal in 1 ms!
export function shouldRunSemanticFindingsFallback(params: {
  queryText: string;
  detItemCount: number;
  requestedPhysCount: number;
  requestedDiagCount: number;
  isBloodwork: boolean;
  unmatchedLabels: readonly string[];
  detailsText: string;
}): boolean {
  const q = params.queryText.trim();
  if (!q || CONVERSATIONAL_ONLY_RE.test(q)) return false;

  const hasAnyDeterministicIntent =
    params.detItemCount > 0 ||
    params.requestedPhysCount > 0 ||
    params.requestedDiagCount > 0 ||
    params.isBloodwork;

  // 1. Nothing recognized deterministically — only call fast semantic matcher if
  //    the query contains at least one meaningful >=4-char clinical/ASR word.
  if (!hasAnyDeterministicIntent) {
    const stripped = q
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !GENERIC_CLINICAL_STOPWORDS.has(w) && !GENERIC_EXAM_WORDS.has(w));
    return stripped.length > 0;
  }

  if (params.unmatchedLabels.length > 0 && params.detailsText.trim().length > 0) {
    const lowDetails = params.detailsText
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/ae/g, "e")
      .replace(/oe/g, "e");
    for (const label of params.unmatchedLabels) {
      const stems = label
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/ae/g, "e")
        .replace(/oe/g, "e")
        .replace(/[^a-z\s]/g, " ")
        .split(/\s+/)
        .filter(
          (w) =>
            (w.length >= 4 || SHORT_DOMAIN_STEMS.has(w)) &&
            !GENERIC_EXAM_WORDS.has(w) &&
            !GENERIC_CLINICAL_STOPWORDS.has(w),
        );
      if (
        stems.some((st) =>
          st.length <= 3
            ? new RegExp(`\\b${escapeRegExp(st)}\\b`).test(lowDetails)
            : lowDetails.includes(st.slice(0, Math.min(st.length, 6))),
        )
      ) {
        return true;
      }
      // Also catch FWEC stored solely under "epg" / "strongyle" / "mcmaster" / "fec"
      if (/\b(?:fwec|worm\s+egg|fecal\s+egg)\b/i.test(label.replace(/ae/gi, "e"))) {
        if (/\b(?:fwec|fec|epg|mcmaster|strongyle|eggs?\s*(?:per|\/)\s*g)\b/i.test(lowDetails)) {
          return true;
        }
      }
    }
  }

  return false;
}

function stringifyCaseDetails(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (raw && typeof raw === "object") {
    try {
      return JSON.stringify(raw, null, 2);
    } catch {
      return "";
    }
  }
  return "";
}

export async function POST(request: Request) {
  try {
    const auth = await requireUser(request);
    if ("error" in auth) {
      return auth.error;
    }
    if (!(await consumeRateLimit(`live-findings:${auth.user.id}`, 60, 60_000))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const caseId = typeof body?.caseId === "string" && body.caseId.length <= 200 ? body.caseId : "";
    const userText = typeof body?.userText === "string" ? body.userText.slice(0, 2000) : "";
    const latestUserText = typeof body?.latestUserText === "string" ? body.latestUserText.slice(0, 1200) : "";
    const assistantText = typeof body?.assistantText === "string" ? body.assistantText.slice(0, 4000) : "";
    const stageType = typeof body?.stageType === "string" ? body.stageType.slice(0, 60) : "";
    const stageId = typeof body?.stageId === "string" ? body.stageId.trim().slice(0, 120) : "";
    const personaRoleKey = typeof body?.personaRoleKey === "string" ? body.personaRoleKey.slice(0, 60) : "";
    const enforceWorkupOrder = body?.enforceWorkupOrder === true;
    const isTutorHandover = body?.isTutorHandover === true;
    const isToolCall = body?.isToolCall === true;
    const requestedReportIds: string[] = Array.isArray(body?.requestedReportIds)
      ? body.requestedReportIds
          .filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
          .slice(0, 20)
          .map((s: string) => s.trim().slice(0, 80))
      : [];
    const requestedDiagnosticTests: string[] = isToolCall && Array.isArray(body?.requestedDiagnosticTests)
      ? body.requestedDiagnosticTests.slice(0, 20)
          .filter((s: unknown): s is string => typeof s === "string" && Boolean(s.trim()))
          .map((s: string) => s.trim().slice(0, 200))
      : [];
    const stageIndex =
      typeof body?.stageIndex === "number" && Number.isFinite(body.stageIndex)
        ? Math.max(0, Math.floor(body.stageIndex))
        : 0;
    const stageTitle = typeof body?.stageTitle === "string" ? body.stageTitle.slice(0, 200) : "";
    const allStageTitles: string[] = Array.isArray(body?.allStageTitles)
      ? body.allStageTitles
          .slice(0, 30)
          .map((s: unknown) => typeof s === "string" ? s.trim().slice(0, 160) : "")
      : [];
    const alreadyRevealed: Array<WorkupFindingRef & { category?: string; panelId?: string }> = Array.isArray(body?.revealedFindings)
      ? body.revealedFindings
          .filter(
            (r: unknown): r is Record<string, unknown> =>
              Boolean(r) &&
              typeof r === "object" &&
              typeof (r as Record<string, unknown>).label === "string" &&
              ((r as Record<string, unknown>).source === "physical" ||
                (r as Record<string, unknown>).source === "diagnostic"),
          )
          .slice(0, 120)
          .map((r: Record<string, unknown>) => ({
            key: typeof r.key === "string" ? r.key : undefined,
            label: String(r.label),
            source: r.source as "physical" | "diagnostic",
            ...(typeof r.category === "string" ? { category: r.category } : {}),
            ...(typeof r.panelId === "string" ? { panelId: r.panelId } : {}),
          }))
      : [];
    const overriddenWorkupKeys: string[] = Array.isArray(body?.overriddenWorkupKeys)
      ? body.overriddenWorkupKeys
          .filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
          .slice(0, 30)
      : [];
    if (!caseId || (!userText.trim() && !latestUserText.trim() && !assistantText.trim() && requestedReportIds.length === 0)) {
      return NextResponse.json({ error: "caseId and userText, assistantText, or requestedReportIds are required" }, { status: 400 });
    }

    const { supabase } = auth;
    // Prefer adminSupabase when reading case_stages / case_checkpoints (and draft cases for admins)
    // so RLS never hides configured stage permissions or saved uploaded source documents.
    const adminReadDb = auth.adminSupabase ?? supabase;
    const caseDb = auth.role === "admin" ? adminReadDb : supabase;
    const { data: caseRow, error } = await caseDb
      .from("cases")
      .select("id, title, difficulty, physical_exam_findings, diagnostic_findings, details, description, condition, species, settings, media")
      .eq("id", caseId)
      .maybeSingle();
    if (error || !caseRow) {
      return NextResponse.json({ error: "Case not found" }, { status: 404 });
    }

    let stageSettings: unknown = undefined;
    let stagePromptText = "";
    if (stageId) {
      try {
        const { data: stageRow } = await adminReadDb
          .from("case_stages")
          .select("settings, stage_prompt")
          .eq("case_id", caseId)
          .eq("id", stageId)
          .maybeSingle();
        if (stageRow && typeof stageRow === "object") {
          const rec = stageRow as Record<string, unknown>;
          stageSettings = rec.settings;
          if (typeof rec.stage_prompt === "string") {
            stagePromptText = rec.stage_prompt;
          }
        }
      } catch {
        // Fallback stages or test mocks without case_stages table simply use defaults
      }
    }

    const selectedRoles = getCaseSelectedPersonaRoles((caseRow as Record<string, unknown>).settings);
    const isNonOwnerTutorTeamNurseRequest = Boolean(
      isNonOwnerTutorTeamRoles(selectedRoles) &&
        (personaRoleKey === "veterinary-nurse" || personaRoleKey === "lab-technician"),
    );
    const stagePermissions = resolveStageDataPermissions(stageSettings, stageType, {
      isNonOwnerTutorCase: isNonOwnerTutorTeamNurseRequest,
    });

    const fwecDelay = isNonOwnerTutorTeamNurseRequest ? fwecStageDelay(allStageTitles, stageIndex) : 0;
    const physAllowed = stagePermissions.allowPhysical;
    const diagAllowed = stagePermissions.allowDiagnostics;

    if (!physAllowed && !diagAllowed) {
      return NextResponse.json({
        items: [],
        notRecorded: [],
        debug: {
          stageType: normalizeStageType(stageType),
          physEntries: 0,
          physAllowed,
          diagAllowed,
          matcher: "gated",
        },
      });
    }

    const rawPhysText = typeof caseRow.physical_exam_findings === "string" ? caseRow.physical_exam_findings : "";
    const rawDiagText = typeof caseRow.diagnostic_findings === "string" ? caseRow.diagnostic_findings : "";
    let detailsText = stringifyCaseDetails((caseRow as Record<string, unknown>).details);
    const descText = typeof (caseRow as Record<string, unknown>).description === "string" ? ((caseRow as Record<string, unknown>).description as string) : "";
    const condText = typeof (caseRow as Record<string, unknown>).condition === "string" ? ((caseRow as Record<string, unknown>).condition as string) : "";

    // Check if an intake checkpoint holds a fuller uploaded raw document than `cases.details`
    if (auth.adminSupabase && detailsText.length < 400) {
      try {
        const { data: checkpoints } = await auth.adminSupabase
          .from("case_checkpoints")
          .select("payload")
          .eq("case_id", caseId)
          .order("created_at", { ascending: false })
          .limit(3);
        if (Array.isArray(checkpoints)) {
          for (const cp of checkpoints) {
            const payload = (cp as { payload?: Record<string, unknown> })?.payload;
            const candidate = stringifyCaseDetails(payload?.details);
            if (candidate.length > detailsText.length) {
              detailsText = candidate;
            }
          }
        }
      } catch {
        // Non-blocking fallback when case_checkpoints is unavailable
      }
    }

    // Ignore instruction placeholders AND legacy generic species template dumps
    // (e.g. "Temp: 37.5-38.5°C / Respiratory rate: 8-16 breaths/min") so fake template
    // ranges never hide the real patient measurements in `details`.
    const isPlaceholderPhys = isPlaceholderCaseFieldValue(rawPhysText);
    const isPlaceholderDiag = isPlaceholderCaseFieldValue(rawDiagText);
    let physText = isPlaceholderPhys ? "" : rawPhysText;
    let diagText = isPlaceholderDiag ? "" : rawDiagText;

    const clinicalDetailsText = stripNonClinicalMetadataSections(detailsText);
    const structuredFindings = readStructuredFindings((caseRow as Record<string, unknown>).settings);
    const caseSpeciesKey = resolveCaseSpeciesKey(caseRow as Record<string, unknown>);
    const pcrPanels = diagAllowed && caseSpeciesKey === "equine" ? respiratoryPcrPanels(structuredFindings) : [];
    const pcrCards = new Set(pcrPanels.flat());
    const pcrTitles = new Set([...pcrCards].map(card => card.title));
    // Resolve the panel before "respiratory" can be mistaken for an examination request.
    const panelQuery = (text: string) => pcrPanels.length
      ? text.replace(/\brespiratory\s+(?:pcr\s+)?panel\b/gi, "PCR panel")
      : text;
    // A report ID identifies a specimen, not permission to release every assay on it.
    // Use the student's actual words to narrow the tool's selection, never to unlock a report.
    const studentRequest = isToolCall && typeof body?.studentRequest === "string"
      ? panelQuery(stripNegatedClauses(body.studentRequest.slice(0, 1200))) : "";
    const bedsideRequest = isBedsideBloodPanel(studentRequest) &&
      !/\b(?:ha?ematology|cbc|biochem\w*|chemistry)\b/i.test(studentRequest) &&
      structuredFindings.some(b => isBedsideBloodPanel(b.title));
    // A tool can echo a previous visit's ID for a generic spoken blood request.
    // Re-resolve only repeated series the student named, through the normal stage gates.
    const spokenBlood = /\b(?:wbc|cbc|white (?:blood )?cell count|ha?ematology|biochem\w*)\b/i.test(studentRequest)
      ? matchStructuredFindings(structuredFindings, studentRequest) : [];
    const useSpokenSeries = requestedReportIds.length > 0 && requestedReportIds.every(id => {
      const target = spokenBlood.find(b => b.id === id);
      return target && spokenBlood.some(b => b.id !== id &&
        normalizedRepeatSeriesBaseKey(b.title) === normalizedRepeatSeriesBaseKey(target.title) &&
        (b.availableFromStage ?? 0) !== (target.availableFromStage ?? 0));
    });
    const resolveByName = bedsideRequest || useSpokenSeries;
    const isRetryFollowUp = Boolean(latestUserText && RETRY_OR_PANEL_FOLLOWUP_RE.test(latestUserText));
    const spokenExam = studentRequest && !requestedReportIds.length &&
      parseRequestedKeys(studentRequest).canonical.some(key => key in PHYS_SYNONYMS);
    const semanticQuery = resolveByName || spokenExam ? studentRequest : panelQuery((latestUserText || userText).trim());
    // Keep recovery for retries and unrecognised speech. A named new exam
    // should not replay the other named examinations in the polling buffer.
    const focused = !isRetryFollowUp && (bedsideRequest || spokenExam ||
      parseRequestedKeys(semanticQuery).canonical.length || findMatchingSynonymKeys(semanticQuery, DIAG_SYNONYMS).size);
    const activeQuery = focused ? semanticQuery : panelQuery((userText || latestUserText).trim());
    const positiveQuery = stripNegatedClauses(activeQuery);
    const positiveSemanticQuery = stripNegatedClauses(semanticQuery);
    const assayNames = panelQuery(requestedDiagnosticTests.join(", "));
    const namesAssay = (text: string) => /\bq?pcr\b/i.test(text) || isCultureTest(text);
    // A shared swab ID alone defaults to PCR. A dedicated culture ID is still an order.
    const selectedSwab = isToolCall && [...pcrCards].some(b => requestedReportIds.includes(b.id));
    const orderedAssays = selectedSwab
      ? structuredFindings.filter(b => requestedReportIds.includes(b.id))
          .map(b => pcrCards.has(b) ? "PCR" : b.title).join(", ")
      : positiveSemanticQuery;
    const assayRequest = [studentRequest, assayNames, orderedAssays].find(namesAssay) ?? "";
    const wantsPcr = /\bq?pcr\b/i.test(assayRequest);
    const wantsCulture = isCultureTest(assayRequest);
    const pcrOnly = wantsPcr && !wantsCulture;
    const cultureOnly = wantsCulture && !wantsPcr;
    const unrequestedCulture = (block: StructuredFindingBlock) =>
      pcrOnly && !pcrCards.has(block) && isCultureTest(block.title) && !/\bq?pcr\b/i.test(block.title);

    // Fast path: pure availability inquiry with no specific test named reveals nothing
    const semanticDiagKeys = findMatchingSynonymKeys(positiveSemanticQuery, DIAG_SYNONYMS);
    const semanticPhysKeys = parseRequestedKeys(positiveSemanticQuery).canonical;
    const isPureAvailability =
      Boolean(semanticQuery) &&
      requestedReportIds.length === 0 &&
      isAvailabilityInquiry(semanticQuery) &&
      semanticDiagKeys.size === 0 &&
      semanticPhysKeys.length === 0;

    const latestTurnText = semanticQuery;
    const positiveLatestTurn = stripNegatedClauses(latestTurnText);
    const isLatestTurnBloodwork = positiveLatestTurn ? isGeneralBloodworkRequest(positiveLatestTurn) : false;
    const isUnresolvedExplicitFirstRequest = Boolean(
      !isRetryFollowUp &&
        !isPureAvailability &&
        semanticDiagKeys.size === 0 &&
        semanticPhysKeys.length === 0 &&
        !isLatestTurnBloodwork &&
        hasExplicitFindingsRequestIntent(latestTurnText),
    );
    const isClinicalStaffReq =
      personaRoleKey === "veterinary-nurse" || personaRoleKey === "lab-technician" || !personaRoleKey;
    const declarativeRelay =
      !isTutorHandover &&
      isClinicalStaffReq &&
      (isRetryFollowUp || isUnresolvedExplicitFirstRequest) &&
      Boolean(activeQuery) &&
      assistantText.trim().length > 0
        ? extractDeclarativeNurseRelayText({
            assistantText,
            refusalOrGreetingRe: ASSISTANT_REFUSAL_OR_GREETING_RE,
            requireReleaseSignal: !isRetryFollowUp,
          })
        : "";

    // Structured per-test chunks (`cases.settings.structured_findings`): authoritative
    // diagnostic source when present — release ONLY the explicitly requested test(s).
    // Never fall back to scraping `cases.details`, `stage_prompt`, or raw Nurse questions
    // for diagnostic tests when structured blocks exist.
    const hasStructuredFindings =
      diagAllowed && structuredFindings.length > 0 && !isGenericSingleFindingBlock(structuredFindings);
    const availableNow = (block: StructuredFindingBlock) =>
      isStructuredBlockAvailableAtStage(block, stageIndex) && !(fwecDelay && namesFwec(block.title));
    const availableStructuredFindings = structuredFindings.filter(availableNow);
    const stageLockedStructuredFindings = structuredFindings.filter(block => !availableNow(block));
    let structuredMatchedBlocks: StructuredFindingBlock[] = [];
    const stageLockedMatchedBlocks: StructuredFindingBlock[] = [];
    const deferredHandoverSkippedBlocks: StructuredFindingBlock[] = [];
    const isPhysicalOnlyToolCall =
      isToolCall &&
      requestedReportIds.length === 0 &&
      semanticPhysKeys.length > 0 &&
      semanticDiagKeys.size === 0 &&
      !isLatestTurnBloodwork;
    const isPurePhysicalLatestTurn =
      !isRetryFollowUp &&
      semanticPhysKeys.length > 0 &&
      semanticDiagKeys.size === 0 &&
      !isLatestTurnBloodwork;
    if (hasStructuredFindings) {
      const matchReports = (blocks: StructuredFindingBlock[], query: string) => {
        if (isBedsideBloodPanel(query)) {
          const bedside = blocks.filter(b => isBedsideBloodPanel(b.title));
          if (bedside.length) {
            const other = matchStructuredFindings(blocks, query.replace(/\b(?:pcv|packed cell volume|tp|tpp|(?:total (?:plasma )?)?protein|lactate)\b/gi, ""));
            return blocks.filter(b => bedside.includes(b) || other.includes(b));
          }
        }
        if (!pcrPanels.length || !requestsRespiratoryPcr(query)) return matchStructuredFindings(blocks, query);
        // Match other requested tests without letting "swab" or "PCR" pull in other specimens.
        const rest = query.replace(/\b(?:(?:nasopharyngeal|nasal)\s+swab|q?pcr)\b/gi, "");
        const otherIds = new Set(matchStructuredFindings(blocks, rest).map(b => b.id));
        return blocks.filter(b => pcrCards.has(b) || otherIds.has(b.id));
      };

      // A request for a locked repeat must not return an earlier specimen.
      const applyStageLocks = (query: string, matches: StructuredFindingBlock[]) => {
        if (!query || !stageLockedStructuredFindings.length) return matches;
        const qualifier = extractRepeatQualifier(query);
        const series = (b: StructuredFindingBlock) => normalizedRepeatSeriesBaseKey(b.title);
        const excluded = new Set<string>();
        for (const locked of matchReports(stageLockedStructuredFindings, query)) {
          const targeted = qualifier && extractRepeatQualifier(locked.title)?.slug === qualifier.slug;
          if (targeted) excluded.add(series(locked));
          if (targeted || !matches.some(b => series(b) === series(locked))) {
            if (!stageLockedMatchedBlocks.some(b => b.id === locked.id)) stageLockedMatchedBlocks.push(locked);
          }
        }
        return matches.filter(b => !excluded.has(series(b)));
      };

      // Expand an exact ID before checking for echoed test names, including locked repeats.
      const includePcrSiblings = (reports: StructuredFindingBlock[]) => {
        if (!pcrPanels.length || !reports.length) return reports;
        const selected = new Set(reports.map(b => b.id));
        for (const panel of pcrPanels) {
          if (panel.some(b => selected.has(b.id))) panel.forEach(b => selected.add(b.id));
        }
        return structuredFindings.filter(b => selected.has(b.id));
      };
      if (requestedReportIds.length > 0 && !resolveByName) {
        const explicitReports = includePcrSiblings(matchStructuredFindingsByIds(structuredFindings, requestedReportIds));
        for (const block of explicitReports) {
          if (availableNow(block)) structuredMatchedBlocks.push(block);
          else stageLockedMatchedBlocks.push(block);
        }
        // Match additional names individually. Never broaden a precise ID by
        // re-matching the combined query, which also contains the ID titles.
        for (const name of requestedDiagnosticTests) {
          // Gemini may also echo an exact ID as a generic name. Do not
          // advance that series twice or substitute a locked occurrence.
          const qualifier = extractRepeatQualifier(name);
          const matches = applyStageLocks(name, matchReports(availableStructuredFindings, name))
            .filter(candidate => !explicitReports.some(explicit =>
              normalizedRepeatSeriesBaseKey(explicit.title) === normalizedRepeatSeriesBaseKey(candidate.title) &&
              (!qualifier || extractRepeatQualifier(explicit.title)?.slug === qualifier.slug)
            ));
          const extra = selectRepeatStructuredBlocks({ matchedBlocks: matches, requestText: name, alreadyRevealed });
          for (const block of extra) {
            if (!structuredMatchedBlocks.some(b => b.id === block.id)) structuredMatchedBlocks.push(block);
          }
        }
      } else if (!isPureAvailability && !isPhysicalOnlyToolCall) {
        if (!isRetryFollowUp && positiveLatestTurn) {
          structuredMatchedBlocks = matchReports(availableStructuredFindings, positiveLatestTurn);
        }
        if (structuredMatchedBlocks.length === 0 && positiveQuery && !isPurePhysicalLatestTurn) {
          structuredMatchedBlocks = matchReports(availableStructuredFindings, positiveQuery);
        }
        if (structuredMatchedBlocks.length === 0 && declarativeRelay) {
          const positiveRelay = stripNegatedClauses(declarativeRelay);
          if (positiveRelay) {
            structuredMatchedBlocks = matchReports(availableStructuredFindings, positiveRelay);
          }
        }
        structuredMatchedBlocks = applyStageLocks(
          (!isRetryFollowUp && positiveLatestTurn) || positiveQuery, structuredMatchedBlocks,
        );
      }
      // For serial/repeat tests (e.g. "Initial nasopharyngeal swab" + "Nasopharyngeal swab #2"),
      // release only the matching or next unrevealed card rather than dumping all repeats at once.
      if ((!requestedReportIds.length || resolveByName) && structuredMatchedBlocks.length > 1) {
        const query = (!isRetryFollowUp && positiveLatestTurn) || positiveQuery;
        if (isBedsideBloodPanel(query) && !extractRepeatQualifier(query) && !/\b(?:all|both)\b/i.test(query)) {
          const bedside = structuredMatchedBlocks.filter(b => isBedsideBloodPanel(b.title));
          const latest = Math.max(...bedside.map(b => b.availableFromStage ?? 0));
          structuredMatchedBlocks = structuredMatchedBlocks.filter(b =>
            !bedside.includes(b) || (b.availableFromStage ?? 0) === latest);
        }
        structuredMatchedBlocks = selectRepeatStructuredBlocks({
          matchedBlocks: structuredMatchedBlocks,
          requestText: query,
          alreadyRevealed,
        });
      }
      structuredMatchedBlocks = includePcrSiblings(structuredMatchedBlocks);
      // On automatic background Tutor->Nurse handover, never silently auto-release
      // a DEFERRED test card (e.g. Thoracic Radiography marked deferred) — a student
      // who genuinely wants a deferred test can ask the Nurse for it directly.
      if (isTutorHandover && structuredMatchedBlocks.length > 0) {
        const kept: StructuredFindingBlock[] = [];
        for (const block of structuredMatchedBlocks) {
          if (isDeferredStructuredBlock(block)) {
            deferredHandoverSkippedBlocks.push(block);
          } else {
            kept.push(block);
          }
        }
        structuredMatchedBlocks = kept;
      }
      diagText = serializeStructuredFindingsToText(structuredMatchedBlocks);
    }

    const nurseProfile = await loadNurseReferenceProfile(adminReadDb, caseId, caseSpeciesKey);

    const isPureReferenceRangeValue = (val: string): boolean => {
      const cleaned = cleanValue(val);
      return /^(?:normal(?:\s+range)?[:\s]+)?\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?(?:\s*(?:breaths?\/min|bpm|beats?\/min|\/min|°?[cf]))?$/i.test(
        cleaned,
      );
    };

    // Prepare deterministic physical & diagnostic entries once — used both as
    // Layer 1 fallback (offline/tests/timeout) AND as a hybrid safety net so
    // any explicitly requested authored test dropped by Layer 2 grounding or
    // missed in a long document still lands in the Result Panel!
    let detailsPhysEntries: FindingsEntry[] = [];
    let detailsDiagEntries: FindingsEntry[] = [];
    if (clinicalDetailsText) {
      const extracted = extractFindingsFromDetails(clinicalDetailsText);
      if (extracted.physical) {
        if (!physText.trim()) {
          physText = extracted.physical;
        } else {
          detailsPhysEntries = extractFindingsEntries(extracted.physical);
        }
      }
      if (!hasStructuredFindings && extracted.diagnostic) {
        if (!diagText.trim()) {
          diagText = extracted.diagnostic;
        } else {
          detailsDiagEntries = extractDiagPairs(extracted.diagnostic);
        }
      }
    }

    // Extract any clinical examination findings authored in description/condition
    const descFindings = extractFindingsFromDescription(descText, condText);
    for (const df of descFindings) {
      if (!physText.toLowerCase().includes(df.label.toLowerCase())) {
        physText = `${physText}\n${df.label}: ${df.value}`;
      }
    }

    // Voice tools sometimes map "GI auscultation" to the broader abdomen exam.
    const currentRequest = studentRequest || (isRetryFollowUp ? positiveQuery : positiveLatestTurn || positiveQuery);
    const procedures = examFields.filter(f => f.diagnostic && f.pattern.test(currentRequest));
    const abdominalScan = /\babdominal scintigraphy\b/i.test(currentRequest);
    const asksGutSounds = parseRequestedKeys(currentRequest).canonical.includes("gut_sounds");
    const physicalQuery = asksGutSounds || abdominalScan || examField(currentRequest) ? currentRequest : positiveQuery;
    const requested = parseRequestedKeys(isToolCall && wantsPcr
      ? physicalQuery.replace(/\bnasal\s+discharge\s+swab\b/gi, "swab") : physicalQuery);
    const allowedPhysKeys = new Set(Object.keys(PHYS_SYNONYMS));
    const requestedCanonical = new Set((requested.canonical ?? []).filter((k) => allowedPhysKeys.has(k)));
    // Preserve pending vital signs from a bundled exam without replaying auscultation.
    if (focused && !isToolCall && requestedCanonical.size && /\bvital(?:s| signs)\b/i.test(userText)) {
      for (const key of parseRequestedKeys("vitals").canonical) if (allowedPhysKeys.has(key)) requestedCanonical.add(key);
    }
    // A diagnostic procedure is never an implicit component of a physical examination.
    for (const key of ["rectal_palpation", "nasogastric_intubation", "abdominocentesis"]) requestedCanonical.delete(key);
    if (abdominalScan) requestedCanonical.delete("abdomen");
    if (/\bhoof (?:walls?|heat|temperature|testers?)\b/i.test(currentRequest) &&
        !/\b(?:digital|hoof|foot|palmar|plantar) (?:arterial )?pulses?\b/i.test(currentRequest)) {
      requestedCanonical.delete("digital_pulse");
    }
    // Bare "auscultation" without a specific organ modifier covers both thoracic and cardiac
    // auscultation; strip generic "auscultation" afterward so it never cross-matches another
    // organ's auscultation label when a specific organ (e.g. respiratory auscultation) was asked.
    if (
      (requested.canonical ?? []).includes("auscultation") &&
      !requestedCanonical.has("thoracic_auscultation") &&
      !requestedCanonical.has("cardiac_auscultation") &&
      !requestedCanonical.has("tracheal_auscultation") &&
      !requestedCanonical.has("rebreathing")
    ) {
      requestedCanonical.add("thoracic_auscultation");
      requestedCanonical.add("cardiac_auscultation");
    }
    requestedCanonical.delete("auscultation");

    const physEntries = extractFindingsEntries(physText);
    if (detailsPhysEntries.length > 0) {
      for (const detailEntry of detailsPhysEntries) {
        if (isGarbageEntry(detailEntry.label, detailEntry.value)) continue;
        const detailNorm = normalizeForMatch(detailEntry.label);
        const detailKeys = canonicalKeysForLabel(detailEntry.label);
        const existingIdx = physEntries.findIndex((pe) => {
          if (normalizeForMatch(pe.label) === detailNorm) return true;
          if (detailKeys.length > 0) {
            const peKeys = canonicalKeysForLabel(pe.label);
            return detailKeys.some((dk) => peKeys.includes(dk));
          }
          return false;
        });
        if (existingIdx === -1) {
          physEntries.push(detailEntry);
        } else if (
          isPureReferenceRangeValue(physEntries[existingIdx].value) &&
          detailEntry.value.trim() &&
          !isPureReferenceRangeValue(detailEntry.value)
        ) {
          physEntries[existingIdx] = detailEntry;
        }
      }
    }

    const personaInstrForCase = getCasePersonaInstructions((caseRow as Record<string, unknown>).settings);
    // When authoritative structured blocks matched, parse them per block via
    // `structuredFindingEntries` so EVERY row preserves its exact `block.title`
    // category (e.g. "Broncho-Alveolar Lavage (BAL)") AND any stray foreign-modality
    // row left inside a pasted multi-test master table (e.g. a "| Thoracic Radiography |
    // ... | Deferred |" row at the bottom of a Biochemistry card) is dropped cleanly.
    const SPECIFIC_CANONICAL_PANELS = new Set([
      "haematology",
      "biochemistry",
      "additional",
      "coagulation",
      "blood_gas",
      "urinalysis",
      "fwec",
      "baermann",
      "tracheal_wash",
      "bal",
      "peritoneal_fluid",
      "pleural_fluid",
      "synovial_fluid",
      "csf",
      "endoscopy",
      "radiography",
      "ultrasound",
      "scintigraphy",
      "mri",
      "ct",
      "ecg",
      "microbiology",
      "pcr_serology",
      "serology",
      "biopsy",
    ]);
    const authoredMeasurements = new Set<string>();
    const bloodTitles = new Map<string, string>();
    const diagEntries: FindingsEntry[] = (() => {
      if (!diagAllowed) return [];
      if (hasStructuredFindings) {
        if (structuredMatchedBlocks.length === 0) return [];
        const out: FindingsEntry[] = [];
        for (const block of structuredMatchedBlocks) {
          const blockBasePanel = classifyFindingPanel({
            label: block.title,
            source: "diagnostic",
            category: block.title,
          }).id.split("::")[0];
          const blockHasSpecificPanel = SPECIFIC_CANONICAL_PANELS.has(blockBasePanel);
          const bloodPanel = blockBasePanel === "haematology" || blockBasePanel === "biochemistry";
          if (bloodPanel) bloodTitles.set(blockBasePanel, block.title);
          const inRespiratoryPanel = pcrCards.has(block);
          const entries = structuredFindingEntries([block]);
          // Share only a matching visit's bedside measurements. Direct chemistry
          // measurements take precedence and ambiguous specimens stay separate.
          if (!block.reviewed && blockBasePanel === "biochemistry" && !isBedsideBloodPanel(block.title)) {
            const visit = extractRepeatQualifier(block.title)?.slug;
            const bedside = availableStructuredFindings.filter(b =>
              isBedsideBloodPanel(b.title) && !isDeferredStructuredBlock(b) &&
              extractRepeatQualifier(b.title)?.slug === visit &&
              (visit || b.availableFromStage === block.availableFromStage));
            if (bedside.length === 1) {
              const shared = structuredFindingEntries(bedside);
              for (const pattern of [/^(?:total (?:plasma |serum )?protein|tpp?)\b/i, /^(?:blood )?lactate(?! dehydrogenase)\b/i]) {
                if (entries.some(row => pattern.test(row.label))) continue;
                const row = shared.find(r => pattern.test(r.label) && /^\s*\d/.test(r.value));
                if (row) entries.push({ ...row, category: block.title, blockId: block.id });
              }
            }
          }
          for (const entry of entries) {
            const cultureRow = isCultureTest(entry.label);
            if (unrequestedCulture(block) || (pcrOnly && cultureRow)) continue;
            if (cultureOnly && inRespiratoryPanel && !cultureRow) continue;
            // Preserve the pathogen when separate reports each have a generic "Ct value" row.
            if (pcrCards.has(block) && /^ct(?:\s+value)?$/i.test(entry.label)) {
              entry.label = stripInitialQualifierForStudent(block.title) + " (" + entry.label + ")";
            }
            if (blockHasSpecificPanel && !(inRespiratoryPanel && cultureRow)) {
              const entryBasePanel = classifyFindingPanel({
                label: entry.label,
                source: "diagnostic",
                category: entry.category,
              }).id.split("::")[0];
              if (
                SPECIFIC_CANONICAL_PANELS.has(entryBasePanel) &&
                entryBasePanel !== blockBasePanel
              ) {
                continue;
              }
            }
            if (!block.reviewed && bloodPanel && detectLabCompartment(entry.label, entry.category) === "blood") {
              const ref = findMatchingReferenceEntry(entry.label, nurseProfile?.labReferenceRanges);
              const range = entry.referenceRange || ref?.range;
              const resolved = resolveBloodDirective(entry.value, range, caseId + "::directive::" + normalizeForMatch(ref?.label ?? entry.label));
              if (resolved) {
                entry.value = resolved;
                entry.referenceRange = range;
                authoredMeasurements.add("diag:" + diagEntryIdentityKey(entry.label, entry.category));
              }
            }
            if ((block.rows?.length && /\d/.test(entry.value)) ||
                (bloodPanel && /^(?:[<>≤≥~≈]\s*)?\d/.test(entry.value.trim()) &&
                  !isLabGenerationInstructionRow(entry.label, entry.value) && !entry.value.includes(";"))) {
              authoredMeasurements.add("diag:" + diagEntryIdentityKey(entry.label, entry.category));
            }
            out.push(entry);
          }
        }
        return out;
      }
      return diagText ? extractDiagPairs(diagText) : [];
    })();
    if (diagAllowed && !hasStructuredFindings && detailsDiagEntries.length > 0) {
      const existingDiagNorms = new Set(
        diagEntries.map((e) => diagEntryIdentityKey(e.label, e.category)).filter(Boolean),
      );
      for (const de of detailsDiagEntries) {
        if (isGarbageEntry(de.label, de.value)) continue;
        const norm = diagEntryIdentityKey(de.label, de.category);
        if (!norm || existingDiagNorms.has(norm)) continue;
        existingDiagNorms.add(norm);
        diagEntries.push(de);
      }
    }
    // Also merge specialised diagnostic entries (e.g. FWEC, Baermann, Tracheal wash, BAL)
    // authored inside stage_prompt / persona_instructions / case_personas.behavior_prompt
    // ONLY on legacy cases without authoritative structured_findings cards.
    if (diagAllowed && !hasStructuredFindings) {
      const instrDiagTexts = [
        personaInstrForCase.veterinarian ?? "",
        stagePromptText,
        nurseProfile?.behaviorPrompt ?? "",
        personaInstrForCase["lab-technician"] ?? "",
        personaInstrForCase["veterinary-nurse"] ?? "",
      ];
      for (const srcText of instrDiagTexts) {
        if (!srcText.trim()) continue;
        for (const ie of extractInstructionDiagnosticEntries(srcText)) {
          const norm = diagEntryIdentityKey(ie.label, ie.category);
          if (!norm) continue;
          const idx = diagEntries.findIndex(
            (d) => diagEntryIdentityKey(d.label, d.category) === norm,
          );
          if (idx !== -1) {
            diagEntries[idx] = ie;
          } else {
            diagEntries.push(ie);
          }
        }
      }
    }

    const userDiagKeys = positiveQuery ? findMatchingSynonymKeys(positiveQuery, DIAG_SYNONYMS) : new Set<string>();
    const examRows = physEntries.flatMap(separateExamFields);
    const requestedTap = procedures.some(f => f.label === "Abdominocentesis");
    const tapFinding = examRows.find(e => examField(e.label)?.label === "Abdominocentesis");
    if (requestedTap && (!diagAllowed || tapFinding)) userDiagKeys.delete("peritoneal_fluid");
    // Don't simulate a missing result for an assay deliberately withheld above.
    if (pcrOnly) userDiagKeys.delete("bacteriology");
    if (cultureOnly) userDiagKeys.delete("pcr_serology");
    const isBloodwork = positiveQuery ? isGeneralBloodworkRequest(positiveQuery) : false;

    // Recover authored DB records from the Nurse's declarative reply ONLY when:
    //  (a) the student explicitly asked to retry / check again / update the panel, OR
    //  (b) the student made an explicit first-request clinical ask (never a greeting
    //      like "Hello, good morning" or availability inquiry) whose ASR transcript
    //      matched zero known test keys, and the Nurse declaratively confirmed adding
    //      or reported a specific authored diagnostic result.
    // Questions ("Would you like Baermann?") and refusal/greeting sentences are stripped
    // sentence-by-sentence, and unauthored values are NEVER simulated from assistant text.
    const assistantRelayDiagKeys = new Set<string>();
    const assistantRelayPhysKeys = new Set<string>();
    if (declarativeRelay) {
      if (diagAllowed) {
        for (const k of findMatchingSynonymKeys(declarativeRelay, DIAG_SYNONYMS)) {
          assistantRelayDiagKeys.add(k);
        }
      }
      if (physAllowed && isRetryFollowUp) {
        for (const k of parseRequestedKeys(declarativeRelay).canonical) {
          if (allowedPhysKeys.has(k)) assistantRelayPhysKeys.add(k);
        }
      }
    }
    const effectiveAuthoredDiagKeys = new Set([...userDiagKeys, ...assistantRelayDiagKeys]);
    const effectiveAuthoredPhysKeys = new Set([...requestedCanonical, ...assistantRelayPhysKeys]);

    const strictPhysicalKeys = new Set<string>();
    const runDeterministicMatch = (): { detItems: FindingItem[]; detNotRecorded: string[] } => {
      const detItems: FindingItem[] = [];
      const detNotRecorded: string[] = [];
      const detSeen = new Set<string>();

      if (physAllowed || (diagAllowed && procedures.length)) {
        for (const entry of examRows) {
          const field = examField(entry.label);
          if (field?.diagnostic ? !diagAllowed : !physAllowed) continue;
          if (field && !field.pattern.test(currentRequest) && !(field.label === "Gut sounds" && asksGutSounds)) continue;
          if (isGarbageEntry(entry.label, entry.value)) continue;
          const entryKeys = canonicalKeysForLabel(entry.label);
          const canonicalHit = entryKeys.some((k) => effectiveAuthoredPhysKeys.has(k));
          // Vocabulary matching is intentionally limited to requests that name at
          // least one physical parameter. Otherwise a follow-up such as "thanks" or
          // "let me check temperature" would release every authored labelled row
          // (heart rate, musculoskeletal, cardiovascular...) even though the student
          // never asked for them.
          const vocabHit =
            physicalQuery && effectiveAuthoredPhysKeys.size > 0
              ? physicalEntryMatchesUserText(entry.label, physicalQuery, entry.value)
              : false;
          if (!field && !canonicalHit && !vocabHit) continue;
          const cleanedEntryVal = entry.strict ? entry.value : cleanValue(entry.value);
          if (!cleanedEntryVal && isBareClinicalHeading(entry.label)) continue;
          const source = field?.diagnostic ? "diagnostic" : "physical";
          const dedupeKey = (field?.diagnostic ? "diag:" : "phys:") + normalizeForMatch(entry.label);
          if (detSeen.has(dedupeKey)) continue;
          detSeen.add(dedupeKey);
          if (entry.strict) strictPhysicalKeys.add(dedupeKey);
          const formattedVal = entry.strict ? entry.value : normalizeSpokenNumbersToDigits(cleanedEntryVal || entry.label);
          const inferredLabel = entryKeys.map(k => CANONICAL_DISPLAY_LABELS[k]).find(Boolean);
          detItems.push({
            key: dedupeKey,
            label: cleanedEntryVal ? prettifyLabel(entry.label) : inferredLabel || "Physical examination",
            value: formattedVal,
            source,
            ...(entry.referenceRange ? { referenceRange: entry.referenceRange } : {}),
          });
        }

        const isFullExamGroup = /\b(?:full|complete|entire|whole)\s+(?:physical\s+)?exam(?:ination)?\b/i.test(
          positiveQuery,
        );
        const explicitlyAskedBloodPressure = /\b(?:blood\s+pressure|bp|mean\s+arterial\s+pressure|map)\b/i.test(
          positiveQuery,
        );
        const isGroupVitals =
          /\b(?:vitals?|vital\s+signs?|tpr|t\.?\s*p\.?\s*r\.?|tbr|obs|(?:physical|vital|basic|baseline|clinical|general)\s+(?:parameters|signs|vitals|observations))\b/i.test(
            positiveQuery,
          );
        const coreImplicitVitals = new Set(["heart_rate", "respiratory_rate", "temperature", "pulse", "blood_pressure"]);
        for (const canonKey of requestedCanonical) {
          // Never report implicit group-expanded blood pressure unless explicitly asked.
          if (canonKey === "blood_pressure" && !explicitlyAskedBloodPressure) continue;
          // On a bare "vitals"/"TPR" ask, suppress noisy "not recorded" chips for implicit core
          // vitals (normalRangeSimulator supplies them); keep extra named parameters listed alongside!
          if (isGroupVitals && coreImplicitVitals.has(canonKey)) continue;
          // On a "full exam" request, only flag parameters that weren't merely implicit exam expansion.
          if (
            isFullExamGroup &&
            new Set([
              "heart_rate",
              "pulse",
              "respiratory_rate",
              "temperature",
              "blood_pressure",
              "mucous_membranes",
              "capillary_refill_time",
              "hydration",
              "abdomen",
              "gut_sounds",
              "musculoskeletal",
              "digital_pulse",
            ]).has(canonKey)
          ) {
            continue;
          }
          const matchedAny = detItems.some((it) => {
            if (it.source !== "physical") return false;
            const keys = canonicalKeysForLabel(it.label);
            if (keys.includes(canonKey)) return true;
            const normCombined = normalizeForMatch(`${it.label} ${it.value}`);
            if (canonKey === "rebreathing" && normCombined.includes("rebreath")) return true;
            if (canonKey === "tracheal_auscultation" && normCombined.includes("trachea")) return true;
            if (canonKey === "sinus_percussion" && normCombined.includes("sinus")) return true;
            if (canonKey === "thoracic_auscultation" && (normCombined.includes("auscultat") || normCombined.includes("lung"))) return true;
            if (canonKey === "auscultation" && (normCombined.includes("auscultat") || normCombined.includes("lung") || normCombined.includes("heart sound"))) return true;
            return false;
          });
          if (!matchedAny && CANONICAL_DISPLAY_LABELS[canonKey]) {
            detNotRecorded.push(CANONICAL_DISPLAY_LABELS[canonKey]);
          }
        }
      }

      if (
        diagAllowed &&
        diagEntries.length > 0 &&
        (positiveQuery || effectiveAuthoredDiagKeys.size > 0 || (hasStructuredFindings && structuredMatchedBlocks.length > 0))
      ) {
        const isAll = isAllLabsRequest(positiveQuery);
        const isAvail = isAvailabilityInquiry(activeQuery);
        const shouldEvaluateUserRequest =
          hasStructuredFindings && structuredMatchedBlocks.length > 0
            ? true
            : isTutorHandover
              ? isBloodwork || userDiagKeys.size > 0
              : isAll || isBloodwork || effectiveAuthoredDiagKeys.size > 0 || (!isAvail && positiveQuery.length > 0);

        if (shouldEvaluateUserRequest) {
          for (const entry of diagEntries) {
            if (isGarbageEntry(entry.label, entry.value)) continue;
            // When `hasStructuredFindings` is active, `diagEntries` is already strictly
            // scoped to ONLY the explicitly matched structured block(s), so release all
            // clean rows inside those matched blocks without dropping bespoke headings.
            const hit =
              hasStructuredFindings && structuredMatchedBlocks.length > 0
                ? true
                : matchDiagnosticFinding(entry, effectiveAuthoredDiagKeys, positiveQuery, isAll, isBloodwork);
            if (!hit) continue;
            const entryIdentity = diagEntryIdentityKey(entry.label, entry.category);
            if (!entryIdentity) continue;
            const dedupeKey = `diag:${entryIdentity}`;
            if (detSeen.has(dedupeKey)) continue;
            detSeen.add(dedupeKey);
            const cleanedDiagVal = stripUrlsAndCitations(
              authoredMeasurements.has(dedupeKey) ? entry.value : cleanValue(entry.value),
            );
            if (!cleanedDiagVal) continue;
            const formattedVal = authoredMeasurements.has(dedupeKey) ? cleanedDiagVal : normalizeSpokenNumbersToDigits(cleanedDiagVal);
            detItems.push({
              key: dedupeKey,
              label: entry.category && /^(?:results?|findings?)$/i.test(entry.label) && hasStructuredFindings
                ? stripInitialQualifierForStudent(entry.category)
                : capitalizeLabel(entry.label),
              value: formattedVal,
              source: "diagnostic",
              ...(entry.category ? { category: entry.category } : {}),
              ...(entry.referenceRange ? { referenceRange: entry.referenceRange } : {}),
            });
          }
        }
      }

      return { detItems, detNotRecorded };
    };

    const { detItems, detNotRecorded } = runDeterministicMatch();

    // Deterministic prose fallback for explicitly requested specialised tests (e.g. FWEC,
    // Baermann) authored as narrative sentences or irregular headings inside case/nurse
    // instructions, details, or diagnostic_findings — legacy cases only (never when
    // authoritative structured_findings cards exist).
    if (diagAllowed && !hasStructuredFindings && effectiveAuthoredDiagKeys.size > 0) {
      const proseCorpus = [
        personaInstrForCase["veterinary-nurse"] ?? "",
        personaInstrForCase["lab-technician"] ?? "",
        nurseProfile?.behaviorPrompt ?? "",
        isPlaceholderDiag ? "" : rawDiagText,
        clinicalDetailsText,
        stagePromptText,
        personaInstrForCase.veterinarian ?? "",
        descText,
      ].filter((s) => s.trim().length > 0);

      for (const dk of effectiveAuthoredDiagKeys) {
        if (!PROSE_FALLBACK_DIAG_PATTERNS[dk]) continue;
        const alreadyFound = detItems.some(
          (it) =>
            it.source === "diagnostic" &&
            (findMatchingSynonymKeys(it.label, DIAG_SYNONYMS).has(dk) ||
              doesEntryBelongToPanel(it.label, dk, it.category)),
        );
        if (alreadyFound) continue;
        const extracted = extractProseDiagnosticFromCorpus(dk, proseCorpus);
        if (!extracted || isGarbageEntry(extracted.label, extracted.value)) continue;
        const cleanVal = stripUrlsAndCitations(cleanValue(extracted.value));
        if (!cleanVal) continue;
        const identity = diagEntryIdentityKey(extracted.label, extracted.category);
        const dedupeKey = `diag:${identity}`;
        if (!detItems.some((it) => it.key === dedupeKey)) {
          detItems.push({
            key: dedupeKey,
            label: capitalizeLabel(extracted.label),
            value: normalizeSpokenNumbersToDigits(cleanVal),
            source: "diagnostic",
            ...(extracted.category ? { category: extracted.category } : {}),
          });
        }
      }
    }

    // Detect when the student explicitly requested a diagnostic test during a physical-only stage
    // (e.g. Stage 1 "History and examination" configured with allow_diagnostics: false) so the
    // UI displays a clear stage notice instead of a silently empty Result Panel.
    const blockedByStage: string[] = diagAllowed ? [] : procedures.map(f => f.label);
    const fwecRequestedEarly = fwecDelay > 0 && (
      userDiagKeys.has("fwec") || namesFwec(positiveQuery) || stageLockedMatchedBlocks.some(b => namesFwec(b.title))
    );
    if (fwecRequestedEarly) blockedByStage.push(DIAG_DISPLAY_LABELS.fwec);
    if (!isTutorHandover && !diagAllowed && (userDiagKeys.size > 0 || isBloodwork || requestedReportIds.length > 0)) {
      if (isBloodwork) blockedByStage.push("Bloodwork (haematology / biochemistry)");
      for (const dk of userDiagKeys) {
        blockedByStage.push(DIAG_DISPLAY_LABELS[dk] ?? capitalizeLabel(dk.replace(/_/g, " ")));
      }
      if (userDiagKeys.size === 0 && !isBloodwork && requestedReportIds.length > 0) {
        for (const rid of requestedReportIds) {
          const matchedMeta = structuredFindings.find((b) => b.id === rid);
          blockedByStage.push(matchedMeta?.title || capitalizeLabel(rid.replace(/_/g, " ")));
        }
      }
    }

    if (!isTutorHandover && stageLockedMatchedBlocks.length > 0) {
      for (const lb of stageLockedMatchedBlocks) {
        if (fwecRequestedEarly && namesFwec(lb.title)) continue;
        const cleanLockedTitle = stripInitialQualifierForStudent(lb.title);
        if (cleanLockedTitle && !blockedByStage.includes(cleanLockedTitle)) {
          blockedByStage.push(cleanLockedTitle);
        }
      }
    }
    // Run the LLM ONLY when deterministic matching missed a garbled ASR phrase or
    // an unlabelled prose finding whose keyword stem appears inside `detailsText`.
    // Otherwise return immediately (~1 ms match + normal-range simulation)!
    const unmatchedDiagForCheck: string[] = [];
    if (diagAllowed && effectiveAuthoredDiagKeys.size > 0) {
      for (const dk of effectiveAuthoredDiagKeys) {
        const already = detItems.some(
          (it) =>
            it.source === "diagnostic" &&
            (findMatchingSynonymKeys(it.label, DIAG_SYNONYMS).has(dk) ||
              doesEntryBelongToPanel(it.label, dk, it.category)),
        );
        if (!already) {
          unmatchedDiagForCheck.push(DIAG_DISPLAY_LABELS[dk] ?? dk.replace(/_/g, " "));
        }
      }
    }
    // Check across ALL authored sources (details, diagnostic_findings, physical_exam_findings,
    // stage_prompt, and persona_instructions) so findings authored outside `details` still
    // trigger the fast semantic fallback when deterministic parsing misses a prose format.
    const extraInstrCorpus = [
      stagePromptText,
      nurseProfile?.behaviorPrompt ?? "",
      personaInstrForCase["veterinary-nurse"] ?? "",
      personaInstrForCase["lab-technician"] ?? "",
      personaInstrForCase.veterinarian ?? "",
    ]
      .filter((s) => s.trim().length > 0)
      .join("\n\n");
    const fullStemCorpus = [
      clinicalDetailsText,
      isPlaceholderDiag ? "" : rawDiagText,
      isPlaceholderPhys ? "" : rawPhysText,
      extraInstrCorpus,
    ]
      .filter(Boolean)
      .join("\n");
    // On "check again" / "not in panel" follow-ups, evaluate the accumulated stage query
    // (plus any non-refusal test keyword the Nurse relayed) rather than bare "check again".
    const effectiveSemanticQuery = isRetryFollowUp
      ? [positiveQuery, assistantRelayDiagKeys.size > 0 ? Array.from(assistantRelayDiagKeys).join(" ") : ""]
          .filter(Boolean)
          .join(" ")
      : positiveSemanticQuery;
    // Skip semantic LLM on automatic Vet->Nurse handover and for diagnostic tests
    // when authoritative `structured_findings` cards are configured (preventing any
    // LLM scraping of `cases.details` or `stage_prompt` instruction prose).
    const semanticDiagAllowed = diagAllowed && !hasStructuredFindings;
    const needsSemantic =
      !isTutorHandover &&
      !(isToolCall && requestedReportIds.length > 0 && requestedCanonical.size === 0) &&
      Boolean(effectiveSemanticQuery) &&
      !isPureAvailability &&
      shouldRunSemanticFindingsFallback({
        queryText: effectiveSemanticQuery,
        detItemCount: detItems.length,
        requestedPhysCount: effectiveAuthoredPhysKeys.size,
        requestedDiagCount: semanticDiagAllowed ? effectiveAuthoredDiagKeys.size : 0,
        isBloodwork: semanticDiagAllowed ? isBloodwork : false,
        unmatchedLabels: semanticDiagAllowed ? [...detNotRecorded, ...unmatchedDiagForCheck] : detNotRecorded,
        detailsText: semanticDiagAllowed ? fullStemCorpus : [clinicalDetailsText, isPlaceholderPhys ? "" : rawPhysText].filter(Boolean).join("\n"),
      });

    let usedMatcher: "semantic" | "deterministic" = "deterministic";
    const items: FindingItem[] = [];
    const seen = new Set<string>();
    const notRecorded: string[] = [];

    if (needsSemantic) {
      const semanticDiagText = semanticDiagAllowed
        ? [isPlaceholderDiag ? "" : rawDiagText, extraInstrCorpus].filter(Boolean).join("\n\n")
        : "";
      const semantic = await matchFindingsSemantically({
        studentRequestText:
          isRetryFollowUp || assistantRelayDiagKeys.size > 0
            ? [
                positiveQuery || positiveSemanticQuery,
                assistantRelayDiagKeys.size > 0
                  ? `Nurse relayed: ${Array.from(assistantRelayDiagKeys).map((k) => DIAG_DISPLAY_LABELS[k] ?? k).join(", ")}`
                  : "",
              ]
                .filter(Boolean)
                .join(" | ")
            : positiveSemanticQuery || positiveQuery,
        physicalExamText: isPlaceholderPhys ? "" : rawPhysText,
        diagnosticText: semanticDiagText,
        detailsText: clinicalDetailsText,
        descriptionText: descText,
        conditionText: condText,
        physAllowed,
        diagAllowed: semanticDiagAllowed,
        sanitizeValue: (val, source) =>
          source === "diagnostic" ? cleanValue(sanitizeDiagnosticText(val)) : cleanValue(val),
      });

      if (semantic.usedLlm) {
        usedMatcher = "semantic";
        for (const it of semantic.items) {
          // Never allow a later semantic match to reintroduce a compound examination paragraph.
          if (it.source === "physical" && (examField(it.label) || examField(it.value))) continue;
          if (it.source === "physical" && requestedCanonical.size && !isRetryFollowUp) {
            const keys = parseRequestedKeys(it.label).canonical;
            if (keys.length && !keys.some(k => requestedCanonical.has(k))) continue;
          }
          const key = `${it.source === "physical" ? "phys" : "diag"}:${normalizeForMatch(it.label)}`;
          if (seen.has(key) || strictPhysicalKeys.has(key)) continue;
          if (it.source === "physical" && strictPhysicalKeys.size) {
            const keys = canonicalKeysForLabel(it.label);
            if (detItems.some(di => strictPhysicalKeys.has(di.key) &&
              canonicalKeysForLabel(di.label).some(k => keys.includes(k)))) continue;
          }
          seen.add(key);
          items.push({
            key,
            label: it.source === "physical" ? prettifyLabel(it.label) : capitalizeLabel(it.label),
            value: normalizeSpokenNumbersToDigits(it.value),
            source: it.source,
          });
        }

        // Hybrid safety net: merge any explicitly requested authored finding found by Layer 1
        // that Layer 2 omitted (e.g. missed inside a long document or dropped by strict excerpt checks).
        for (const di of detItems) {
          if (seen.has(di.key)) continue;
          const diNorm = normalizeForMatch(di.label);
          const alreadyCovered = items.some((existing) => {
            if (existing.source !== di.source) return false;
            const exNorm = normalizeForMatch(existing.label);
            if (exNorm === diNorm || exNorm.includes(diNorm) || diNorm.includes(exNorm)) return true;
            if (di.source === "physical") {
              const dk = canonicalKeysForLabel(di.label);
              const ek = canonicalKeysForLabel(existing.label);
              return dk.length > 0 && dk.some((k) => ek.includes(k));
            }
            const dDiag = findMatchingSynonymKeys(di.label, DIAG_SYNONYMS);
            const eDiag = findMatchingSynonymKeys(existing.label, DIAG_SYNONYMS);
            return dDiag.size > 0 && [...dDiag].some((k) => eDiag.has(k));
          });
          if (!alreadyCovered || strictPhysicalKeys.has(di.key)) {
            seen.add(di.key);
            items.push(di);
          }
        }

        notRecorded.push(...semantic.notRecorded);
      }
    }

    if (usedMatcher === "deterministic") {
      for (const di of detItems) {
        if (seen.has(di.key)) continue;
        seen.add(di.key);
        items.push(di);
      }
      notRecorded.push(...detNotRecorded);
    }

    // A media-only report is an authored finding too. Give it a stable card key
    // before simulation, then attach URLs only to rows released by the workup guard.
    const filesByKey = new Map<string, ResultMedia[]>();
    if (structuredMatchedBlocks.some(block => block.mediaIds?.length)) {
      const library = new Map(normalizeCaseMedia(caseRow.media)
        .filter(file => file.trigger === "result")
        .map(file => [file.id, resultMediaFile(file)]));
      for (const block of structuredMatchedBlocks) {
        if (!block.mediaIds?.length || isDeferredStructuredBlock(block) || unrequestedCulture(block)) continue;
        const files = block.mediaIds.map(id => library.get(id)).filter((file): file is ResultMedia => !!file);
        const key = "diag:media:" + block.id;
        if (files.length) filesByKey.set(key, files);
        items.push({
          key, source: "diagnostic", category: block.title,
          label: stripInitialQualifierForStudent(block.title),
          value: files.length ? "Review the attached media." : "Attachment unavailable.",
        });
      }
    }

    // Track explicitly requested specialised diagnostics (e.g. radiographs, endoscopy, Baermann)
    // that had no authored match so they surface cleanly under "Not recorded in case file".
    if (diagAllowed && userDiagKeys.size > 0) {
      for (const dk of userDiagKeys) {
        const displayLabel = DIAG_DISPLAY_LABELS[dk];
        if (!displayLabel) continue;
        const alreadyMatched = items.some((it) => {
          if (it.source !== "diagnostic") return false;
          return (
            findMatchingSynonymKeys(it.label, DIAG_SYNONYMS).has(dk) ||
            doesEntryBelongToPanel(it.label, dk, it.category)
          );
        });
        if (!alreadyMatched) {
          notRecorded.push(displayLabel);
        }
      }
    }

    if (diagAllowed && hasStructuredFindings && !resolveByName && requestedReportIds.length > 0) {
      const matchedIdSet = new Set(structuredMatchedBlocks.map((b) => b.id));
      const stageLockedIdSet = new Set(stageLockedMatchedBlocks.map((b) => b.id));
      for (const rid of requestedReportIds) {
        if (!matchedIdSet.has(rid) && !stageLockedIdSet.has(rid)) {
          const prettyId = capitalizeLabel(rid.replace(/_/g, " "));
          if (!notRecorded.some((n) => n.toLowerCase() === prettyId.toLowerCase())) {
            notRecorded.push(prettyId);
          }
        }
      }
    }
    // 2b) Apply explicit educator lab overrides & relative directives (no-colon /
    //     semicolon / conversational prose such as "neutrophils 9.63 × 10⁹/L;
    //     monocytes should be slightly above the reference range; lymphocytes
    //     within the selected interval"). On structured cases, restrict panel
    //     application strictly to the requested/matched blood panel(s) so
    //     unrequested tests can never leak in while directives authored in
    //     details, instructions, OR the card itself always apply cleanly.
    const matchedStructuredPanelKeys = new Set<string>();
    const reviewedPanels = new Set<string>();
    const matchedBloodBlockTexts: string[] = [];
    if (hasStructuredFindings) {
      for (const b of structuredMatchedBlocks) {
        const tag = `${b.id} ${b.title}`;
        let isBloodBlock = false;
        if (/\b(?:ha?ematolog\w*|cbc|complete\s+blood\s+count|hemogram)\b/i.test(tag)) {
          matchedStructuredPanelKeys.add("cbc");
          if (b.reviewed) reviewedPanels.add("cbc");
          isBloodBlock = true;
        }
        if (/\b(?:biochem\w*|serum\s+chem\w*|chemistry|metabolic\s+panel)\b/i.test(tag)) {
          matchedStructuredPanelKeys.add("chem");
          if (b.reviewed) reviewedPanels.add("chem");
          isBloodBlock = true;
        }
        if (/\b(?:electroly\w*)\b/i.test(tag)) {
          matchedStructuredPanelKeys.add("electrolytes");
          isBloodBlock = true;
        }
        if (/\b(?:coag\w*)\b/i.test(tag)) {
          matchedStructuredPanelKeys.add("coagulation");
          isBloodBlock = true;
        }
        if (/\b(?:blood\s+gas|abg|vbg)\b/i.test(tag)) {
          matchedStructuredPanelKeys.add("blood_gas");
          isBloodBlock = true;
        }
        if (/\b(?:urinalys\w*|urine)\b/i.test(tag)) {
          matchedStructuredPanelKeys.add("urinalysis");
        }
        // Numeric rows have already been read, with the author's units and interval.
        const blockText = b.rows?.length
          ? structuredFindingText({ content: "", rows: b.rows.filter(row => !/\d/.test(row.value)) })
          : structuredFindingText(b);
        if (!b.reviewed && isBloodBlock && blockText) {
          matchedBloodBlockTexts.push(`${b.title}\n${blockText}`);
        }
      }
    }
    const effectiveBloodPanelKeys = new Set<string>([
      ...userDiagKeys,
      ...matchedStructuredPanelKeys,
    ]);
    const structuredMatchedBlood = matchedStructuredPanelKeys.size > 0;
    if (diagAllowed && (positiveQuery || structuredMatchedBlood)) {
      const personaInstr = getCasePersonaInstructions((caseRow as Record<string, unknown>).settings);
      const overrideSources: Array<{ text: string; highPriority: boolean }> = hasStructuredFindings
        ? [
            { text: personaInstr.veterinarian ?? "", highPriority: true },
            { text: stagePromptText, highPriority: true },
            { text: nurseProfile?.behaviorPrompt ?? "", highPriority: true },
            { text: personaInstr["lab-technician"] ?? "", highPriority: true },
            { text: personaInstr["veterinary-nurse"] ?? "", highPriority: true },
            // Full case details may include subsequent visits. Use only unlocked, matched cards.
            ...matchedBloodBlockTexts.map((text) => ({ text, highPriority: true })),
          ]
        : [
            { text: clinicalDetailsText, highPriority: false },
            { text: isPlaceholderDiag ? "" : rawDiagText, highPriority: false },
            { text: personaInstr.veterinarian ?? "", highPriority: true },
            { text: stagePromptText, highPriority: true },
            { text: nurseProfile?.behaviorPrompt ?? "", highPriority: true },
            { text: personaInstr["lab-technician"] ?? "", highPriority: true },
            { text: personaInstr["veterinary-nurse"] ?? "", highPriority: true },
          ];
      const mergedOverrides = new Map<string, AuthorLabOverride & { highPriority: boolean }>();
      for (const src of overrideSources) {
        if (!src.text || !src.text.trim()) continue;
        const parsed = parseAuthorLabDirectives({
          text: src.text,
          caseId,
          labReferenceRanges: nurseProfile?.labReferenceRanges,
        });
        for (const ov of parsed) {
          const prev = mergedOverrides.get(ov.aliasKey);
          // Preserve an explicit abnormal/numeric override against being clobbered by a
          // later generic "within normal range" mention.
          if (prev && !prev.isNormalDirective && ov.isNormalDirective && !src.highPriority) {
            continue;
          }
          if (prev && !prev.isNormalDirective && ov.isNormalDirective && prev.highPriority) {
            continue;
          }
          mergedOverrides.set(ov.aliasKey, { ...ov, highPriority: src.highPriority });
        }
      }

      for (const ov of mergedOverrides.values()) {
        const panel = classifyFindingPanel({ label: ov.label, source: "diagnostic" });
        const basePanelId = panel.id.split("::")[0];
        if ((reviewedPanels.has("cbc") && basePanelId === "haematology") ||
            (reviewedPanels.has("chem") && ["biochemistry", "electrolytes"].includes(basePanelId))) continue;
        const matchesRequestedPanel =
          (basePanelId === "haematology" &&
            (isBloodwork || effectiveBloodPanelKeys.has("cbc"))) ||
          (basePanelId === "biochemistry" &&
            (isBloodwork || effectiveBloodPanelKeys.has("chem"))) ||
          (basePanelId === "additional" &&
            ((ov.aliasKey === "fibrinogen" && effectiveBloodPanelKeys.has("fibrinogen")) ||
              (ov.aliasKey === "serum amyloid a" && effectiveBloodPanelKeys.has("saa")) ||
              (ov.aliasKey === "troponin i" && effectiveBloodPanelKeys.has("troponin")))) ||
          (basePanelId === "electrolytes" &&
            (isBloodwork ||
              effectiveBloodPanelKeys.has("chem") ||
              effectiveBloodPanelKeys.has("electrolytes"))) ||
          (basePanelId === "urinalysis" && effectiveBloodPanelKeys.has("urinalysis")) ||
          (basePanelId === "blood_gas" && effectiveBloodPanelKeys.has("blood_gas")) ||
          (basePanelId === "coagulation" && effectiveBloodPanelKeys.has("coagulation")) ||
          (!hasStructuredFindings && diagnosticEntryMatchesUserText(ov.label, positiveQuery));
        if (!matchesRequestedPanel) continue;

        // Match ONLY blood-compartment rows — NEVER overwrite Tracheal Wash / BALF /
        // Peritoneal / Pleural / CSF / Synovial / Urinalysis rows with blood overrides!
        const existingIdx = items.findIndex(
          (it) =>
            it.source === "diagnostic" &&
            detectLabCompartment(it.label, it.category) === "blood" &&
            (normalizeForMatch(it.label) === normalizeForMatch(ov.label) ||
              findMatchingReferenceEntry(it.label, nurseProfile?.labReferenceRanges)?.label === ov.label ||
              normalizeForMatch(it.label) === normalizeForMatch(ov.aliasKey)),
        );
        const formattedVal = normalizeSpokenNumbersToDigits(ov.value);
        if (existingIdx !== -1) {
          if (authoredMeasurements.has(items[existingIdx].key)) continue;
          const existingHasNoNumber = !/\d/.test(items[existingIdx].value);
          const existingIsInstructionBlob = isLabGenerationInstructionRow(
            items[existingIdx].label,
            items[existingIdx].value,
          );
          if (
            ov.highPriority ||
            items[existingIdx].simulated === true ||
            existingHasNoNumber ||
            existingIsInstructionBlob
          ) {
            items[existingIdx] = {
              ...items[existingIdx],
              value: formattedVal,
              referenceRange: items[existingIdx].referenceRange || ov.referenceRange,
              simulated: ov.isNormalDirective,
            };
          }
        } else {
          const ovKey = `diag:${normalizeForMatch(ov.label)}`;
          seen.add(ovKey);
          items.push({
            key: ovKey,
            label: ov.label,
            value: formattedVal,
            source: "diagnostic",
            ...(ov.referenceRange ? { referenceRange: ov.referenceRange } : {}),
            simulated: ov.isNormalDirective,
          });
        }
      }
    }

    // 3) Simulate deterministic normal-range values from the species nurse's reference
    //    ranges ONLY for explicitly requested parameters absent from the case record
    //    (including auto-completing missing Haematology/Biochemistry analytes when a
    //    partial structured card only specifies abnormal or notable parameters, and
    //    supplying agreed normal defaults for unauthored specialised tests).
    //    Never simulate a normal default for a card locked to a later stage OR a
    //    deferred card intentionally skipped during automatic Tutor->Nurse handover.
    const suppressedSimBlocks = [...stageLockedMatchedBlocks, ...deferredHandoverSkippedBlocks];
    const suppressedDiagKeys = new Set(reviewedPanels);
    if (fwecDelay) suppressedDiagKeys.add("fwec");
    const suppressedModalities = new Set<SpecialisedModalityKey>();
    const suppressedCompartments = new Set<string>();
    for (const sb of suppressedSimBlocks) {
      for (const dk of findMatchingSynonymKeys(`${sb.title} ${sb.id.replace(/_/g, " ")}`, DIAG_SYNONYMS)) {
        suppressedDiagKeys.add(dk);
      }
      const mod = detectSpecialisedModalityKey(sb.title);
      if (mod) suppressedModalities.add(mod);
      const comp = detectLabCompartment(sb.title);
      if (comp !== "blood" && comp !== "imaging" && comp !== "microbiology") {
        suppressedCompartments.add(comp);
      }
    }
    // Expand before exclusion so the simulator cannot add back a locked panel.
    if (isBloodwork) {
      effectiveBloodPanelKeys.add("cbc");
      effectiveBloodPanelKeys.add("chem");
    }
    if (requestedTap && tapFinding) {
      suppressedDiagKeys.add("peritoneal_fluid");
      suppressedCompartments.add("peritoneal_fluid");
    }
    if (abdominalScan) {
      suppressedDiagKeys.add("scintigraphy");
      suppressedModalities.add("scintigraphy");
    }
    const diagKeysForSim = Array.from(effectiveBloodPanelKeys).filter(
      (dk) => !suppressedDiagKeys.has(dk),
    );
    const notRecordedForSim = notRecorded.filter((lbl) => {
      const mod = detectSpecialisedModalityKey(lbl);
      if (mod && suppressedModalities.has(mod)) return false;
      const comp = detectLabCompartment(lbl);
      if (suppressedCompartments.has(comp)) return false;
      for (const dk of findMatchingSynonymKeys(lbl, DIAG_SYNONYMS)) {
        if (suppressedDiagKeys.has(dk)) return false;
      }
      return true;
    });

    const diagSimulationAllowed =
      diagAllowed && !isPurePhysicalLatestTurn && !isPhysicalOnlyToolCall;
    const { simulatedItems, remainingNotRecorded } = resolveUnrecordedWithNormalSimulation({
      caseId,
      speciesKey: caseSpeciesKey,
      nurse: nurseProfile,
      userText: positiveQuery,
      existingItems: items,
      unrecordedLabels: notRecordedForSim,
      requestedPhysKeys: Array.from(requestedCanonical),
      requestedDiagKeys: diagSimulationAllowed ? diagKeysForSim : [],
      isGeneralBloodwork: false,
      physAllowed,
      diagAllowed: diagSimulationAllowed,
    });
    for (const sim of simulatedItems) {
      if (sim.source === "physical" && examField(sim.label)?.diagnostic) continue;
      if (seen.has(sim.key)) continue;
      seen.add(sim.key);
      items.push({
        key: sim.key,
        label: sim.label,
        value: normalizeSpokenNumbersToDigits(sim.value),
        source: sim.source,
        ...(sim.category ? { category: sim.category } : {}),
        ...(sim.referenceRange ? { referenceRange: sim.referenceRange } : {}),
        simulated: true,
      });
    }

    // 3a) Keep total WBC mathematically equal to the sum of present absolute leukocyte
    //     differential counts whenever WBC itself was not explicitly authored.
    if (diagAllowed && !reviewedPanels.has("cbc")) {
      reconcileWbcWithDifferential(items, nurseProfile?.labReferenceRanges);
    }

    // 3b) Final URL guard + strip duplicate `label === value` bare headings +
    //     consolidate respiratory auscultation into two canonical categories +
    //     enrich every finding with clean inline referenceRange, species reference
    //     range fallback (from nurseProfile), panel group, and abnormal flag.
    const enrichedItems: FindingItem[] = [];
    const enrichedSimFlags: boolean[] = [];
    for (const item of items) {
      // Strip inline URLs / Moredun citations BEFORE `isResourceOrUrlEntry` so genuine
      // clinical measurements with trailing citation links are kept cleanly!
      if (isResourceOrUrlEntry(item.label, "")) continue;
      const noUrlVal = stripUrlsAndCitations(item.value);
      if (!noUrlVal) continue;
      if (isResourceOrUrlEntry(item.label, noUrlVal)) continue;
      const normalizedRow = normalizeResultRowLabelAndValue(item.label, noUrlVal, item.source);
      if (!normalizedRow) continue;
      // Never render educator lab-generation prose (e.g. "lymphocytes within the
      // selected interval; monocytes just above it; ... Any other marker that is
      // missing, make it up within normal limits") as a patient result row — those
      // directives were already parsed into real numeric rows in Step 2b above.
      if (isLabGenerationInstructionRow(normalizedRow.label, normalizedRow.value)) continue;
      // Never show authoring / teaching commentary (e.g. a model-written
      // "Constructed chemistry values for teaching" label, or "Other unlisted
      // results to be assumed normal.") as if it were patient data.
      const metaSafeRow = sanitizeTeachingMetaRow(normalizedRow);
      if (!metaSafeRow) continue;
      normalizedRow.label = metaSafeRow.label;
      normalizedRow.value = metaSafeRow.value;
      const split = splitInlineReferenceRange(normalizedRow.value, item.referenceRange);
      let refRange = item.referenceRange?.trim() || split.referenceRange;
      if (!refRange && nurseProfile) {
        if (item.source === "diagnostic") {
          const refHit = findMatchingReferenceEntry(
            normalizedRow.label,
            nurseProfile.labReferenceRanges,
            [],
            item.category,
            split.value,
          );
          if (refHit?.range) refRange = refHit.range;
        } else {
          const refHit = findMatchingReferenceEntry(normalizedRow.label, nurseProfile.vitalReferenceRanges);
          if (refHit?.range) refRange = refHit.range;
        }
      }
      const respiratoryReport = item.source === "diagnostic" && item.category && pcrTitles.has(item.category);
      // Supplementary analytes belong to the requested dated report, too.
      if (item.source === "diagnostic" && !item.category && bloodTitles.size) {
        const base = classifyFindingPanel({ label: normalizedRow.label, source: item.source }).id;
        item.category = bloodTitles.get(base);
      }
      // Classify the assay once per specimen. The individual row names remain unchanged.
      const panel = classifyFindingPanel({
        label: respiratoryReport ? (isCultureTest(item.label) ? "Culture" : "PCR") : normalizedRow.label,
        source: item.source,
        category: item.category,
      });
      // Legacy notes, merged reports and normal simulation can bypass structured report locks.
      if (fwecDelay && item.source === "diagnostic" &&
          (panel.id.split("::")[0] === "fwec" || namesFwec(normalizedRow.label) || /\bepg\b/i.test(split.value))) continue;
      const abnormalFlag = evaluateAbnormalFlag(split.value, refRange, item.simulated);
      const nextEnriched: FindingItem = {
        key: item.key,
        label: normalizedRow.label,
        value: split.value,
        source: item.source,
        ...(item.category ? { category: item.category } : {}),
        panelId: panel.id,
        panelTitle: panel.title,
        ...(refRange ? { referenceRange: refRange } : {}),
        abnormalFlag,
        ...(item.simulated ? { simulated: true } : {}),
      };
      // Deduplicate consolidated respiratory auscultation rows (preferring authored over simulated)
      if (
        item.source === "physical" &&
        (normalizedRow.label === CANONICAL_AUSCULTATION_AT_REST ||
          normalizedRow.label === CANONICAL_AUSCULTATION_REBREATHING)
      ) {
        const dupIdx = enrichedItems.findIndex(
          (ex) => ex.source === "physical" && ex.label === normalizedRow.label,
        );
        if (dupIdx !== -1) {
          const existingIsSim = enrichedSimFlags[dupIdx];
          const incomingIsSim = item.simulated === true;
          if (
            (existingIsSim && !incomingIsSim) ||
            (existingIsSim === incomingIsSim && split.value.length > enrichedItems[dupIdx].value.length)
          ) {
            enrichedItems[dupIdx] = nextEnriched;
            enrichedSimFlags[dupIdx] = incomingIsSim;
          }
          continue;
        }
      }
      enrichedItems.push(nextEnriched);
      enrichedSimFlags.push(item.simulated === true);
    }

    // 4) Optional stepwise first-opinion workup guardrail: on Easy/Medium cases, when
    //    a student jumps directly to an invasive/advanced procedure (e.g. tracheal wash,
    //    BAL, endoscopy, centesis) before physical exam or simpler first-opinion tests,
    //    hold it with an explicit notice (and 1-click "Release anyway" / verbal override).
    let finalItems = enrichedItems;
    let heldForWorkup: HeldWorkupItem[] = [];
    if (enforceWorkupOrder && enrichedItems.length > 0) {
      const partitioned = partitionPrematureInvasiveFindings({
        items: enrichedItems,
        alreadyRevealed,
        currentStageIndex: stageIndex,
        currentStageTitle: stageTitle,
        allStageTitles,
        caseSourceText: `${rawDiagText}\n${detailsText}`,
        difficulty:
          typeof (caseRow as Record<string, unknown>).difficulty === "string"
            ? ((caseRow as Record<string, unknown>).difficulty as string)
            : "Medium",
        latestUserText: latestUserText || userText,
        overriddenKeys: overriddenWorkupKeys,
      });
      finalItems = partitioned.releasedItems;
      heldForWorkup = partitioned.heldItems;
    }

    for (const finding of finalItems) {
      const files = filesByKey.get(finding.key);
      if (files) finding.media = files;
    }

    console.log("[live/findings]", { stageType: normalizeStageType(stageType), revealed: finalItems.length });
    console.log(
      "[live/findings]",
      JSON.stringify({
        matcher: usedMatcher,
        stageTypeRaw: stageType,
        stageType: normalizeStageType(stageType),
        physEntries: physEntries.length,
        diagEntries: diagEntries.length,
        physTextLength: physText.length,
        physAllowed,
        diagAllowed,
        isPlaceholderPhys,
        isPlaceholderDiag,
        detailsLength: detailsText.length,
        revealed: finalItems.length,
        heldForWorkup: heldForWorkup.map((h) => h.key),
        blockedByStage,
        simulatedNormals: simulatedItems.length,
        notRecorded: remainingNotRecorded,
      })
    );
    // On automatic Vet->Nurse handover, suppress generic/incidental notRecorded noise
    // (students can still request bespoke parameters directly from the nurse).
    const responseNotRecorded = isTutorHandover ? [] : remainingNotRecorded;
    if (diagAllowed && !isTutorHandover) {
      const unavailable = procedures.map(f => f.label);
      if (abdominalScan) unavailable.push("Scintigraphy");
      for (const name of unavailable) {
        if (name === "Abdominocentesis" && finalItems.some(i => i.panelId === "peritoneal_fluid")) continue;
        if (!finalItems.some(i => i.label === name || (name === "Scintigraphy" && i.panelId === "scintigraphy")) &&
            !responseNotRecorded.includes(name) && !blockedByStage.includes(name) && !heldForWorkup.length) {
          responseNotRecorded.push(name);
        }
      }
    }

    return NextResponse.json({
      items: finalItems,
      notRecorded: responseNotRecorded,
      heldForWorkup,
      blockedByStage,
      debug: {
        stageType: normalizeStageType(stageType),
        physEntries: physEntries.length,
        diagEntries: diagEntries.length,
        physAllowed,
        diagAllowed,
        matcher: usedMatcher,
        isPlaceholderPhys,
        simulatedNormals: simulatedItems.length,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Live findings lookup failed:", err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
