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

  if ((!isVet && !isNurse) || (opts?.revealedFindings === undefined && !pacingStatus)) {
    return transcript;
  }

  const findings = opts?.revealedFindings;
  const blocks: string[] = [];
  if (transcript) blocks.push(transcript);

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

  if (pacingStatus) {
    blocks.push(pacingStatus);
  }

  return blocks.join("\n\n");
}
