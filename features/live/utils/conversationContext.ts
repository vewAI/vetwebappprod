import type { Message } from "@/features/chat/models/chat";
import { buildWorkupProgressContext } from "./clinicalWorkupGuard";

export type RevealedFindingSummary = {
  label: string;
  value: string;
  source: "physical" | "diagnostic";
};

function isVeterinarianViewer(roleKey: string | null): boolean {
  return Boolean(roleKey && (roleKey === "veterinarian" || roleKey.startsWith("veterinarian-")));
}

function isClinicalStaffViewer(roleKey: string | null): boolean {
  return roleKey === "veterinary-nurse" || roleKey === "lab-technician";
}

/**
 * Formats the transcript so a freshly connected (or reconnected) Live session
 * can replay it to the model and keep conversational continuity.
 *
 * `viewerRoleKey` marks which persona is receiving the context: their own
 * past lines are labelled "You" while other participants keep their display
 * role, so the model never role-confuses with other speakers.
 *
 * When the viewer is the Veterinary Tutor (`veterinarian`) and `revealedFindings`
 * is supplied, appends a compact `[RESULT PANEL STATUS]` summary of which exam
 * and laboratory results the student has already obtained from the nurse so
 * iterative `VET <-> NURSE` loops stay synchronized without spilling unrequested
 * findings.
 */
export function buildConversationContext(
  messages: Message[],
  opts?: {
    viewerRoleKey?: string | null;
    revealedFindings?: readonly RevealedFindingSummary[];
    currentStageIndex?: number;
    allStageTitles?: readonly string[];
    pacingStatus?: string;
    earlierMentionedTests?: readonly string[];
    /** Titles of the structured diagnostic chunks available in this case. */
    structuredFindingTitles?: readonly string[];
  }
): string {
  const viewerRoleKey = opts?.viewerRoleKey ?? null;
  const transcript = messages
    .filter((m) => typeof m.content === "string" && m.content.trim() && !m.content.startsWith("[SYS_TRIGGER]") && !m.content.startsWith("[HANDOFF]"))
    .map((m) => {
      let speaker: string;
      if (m.role === "user") {
        speaker = "Student";
      } else if (viewerRoleKey && m.personaRoleKey === viewerRoleKey) {
        speaker = "You";
      } else {
        speaker = m.displayRole ?? "Team member";
      }
      return `${speaker}: ${m.content}`;
    })
    .join("\n\n");

  const isVet = isVeterinarianViewer(viewerRoleKey);
  const isNurse = isClinicalStaffViewer(viewerRoleKey);
  const pacingStatus = isVet && opts?.pacingStatus?.trim() ? opts.pacingStatus.trim() : "";
  const earlierTests =
    isVet && Array.isArray(opts?.earlierMentionedTests)
      ? opts.earlierMentionedTests.map((t) => t.trim()).filter(Boolean)
      : [];

  if (
    (!isVet && !isNurse) ||
    (opts?.revealedFindings === undefined && !pacingStatus && earlierTests.length === 0 && !(isNurse && transcript))
  ) {
    return transcript;
  }

  const findings = opts?.revealedFindings;
  const blocks: string[] = [];
  if (transcript) blocks.push(transcript);

  if (isNurse && transcript) {
    blocks.push(
      "[ROLE REMINDER FOR NURSE: Earlier turns above may include the Veterinary Tutor's clinical, parasite/life-cycle, or interpretation questions. Those belong strictly to the Veterinary Tutor — NEVER continue, echo, or ask clinical/interpretation questions or provide explanations yourself. Fulfill requested Result Panel items concisely and neutrally, following any case-specific and innate nurse instructions above all default templates.]",
    );
  }

  const structuredTitles = Array.isArray(opts?.structuredFindingTitles)
    ? opts!.structuredFindingTitles!.map((t) => String(t).trim()).filter(Boolean)
    : [];
  if (isNurse && structuredTitles.length > 0) {
    blocks.push(
      `[AVAILABLE DIAGNOSTIC TESTS IN THIS CASE — INDEX ONLY: ${structuredTitles.join(", ")}. These are the only structured tests on file. Results appear in the Result Panel one requested test at a time — never list or summarise the values of tests the student has not asked for.]`,
    );
  }

  if (isNurse && findings !== undefined) {
    const nurseStatusBlock =
      findings.length > 0
        ? [
            "[RESULT PANEL STATUS — ALREADY DISPLAYED in the student's Result Panel right now:]",
            ...findings.slice(-40).map((f) => `- [${f.source === "physical" ? "Exam" : "Lab/Diag"}] ${f.label}`),
            "IMPORTANT: ONLY items named in this list count as displayed — never claim a parameter, test, or value is already in the panel if it is not listed here. Every item listed above is ALREADY visible in the student's Result Panel. If the student asks for an item that is already listed above, do NOT say 'wait, I will provide them' — calmly confirm it is already in their Result Panel (e.g. 'Those are already in your Result Panel, Doctor — let me know if you need me to read any of them aloud.'). Only read a value aloud if the student says it is missing from their panel or asks you to read it aloud.",
          ].join("\n")
        : "[RESULT PANEL STATUS: Nothing has been added to the student's Result Panel yet.]";
    blocks.push(nurseStatusBlock);
  }

  if (isVet && findings !== undefined) {
    const statusBlock =
      findings.length > 0
        ? [
            "[RESULT PANEL STATUS — findings the student has already obtained from the nurse so far:]",
            ...findings.slice(-40).map((f) => `- [${f.source === "physical" ? "Exam" : "Lab/Diag"}] ${f.label}: ${f.value}`),
            "Do NOT assume the student has seen any finding or test NOT listed above. If another exam parameter or test is needed, guide them to ask the nurse.",
          ].join("\n")
        : "[RESULT PANEL STATUS: The student has NOT obtained any physical exam or laboratory results from the nurse yet. Do NOT refer to exam/lab values as if the student has seen them; guide them to ask the nurse when data is needed.]";
    blocks.push(statusBlock);
  }

  if (findings !== undefined && opts?.allStageTitles && opts.allStageTitles.length > 0) {
    blocks.push(
      buildWorkupProgressContext({
        revealedFindings: findings,
        currentStageIndex: opts.currentStageIndex,
        allStageTitles: opts.allStageTitles,
      }),
    );
  }

  if (earlierTests.length > 0) {
    blocks.push(
      `[TESTS MENTIONED IN AN EARLIER STAGE (BEFORE DIAGNOSTICS WERE UNLOCKED): The student previously mentioned ${earlierTests.join(", ")} in an earlier stage. Recall these naturally during this stage's planning discussion and ask the student to justify why each is indicated before adding any other tests and directing them once to the Nurse.]`,
    );
  }

  if (pacingStatus) {
    blocks.push(pacingStatus);
  }

  return blocks.join("\n\n");
}

