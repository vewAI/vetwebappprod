import type { Message } from "@/features/chat/models/chat";
import { nurseInvitationId } from "./nurseHandover";

export type PersonaCueTarget = {
  roleKey: string;
  label?: string;
  displayName?: string;
};

export type PersonaCueMatch = {
  cueId: string;
  targetRoleKey: string;
};

const PERSONA_NEGATION_OR_DEFERRAL_RE =
  /\b(?:don['’]?t|do\s+not|not\s+yet|not\s+now|not\s+switch|not\s+click|not\s+talk|not\s+ask|before\b|later\b|once\s+you|when\s+you\s+have|next\s+stage|no\s+need|shouldn['’]?t|avoid|wait\b|already|rather\s+than|instead\s+of)\b/i;

const DIRECTIVE_LEAD_VERBS =
  String.raw`(?:click(?:\s+on)?|tap(?:\s+on)?|press|select|switch(?:\s+back)?\s+to|go(?:\s+back|\s+over)?\s+to|head(?:\s+back|\s+over)?\s+to|return\s+to|visit|speak(?:\s+back)?\s+(?:with|to)|talk(?:\s+back)?\s+(?:with|to)|chat\s+(?:with|to)|ask|check(?:\s+in)?\s+with|consult(?:\s+with)?|see|open|update|inform|tell|brief|reassure)`;

const COLLECT_OR_DISCUSS_VERBS =
  String.raw`(?:collect|get|obtain|request|pick\s+up|check|fetch|gather|discuss|explain|share|review|go\s+over|outline|present|communicate)`;