/**
 * Builds the hidden `[SYS_TRIGGER]` prompt that asks the Veterinary Tutor to
 * briefly explain what is expected at the start of Stage 1 or each newly entered stage.
 * Always prefixed with `[SYS_TRIGGER]` so it is excluded from transcripts and replays.
 */
export function buildTutorStageBriefingTrigger(params: {
  stageTitle: string;
  stageDescription?: string | null;
  suggestedMinutes?: number | null;
  isFirstStage: boolean;
  hasNurse: boolean;
  difficulty?: string | null;
  earlierMentionedTests?: readonly string[];
}): string {
  const title = params.stageTitle.trim() || "this stage";
  const desc = (params.stageDescription ?? "").trim().replace(/\s+/g, " ").slice(0, 260);
  const timingNote =
    typeof params.suggestedMinutes === "number" && params.suggestedMinutes > 0
      ? ` (suggested time: ${Math.round(params.suggestedMinutes * 10) / 10} min)`
      : "";
  const diff = (params.difficulty ?? "Medium").trim().toLowerCase();

  const timerResetNote = !params.isFirstStage
    ? " The stage timer has just reset for this new stage with the full suggested time remaining — completely disregard any earlier overtime notices or Next Stage reminders from previous stages."
    : "";

  if (diff === "hard") {
    return `[SYS_TRIGGER] ${params.isFirstStage ? "The session is starting" : "The student has moved"} on stage "${title}"${timingNote}.${timerResetNote} In ONE brief, neutral sentence, introduce the stage${params.isFirstStage ? " and your role" : " without re-introducing yourself"} and invite the student to proceed. Do not provide clinical hints, unrequested values, or spoilers.`;
  }

  const nurseReminder = params.hasNurse
    ? " If raw exam measurements or diagnostic results are needed here, briefly mention that you will plan and justify the full list together first before they click the Nurse once to collect all the results."
    : "";
  const earlierList = Array.isArray(params.earlierMentionedTests)
    ? params.earlierMentionedTests.map((t) => t.trim()).filter(Boolean)
    : [];
  const earlierTestsNote =
    earlierList.length > 0
      ? ` Recall that in an earlier stage (before diagnostics were unlocked) the student already mentioned: ${earlierList.join(", ")} — reference those explicitly and ask them to justify those along with any other tests they want to include in this stage's plan.`
      : "";
  const objectiveHint = desc ? ` Stage focus: ${desc}.` : "";
  const opener = params.isFirstStage
    ? `This is the start of Stage 1: "${title}"${timingNote}.`
    : `The student has just advanced to "${title}"${timingNote}.${timerResetNote} Do NOT re-introduce yourself and do NOT repeat previous stages.`;

  return `[SYS_TRIGGER] ${opener}${objectiveHint} In 1-2 brief, calm sentences, explain what is expected of the student in this stage and invite them to begin.${earlierTestsNote}${nurseReminder} Follow any stage-specific or persona instructions you hold, and do NOT give away the diagnosis, upcoming stages, or unrequested exam/lab findings.`;
}