const NEXT_STAGE_NEGATION_OR_DEFERRAL_RE =
  /\b(?:don['’]?t|do\s+not|not\s+yet|not\s+ready|before\s+(?:we|you)\s+(?:move|go|advance|proceed|click|transition)|wait\b|hold\s+off|first\s+let|already|save\s+[^.!?]{0,40}\s+for\s+the\s+next\s+stage|leave\s+[^.!?]{0,40}\s+for\s+the\s+next\s+stage|in\s+the\s+next\s+stage\s+(?:we|you)\s+(?:will|can|may)|until\s+(?:we|you))\b/i;

const NEXT_STAGE_INVITE_PATTERNS: RegExp[] = [
  /\b(?:click(?:\s+on)?|press|tap(?:\s+on)?|hit|use|select)\s+(?:the\s+)?["'“”]?next\s+stage["'“”]?(?:\s+button)?\b/i,
  /\b(?:move(?:\s+on)?|advance|proceed|go\s+ahead(?:\s+and\s+(?:move|advance|proceed|go))?|continue|transition)\s+(?:on\s+)?to\s+the\s+next\s+stage\b/i,
  /\b(?:ready\s+to\s+(?:move(?:\s+on)?|advance|proceed|go)\s+to\s+the\s+next\s+stage|ready\s+for\s+the\s+next\s+stage|time\s+to\s+(?:move(?:\s+on)?|advance|proceed)\s+to\s+the\s+next\s+stage)\b/i,
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitSentences(content: string): string[] {
  const placeholder = "\uE000";
  const protectedText = content.replace(/\b(Dr|Mr|Mrs|Ms|Prof)\./gi, `$1${placeholder}`);
  return protectedText
    .split(/[.!?;\n]+/)
    .map((s) => s.replaceAll(placeholder, ".").trim())
    .filter(Boolean);
}

const GENERIC_SKIP_TOKENS = new Set([
  "the",
  "pet",
  "horse",
  "dog",
  "cat",
  "cow",
  "vet",
  "own",
  "nur",
  "lab",
  "mrs",
  "mr",
  "ms",
  "dr",
  "prof",
  "client",
  "owner",
  "nurse",
  "tutor",
  "veterinarian",
  "technician",
]);

function buildTargetPatterns(target: PersonaCueTarget): RegExp[] {
  const phrases: string[] = [];

  if (target.roleKey === "veterinary-nurse" || target.roleKey.startsWith("veterinary-nurse-")) {
    phrases.push(String.raw`(?:the\s+|our\s+|your\s+)?(?:veterinary\s+)?nurse(?:\s+(?:tab|button|icon|avatar))?`);
  } else if (target.roleKey === "owner" || target.roleKey.startsWith("owner-")) {
    phrases.push(
      String.raw`(?:the\s+|our\s+|your\s+)?(?:animal\s+|horse\s+|patient\s+|pet\s+)?(?:owner|client)(?:\s+(?:tab|button|icon|avatar))?`,
    );
  } else if (target.roleKey === "veterinarian" || target.roleKey.startsWith("veterinarian-")) {
    phrases.push(
      String.raw`(?:the\s+|your\s+)?(?:veterinary\s+)?(?:tutor|veterinarian|vet|clinician|supervisor)(?:\s+(?:tab|button|icon|avatar))?`,
    );
  } else if (target.roleKey === "lab-technician" || target.roleKey.startsWith("lab-technician-")) {
    phrases.push(
      String.raw`(?:the\s+|our\s+|your\s+)?(?:lab(?:oratory)?\s+tech(?:nician)?|lab)(?:\s+(?:tab|button|icon|avatar))?`,
    );
  }

  const label = (target.label ?? "").trim();
  if (label.length >= 4 && !GENERIC_SKIP_TOKENS.has(label.toLowerCase())) {
    phrases.push(String.raw`(?:the\s+|our\s+|your\s+)?${escapeRegex(label)}(?:\s+(?:tab|button|icon|avatar))?`);
  }

  const displayName = (target.displayName ?? "").trim();
  if (displayName.length >= 3) {
    const cleanFull = displayName.replace(/\s+/g, " ");
    if (!GENERIC_SKIP_TOKENS.has(cleanFull.toLowerCase())) {
      phrases.push(escapeRegex(cleanFull));
    }
    const tokens = cleanFull.split(/\s+/).filter(Boolean);
    const firstNonHonorific = tokens.find(
      (token) => token.length >= 3 && !GENERIC_SKIP_TOKENS.has(token.replace(/\.$/, "").toLowerCase()),
    );
    if (firstNonHonorific && firstNonHonorific.toLowerCase() !== cleanFull.toLowerCase()) {
      phrases.push(escapeRegex(firstNonHonorific));
    }
  }

  if (phrases.length === 0) return [];
  const targetUnion = `(?:${phrases.join("|")})`;
  return [
    new RegExp(String.raw`\b${DIRECTIVE_LEAD_VERBS}\s+${targetUnion}\b`, "i"),
    new RegExp(String.raw`\b${COLLECT_OR_DISCUSS_VERBS}\b.{0,85}\b(?:from|with|to|via)\s+${targetUnion}\b`, "i"),
  ];
}

/**
 * Detects whether the latest assistant turn in the current stage affirmatively
 * invites the student to click/switch to another visible persona (Nurse, Owner,
 * Vet/Tutor, Lab Tech, or custom persona such as Yard Manager).
 */
export function resolvePersonaCueInvitation(params: {
  messages: readonly Message[];
  stageIndex: number;
  activePersonaRoleKey: string;
  availablePersonas: readonly PersonaCueTarget[];
}): PersonaCueMatch | null {
  const { messages, stageIndex, activePersonaRoleKey, availablePersonas } = params;

  // Preserve exact tutor->nurse detection semantics when Nurse is visible and inactive.
  const nurseTarget = availablePersonas.find(
    (p) => p.roleKey === "veterinary-nurse" && p.roleKey !== activePersonaRoleKey,
  );
  if (nurseTarget) {
    const legacyNurseInviteId = nurseInvitationId(messages, stageIndex);
    if (legacyNurseInviteId) {
      return {
        cueId: `${legacyNurseInviteId}:veterinary-nurse`,
        targetRoleKey: "veterinary-nurse",
      };
    }
  }

  let latestAssistant: Message | null = null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.stageIndex !== stageIndex || m.role !== "assistant") continue;
    latestAssistant = m;
    break;
  }
  if (!latestAssistant || !latestAssistant.content) return null;

  const speakerRole = latestAssistant.personaRoleKey ?? "";
  const sentences = splitSentences(latestAssistant.content);

  for (const target of availablePersonas) {
    if (target.roleKey === activePersonaRoleKey) continue;
    if (speakerRole && target.roleKey === speakerRole) continue;
    const patterns = buildTargetPatterns(target);
    if (patterns.length === 0) continue;

    const matched = sentences.some((sentence) => {
      if (PERSONA_NEGATION_OR_DEFERRAL_RE.test(sentence)) return false;
      return patterns.some((re) => re.test(sentence));
    });
    if (matched) {
      return {
        cueId: `${latestAssistant.id}:${target.roleKey}`,
        targetRoleKey: target.roleKey,
      };
    }
  }

  return null;
}

/**
 * When a student enters a stage whose configured primary persona differs from
 * the persona they are currently viewing (for example, advancing to an Owner or
 * Vet stage while still viewing the Nurse), points them to the stage's persona
 * until they switch to it.
 */
export function resolveStagePersonaMismatchCue(params: {
  stageIndex: number;
  stagePersonaRoleKey: string | null | undefined;
  activePersonaRoleKey: string;
  visiblePersonaRoles: readonly string[];
  acknowledgedCueIds: ReadonlySet<string>;
}): PersonaCueMatch | null {
  const {
    stageIndex,
    stagePersonaRoleKey,
    activePersonaRoleKey,
    visiblePersonaRoles,
    acknowledgedCueIds,
  } = params;
  if (!stagePersonaRoleKey) return null;
  if (stagePersonaRoleKey === activePersonaRoleKey) return null;
  if (!visiblePersonaRoles.includes(stagePersonaRoleKey)) return null;

  const cueId = `stage:${stageIndex}:${stagePersonaRoleKey}`;
  if (acknowledgedCueIds.has(cueId)) return null;
  return {
    cueId,
    targetRoleKey: stagePersonaRoleKey,
  };
}

/**
 * Detects whether the latest assistant message in the current stage
 * affirmatively tells the student it is time to click Next Stage / advance.
 */
export function nextStageInvitationId(
  messages: readonly Message[],
  stageIndex: number,
): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.stageIndex !== stageIndex || m.role !== "assistant") continue;
    const sentences = splitSentences(m.content ?? "");
    const invited = sentences.some((sentence) => {
      if (NEXT_STAGE_NEGATION_OR_DEFERRAL_RE.test(sentence)) return false;
      return NEXT_STAGE_INVITE_PATTERNS.some((re) => re.test(sentence));
    });
    return invited ? m.id : null;
  }
  return null;
}
