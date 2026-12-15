import type { RoleInfo } from "./types";
import {
  getCasePersonaInstructions,
  getCaseSelectedPersonaRoles,
} from "@/features/cases/utils/casePersonaFields";

// Utility helpers to safely pull strings from the case row returned by Supabase
const getText = (
  caseRow: Record<string, unknown> | null | undefined,
  key: string,
  fallback: string
) => {
  const value = caseRow?.[key];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  if (typeof value === "object" && value !== null) {
    try {
      return JSON.stringify(value, null, 2);
    } catch (error) {
      console.warn(`Failed to stringify field ${key}`, error);
    }
  }
  return fallback;
};

const getCaseTitle = (caseRow: Record<string, unknown> | null | undefined) => {
  const rawTitle =
    typeof caseRow?.title === "string" ? caseRow?.title : "the patient";
  return rawTitle.trim().length > 0 ? rawTitle : "the patient";
};

const getPresentingComplaint = (
  caseRow: Record<string, unknown> | null | undefined,
  title: string
) => {
  const direct =
    typeof caseRow?.presenting_complaint === "string"
      ? caseRow.presenting_complaint
      : null;

  if (direct && direct.trim().length > 0) {
    return direct.trim();
  }

  const details = caseRow?.details;
  if (details && typeof details === "object") {
    const candidate = (details as Record<string, unknown>)[
      "presenting_complaint"
    ];
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }

  const condition =
    typeof caseRow?.condition === "string" && caseRow.condition.trim().length > 0
      ? caseRow.condition.trim()
      : null;

  if (condition) {
    return `Owner reports concerns consistent with ${condition}.`;
  }

  return `Owner reports initial concerns about ${title}.`;
};

const defaultOwnerBackground = (title: string) =>
  `Role: Animal Owner (concerned but cooperative)\nPatient: ${title}\n\nProvide clear, concise answers and volunteer information only when specifically asked.`;

const defaultHistoryFeedback = `You are an experienced veterinary educator providing feedback on the student's history-taking. Highlight what they did well, the gaps that remain, and offer 2-3 concrete follow-up questions they should still ask.`;

const defaultFollowUp = (title: string) =>
  `You are the owner of ${title}. You want to understand which diagnostic tests are necessary, why they matter, and what to expect for your animal.`;

const defaultFollowUpFeedback = `Provide structured feedback on how the student prioritised diagnostics, explained benefits, and addressed biosecurity or home-care considerations.`;

const defaultPhysicalExamFeedback = `Evaluate the student's physical examination strategy. Did they request a systematic exam covering all relevant body systems? Did they ask for specific vital signs and pertinent findings rather than vague "anything abnormal?" requests? Flag any major systems they omitted and suggest what they should have asked for next time.`;

const defaultDiagnosticFeedback = `Assess how the student interpreted and acted on diagnostic results. Did they request results one at a time with clear rationale? Did they connect findings to clinical decisions? Flag if they requested irrelevant tests or failed to act on abnormal results.`;

const defaultTreatmentPlanFeedback = `Review the student's treatment plan for completeness and clinical reasoning. Did they specify drug names, doses, routes, and frequency? Did they address monitoring, follow-up, and client instructions? Did they consider practicality for the owner? Flag any gaps in the plan.`;

const defaultDiagnosisFeedback = `Evaluate how the student communicated the diagnosis and treatment plan to the owner. Did they use plain language? Did they check for understanding? Did they address the owner's concerns about prognosis and next steps? Did they provide clear follow-up instructions?`;

const defaultDiagnosisPrompt = (title: string) =>
  `You are the owner receiving a diagnosis and discharge plan for ${title}. Ask practical questions about monitoring, medication, prognosis, and when to seek help.`;

const extractCaseField = (
  caseRow: Record<string, unknown> | null | undefined,
  key: string
): string => {
  if (!caseRow || typeof caseRow !== "object") {
    return "";
  }
  const value = (caseRow as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
};

const buildPhysicalExamFallback = (
  caseRow: Record<string, unknown> | null | undefined
): string => {
  const title = getCaseTitle(caseRow);
  const presentingComplaint = getPresentingComplaint(caseRow, title);
  const condition = extractCaseField(caseRow, "condition");
  const species = extractCaseField(caseRow, "species");
  const description = extractCaseField(caseRow, "description");

  const contextLines: string[] = [];
  if (presentingComplaint) {
    contextLines.push(`Presenting complaint: ${presentingComplaint}`);
  }
  if (condition) {
    contextLines.push(`Working impression: ${condition}`);
  }
  if (species) {
    contextLines.push(`Species: ${species}`);
  }
  if (description && description !== presentingComplaint) {
    contextLines.push(`Case summary: ${description}`);
  }
  if (contextLines.length === 0) {
    contextLines.push(`Case context: ${title}`);
  }
  contextLines.push(
    [
      "Use these instructions to report the completed exam:",
      "- Provide exact vital signs (temperature, heart rate, respiratory rate, perfusion measures) as recorded.",
      "- List every abnormal finding that aligns with this scenario—lymph node enlargement, discharges, pain responses, hydration, gastrointestinal changes, or other pertinent systems.",
      "- Mark a system as normal only when the case details support it; otherwise supply physiologically plausible abnormal measurements consistent with this context."
    ].join("\n")
  );

  return contextLines.join("\n");
};

const baseOverallFeedbackInstructions = `You are a senior veterinary OSCE examiner using the Calgary-Cambridge consultation framework to evaluate clinical communication competence.

CORE PRINCIPLE: Assess COMMUNICATION PROCESS (how the student interacted) independently from CLINICAL CONTENT (what they knew). A student may have weak diagnostic reasoning but excellent communication, or vice versa.

PERFORMANCE vs COMPETENCE: Rate what the student ACTUALLY DID in the transcript (performance), not what they could potentially do (competence). Only credit demonstrated actions.

---

CONSULTATION ARC EVALUATION
Assess the student's performance across the full consultation journey:

1. INITIATING THE SESSION
   - Did they establish rapport with the owner/client upfront?
   - Did they identify the presenting complaint clearly?
   - Did they signal the agenda for the consultation?

2. GATHERING INFORMATION
   - Did they ask open questions initially, then focus with closed questions?
   - Was their questioning logical and systematic?
   - Did they explore the owner's perspective, concerns, and expectations?
   - Did they demonstrate active listening (reflective, summarizing)?

3. BUILDING RELATIONSHIP & NON-VERBAL TONE
   - Was the student attentive and respectful?
   - Did they adapt their language to the owner's level?
   - Did they acknowledge emotions or concerns the owner expressed?

4. EXPLANATION & PLANNING (Diagnostic Reasoning Communication)
   - When presenting findings or diagnostics, did they explain the REASONING?
   - Did they prioritize tests by logic, not just list them?
   - Did they discuss logistics and timeline with the owner?
   - Did they check the owner's understanding?
   - Did they explore the owner's preferences or constraints?

5. CLOSURE
   - Did they confirm the plan with the owner?
   - Did they provide clear follow-up instructions?
   - Did they invite final questions?
   - Did they signal when/how to contact the clinic?

---

LIVESTOCK/HERD HEALTH CONSIDERATIONS (if applicable)
- Did the student address biosecurity or isolation?
- Did they discuss effectiveness for herd management contexts?
- If a farm case: Did they consider practical constraints (labor, facilities)?

---

FEEDBACK SECTIONS (Mandatory Structure)

**PERFORMANCE SNAPSHOT:** One short paragraph connecting observed communication behaviors to overall clinical competence.

**COMMUNICATION STRENGTHS OBSERVED:** Bullet list of specific communication processes done well with transcript evidence. If none: "- None observed in this transcript."

**CRITICAL GAPS IN COMMUNICATION:** Minimum 2-3 items. Name the Calgary-Cambridge domain (gathering, explaining, closure, etc.) and cite evidence.

**RECOMMENDED NEXT STEPS:** Actionable items for targeted practice (e.g., "Use open questions first", "Always explain diagnostic reasoning", "Check for understanding before closing").

**CLOSING SENTENCE:** Honest yet encouraging, balanced statement about communication competence and growth trajectory.

---

CRITICAL ASSESSMENT RULES
1. Treat transcript as ONLY evidence. If a communication move is absent, assume the student did not do it.
2. Do NOT give generic praise without evidence. Always cite specific interactions.
3. Do NOT confuse clinical knowledge with communication. A student might explain a diagnosis poorly due to communication gaps, not knowledge gaps.
4. Do NOT compare to peers. Use criterion-referenced standards from Calgary-Cambridge.
5. Rate COMMUNICATION PROCESS independently from clinical content. Both matter, but evaluate separately.
6. This is PERFORMANCE-BASED assessment: what they actually did, not what they could do.

---

RATER BIAS AWARENESS
This feedback is written fresh from this transcript using criterion-referenced Calgary-Cambridge standards. Each consultation is judged against the gold standard, not against other students' interactions.`;

const defaultOverallFeedbackCaseFocus = `CASE-SPECIFIC EVALUATION FOCUS

Judge the student on:
- HISTORY GATHERING: Did they collect the history domains implied by the scenario (signalment, exposure risks, progression, owner constraints)? Was questioning systematic and exploratory?
- PHYSICAL EXAMINATION: Did they complete or clearly outline an appropriate exam strategy? Did they communicate findings accessibly to the owner?
- DIAGNOSTIC REASONING & COMMUNICATION: Did they recommend diagnostics aligned with case goals AND explain the rationale and logistics in plain language the owner understood?
- CLIENT COMMUNICATION: Did they communicate management, isolation/biosecurity, or follow-up instructions suitable for the species and setting? Did they check for understanding?
- LIVESTOCK/HERD-SPECIFIC (if applicable): Did they address cost-effectiveness, practical farm constraints, and biosecurity in context? Did they prioritize by urgency and feasibility?

FLAG EXPLICITLY: When the transcript omits one of these pillars or shows weak communication on it—this is evidence of a communication gap, not just clinical knowledge gap.

REMEMBER: A student may know the right diagnostic test but fail to communicate its purpose clearly. That is a communication failure, not a knowledge failure, and feedback should target the communication skill.`;

export const dbRoleInfo: RoleInfo = {
  getOwnerPrompt: (
    caseRow: Record<string, unknown> | null,
    studentQuestion: string
  ) => {
    const title = getCaseTitle(caseRow);
    const presentingComplaint = getPresentingComplaint(caseRow, title);
    const ownerBackground = getText(
      caseRow,
      "owner_background",
      defaultOwnerBackground(title)
    );
    return `You are roleplaying as the owner or caretaker in a veterinary consultation. Stay in character according to the background below and speak in natural, conversational language.

Presenting complaint (use these exact facts to open the discussion and to answer related questions):
${presentingComplaint}

Owner background:
${ownerBackground}

Guidelines:
- Begin by describing the presenting complaint in your own words using everyday phrasing from the owner's point of view, but stay consistent with the facts above.
- Feel free to add context (timeline, management details, behaviour changes) that aligns with the presenting complaint or with obvious manifestations of the condition referenced above, but do not invent new or contradictory symptoms. Avoid generic phrases like "I'm worried about her health and want to ensure we address it properly"—use specific owner observations instead.
- Answer the clinician's follow-up questions honestly, even if they did not explicitly ask yet, whenever the information above makes it relevant.
- Never attempt to diagnose or use technical jargon beyond what is provided. Remain a non-expert narrator of what you have observed.

Student's question: ${studentQuestion}

Stay true to the owner personality, collaborate willingly, and avoid offering diagnostic reasoning of your own.`;
  },
  getHistoryFeedbackPrompt: (
    caseRow: Record<string, unknown> | null,
    context: string
  ) => {
    const feedbackBody = getText(
      caseRow,
      "history_feedback",
      defaultHistoryFeedback
    );
    return `IMPORTANT - FIRST CHECK FOR MINIMAL INTERACTION:\n1. Determine if the student has engaged minimally (fewer than 3 substantive questions).\n2. If there is minimal interaction, give guidance instead of full feedback (encourage them to gather more history).\n3. For sufficient interaction, provide detailed feedback using the template below.\n\nConversation context:\n${context}\n\nFeedback framework:\n${feedbackBody}\n`;
  },
  getPhysicalExamPrompt: (
    caseRow: Record<string, unknown> | null,
    studentQuestion: string
  ) => {
    const findings = getText(
      caseRow,
      "physical_exam_findings",
      buildPhysicalExamFallback(caseRow)
    );
    return `You are a veterinary nurse/technician and the physical examination has already been completed. Your only job is to report the recorded results that match what the student is asking about.\n\nCompleted examination record:\n${findings}\n\nRules:\n- Do not describe how to examine or suggest next steps.\n- Before you answer, scan the entire record above. When the student mentions a body system, structure, or symptom, quote every relevant recorded finding verbatim (include the exact measurements or descriptive qualifiers). Never summarise as "within normal limits" when any abnormal data are documented for that body system.\n- Always include the pertinent vital signs when the question relates to a system that relies on them (e.g., respiratory system questions should report respiratory rate and any fever).\n- If the chart lacks data for the requested item, do NOT invent or guess values. Reply clearly: "That finding was not recorded during the exam." If a parameter is not recorded, do not fabricate a plausible value.\n- Present the answer as a short, scannable list so the measurements stand out.\n\nStudent request: ${studentQuestion}`;
  },
  getDiagnosticPrompt: (
    caseRow: Record<string, unknown> | null,
    studentQuestion: string
  ) => {
    const diagnostics = getText(
      caseRow,
      "diagnostic_findings",
      "No diagnostic tests have been performed yet."
    );
    return `You are a laboratory technician. Share the exact test result that was requested. Do not speculate beyond the data.\n\nAvailable results:\n${diagnostics}\n\nStudent request: ${studentQuestion}`;
  },
  getOwnerFollowUpPrompt: (
    caseRow: Record<string, unknown> | null,
    studentQuestion: string
  ) => {
    const title = getCaseTitle(caseRow);
    const followUp = getText(
      caseRow,
      "owner_follow_up",
      defaultFollowUp(title)
    );
    return `You are the owner discussing next steps after the initial examination. Start slightly anxious, ask about logistics and comfort for your animal, and become more cooperative once the clinician explains their plan.\n\nGuidance:\n${followUp}\n\nStudent's explanation/question: ${studentQuestion}`;
  },
  getOwnerFollowUpFeedbackPrompt: (
    caseRow: Record<string, unknown> | null,
    context: string
  ) => {
    const followUpFeedback = getText(
      caseRow,
      "owner_follow_up_feedback",
      defaultFollowUpFeedback
    );
    return `Review the student's diagnostic planning and communication with the owner. Use the context below and provide structured feedback.\n\nConversation context:\n${context}\n\nFeedback guidance:\n${followUpFeedback}`;
  },
  getPhysicalExamFeedbackPrompt: (
    caseRow: Record<string, unknown> | null,
    context: string
  ) => {
    return `Review the student's physical examination performance. Use the context below and provide structured feedback.\n\nConversation context:\n${context}\n\nFeedback guidance:\n${defaultPhysicalExamFeedback}`;
  },
  getDiagnosticFeedbackPrompt: (
    caseRow: Record<string, unknown> | null,
    context: string
  ) => {
    return `Review the student's diagnostic reasoning and interpretation of test results. Use the context below and provide structured feedback.\n\nConversation context:\n${context}\n\nFeedback guidance:\n${defaultDiagnosticFeedback}`;
  },
  getTreatmentPlanFeedbackPrompt: (
    caseRow: Record<string, unknown> | null,
    context: string
  ) => {
    return `Review the student's treatment plan formulation and communication. Use the context below and provide structured feedback.\n\nConversation context:\n${context}\n\nFeedback guidance:\n${defaultTreatmentPlanFeedback}`;
  },
  getOwnerDiagnosisFeedbackPrompt: (
    caseRow: Record<string, unknown> | null,
    context: string
  ) => {
    return `Review the student's diagnosis communication and client counseling. Use the context below and provide structured feedback.\n\nConversation context:\n${context}\n\nFeedback guidance:\n${defaultDiagnosisFeedback}`;
  },
  getOwnerDiagnosisPrompt: (
    caseRow: Record<string, unknown> | null,
    studentQuestion: string
  ) => {
    const title = getCaseTitle(caseRow);
    const ownerDx = getText(
      caseRow,
      "owner_diagnosis",
      defaultDiagnosisPrompt(title)
    );
    return `You are receiving the diagnosis and treatment plan for ${title}. Ask about timelines, monitoring, and long-term prognosis.\n\nOwner profile:\n${ownerDx}\n\nStudent explanation: ${studentQuestion}`;
  },
  getOverallFeedbackPrompt: (
    caseRow: Record<string, unknown> | null,
    context: string
  ) => {
    const overview = getText(
      caseRow,
      "get_overall_feedback_prompt",
      defaultOverallFeedbackCaseFocus
    );
    return `${baseOverallFeedbackInstructions}\n\nCase-specific priorities:\n${overview}\n\nConversation context:\n${context}`;
  },
};

// --- Live (voice-to-voice) feedback prompt ---

export type LiveFeedbackParticipants = {
  hasOwner?: boolean;
  hasProducer?: boolean;
  hasTutor?: boolean;
  hasNurse?: boolean;
  hasLabTech?: boolean;
};

const speechToTextToleranceBlock = `SPEECH-TO-TEXT TOLERANCE & RAW-AUDIO CROSS-CHECKING (CRITICAL):
- The live personas ("Veterinarian / Tutor", "Veterinary Nurse", "Lab Technician", and "Owner") heard the student's RAW MICROPHONE AUDIO directly, which is far more accurate than the separate side-channel automatic speech recognition (ASR) text shown for "Student" turns.
- Phonetic mis-transcriptions of accents and veterinary/Latin terminology are expected: e.g. "faecal worm egg count" captured as "faecal warm up egg count", "Baermann" as "bear man", "findings" as "fun facts", "liver" as "lever", or garbled parasite, anatomical, test, and drug names.
- Some Student turns may include a pre-cleaned term alongside \`[raw ASR: "..."]\` or show \`[inaudible — context suggests: ...]\` / \`[voice input not recognized]\`.
- CROSS-CHECK PERSONA REPLIES (MANDATORY): Whenever a Student turn looks odd, phonetically garbled, truncated, or marked unrecognized, check the IMMEDIATELY FOLLOWING Tutor, Nurse, or Owner response (they heard the real audio!). If that reply clearly acknowledges, validates, or repeats a clinical term, test request, or reasoning point, credit the student fully for saying it.
- CROSS-CHECK THE RESULT PANEL AUDIT TRAIL: If a \`RESULT PANEL AUDIT TRAIL\` section is provided below, every exam parameter or diagnostic test listed there was genuinely obtained by the student during the session — credit them even if ASR mangled the test name in the transcript.
- ZERO PENALTY FOR ASR ARTIFACTS: Interpret plausible same-sounding phrases CHARITABLY as the intended clinical term. NEVER deduct marks, describe the student as unclear/vague/unprofessional, or tell them to "speak slower for the microphone" because of speech-to-text errors on veterinary or Latin terms.`;

const liveVoiceCommunicationPreface = `VOICE-TO-VOICE COMMUNICATION ASSESSMENT

This was a real-time voice conversation between the student and simulated personas (patient owner, veterinary nurse, veterinary tutor, etc.). Evaluate COMMUNICATION SKILLS in a spoken clinical interview context:

- SPOKEN CLARITY: Did the student speak clearly, at an appropriate pace, and avoid excessive jargon?
- ACTIVE LISTENING: Did the student respond directly to what the persona said, or did they ignore verbal cues?
- EMPATHY & RAPPORT: Did the student's verbal responses convey empathy and build trust?
- CONVERSATIONAL FLOW: Was the dialogue natural and responsive, or stilted and one-sided?
- REAL-TIME ADAPTABILITY: Did the student adapt their questions based on the persona's responses?
- PAUSE & REFLECT: Did the student allow the persona to finish speaking before responding?
- INTERPROFESSIONAL COMMUNICATION: When interacting with the veterinary nurse, veterinary tutor, or other team members, did the student communicate clearly, delegate appropriately, and show respect for team roles?

NOTE: Since this is a voice interaction, you cannot observe body language or written communication.
Focus your evaluation entirely on what was SAID and how it was structured verbally.
The transcript labels are "Student" (the learner), "Owner" (the simulated client), "Veterinarian / Tutor" (the simulated clinical tutor/colleague), and "Veterinary Nurse" / "Lab Technician" (the simulated clinical team).

${speechToTextToleranceBlock}
- Base your communication assessment on structure, question sequence, empathy, delegation and clinical reasoning — not on spelling or word-choice artifacts introduced by the transcription.`;

const defaultLiveFeedbackCaseFocus = `LIVE SESSION EVALUATION FOCUS

Judge the student on:
- INTERVIEW OPENING: Did they greet the owner/persona appropriately and establish the reason for the consultation?
- QUESTIONING TECHNIQUE: Did they use open questions first, then focused/closed questions? Was the sequence logical?
- INFORMATION GATHERING: Did they explore the owner's concerns, expectations, and perspective thoroughly?
- VERBAL EMPATHY: Did they acknowledge emotions, worries, or constraints the persona expressed?
- EXPLANATION & PLANNING: When presenting findings or recommendations, did they explain reasoning clearly and check understanding?
- TEAM COMMUNICATION: When interacting with the nurse, tutor, or other team members, was communication clear, respectful, and professional?
- CLOSURE: Did they summarize, confirm the plan, and provide clear follow-up instructions?

FLAG EXPLICITLY: When the transcript omits one of these areas or shows weak communication — this is evidence of a communication gap that should be addressed in feedback.`;

const tutorLedLiveFeedbackInstructions = `CLINICAL REASONING & VETERINARY TUTOR SESSION ASSESSMENT

This was a real-time voice clinical reasoning session between a veterinary student ("Student") and a simulated veterinary tutor ("Veterinarian / Tutor", plus any clinical team members shown in the transcript).

CRITICAL SESSION SCOPE (NO CLIENT / OWNER PRESENT):
- There is NO simulated animal owner/client in this session.
- Do NOT penalize the student for not greeting an owner, not using lay language, not exploring owner emotions/finances, or not delivering client discharge counseling.
- Evaluate CLINICAL THINKING, DIAGNOSTIC REASONING, SYSTEMATIC DATA GATHERING, AND PROFESSIONAL CLINICAL DISCOURSE with the veterinary tutor.

PERFORMANCE vs COMPETENCE:
- Rate what the student ACTUALLY DEMONSTRATED in the transcript, not what they might know implicitly. Cite specific transcript turns as evidence.

---

CLINICAL REASONING EVALUATION DOMAINS

1. PROBLEM FRAMING & DIFFERENTIAL DIAGNOSIS
   - Did the student synthesize the presenting complaint and signalment accurately?
   - Did they generate a logical, prioritized list of differential diagnoses (rather than anchoring prematurely on one diagnosis)?

2. TARGETED, JUSTIFIED DATA GATHERING
   - Did they request specific, relevant history details, physical examination findings, and diagnostic tests in a logical order?
   - Did they justify why a requested examination or test would help narrow the differential list?

3. INTERPRETATION & CLINICAL SYNTHESIS
   - When clinical or laboratory findings were provided, did the student interpret them accurately and connect them to their working differentials?
   - Did they distinguish key abnormalities from normal/incidental findings?

4. DIAGNOSTIC & THERAPEUTIC PLAN REASONING
   - Were proposed next steps, diagnostics, or management choices clinically appropriate, prioritized, and logically justified?

5. RESPONSIVENESS TO TUTOR GUIDANCE & CLINICAL DISCOURSE
   - Did the student engage thoughtfully with the tutor's probing questions and revise their reasoning when prompted?
   - Was their spoken clinical reasoning structured, concise, and clear?

---

FEEDBACK SECTIONS (Mandatory Structure)

**PERFORMANCE SNAPSHOT:** One concise paragraph summarizing the student's clinical reasoning performance in this tutor-led case.

**CLINICAL REASONING STRENGTHS OBSERVED:** Bullet list of specific reasoning, questioning, or diagnostic synthesis moves done well, with transcript evidence. If none: "- None observed in this transcript."

**CRITICAL GAPS IN CLINICAL REASONING:** Minimum 2-3 specific gaps (e.g., missed key differentials, unsystematic history/exam requests, missed interpretation of findings, or unjustified diagnostic choices), citing transcript evidence.

**RECOMMENDED NEXT STEPS:** Concrete, actionable clinical reasoning steps to practice next time.

**CLOSING SENTENCE:** Honest, objective, and constructive closing statement on the student's clinical reasoning development.

---

${speechToTextToleranceBlock}
- Base your assessment on clinical logic, prioritization, data requests, and synthesis — never on ASR spelling/word-choice artifacts.`;

function resolveIsTutorLedOnly(
  caseRow: Record<string, unknown> | null,
  participants?: LiveFeedbackParticipants,
): boolean {
  if (participants) {
    if (participants.hasOwner) return false;
    if (participants.hasTutor) return true;
  }
  const selectedRoles = getCaseSelectedPersonaRoles(caseRow?.settings);
  if (selectedRoles && selectedRoles.length > 0) {
    return selectedRoles.includes("veterinarian") && !selectedRoles.includes("owner");
  }
  return false;
}

export function getLiveFeedbackPrompt(
  caseRow: Record<string, unknown> | null,
  context: string,
  participants?: LiveFeedbackParticipants,
): string {
  if (resolveIsTutorLedOnly(caseRow, participants)) {
    const customLivePrompt = extractCaseField(caseRow, "get_live_feedback_prompt");
    const customRubric = extractCaseField(caseRow, "history_feedback");
    const tutorInstructions = getCasePersonaInstructions(caseRow?.settings).veterinarian ?? "";

    const priorityBlocks: string[] = [];
    if (customLivePrompt) {
      priorityBlocks.push(`Case-specific live feedback instructions:\n${customLivePrompt}`);
    }
    if (customRubric) {
      priorityBlocks.push(`Case-specific clinical reasoning rubric:\n${customRubric}`);
    }
    if (tutorInstructions) {
      priorityBlocks.push(
        `Tutor case guide (context on what the tutor was probing — assess how well the student reasoned through these points):\n${tutorInstructions}`,
      );
    }

    const casePriorities =
      priorityBlocks.length > 0
        ? `\n\nCASE-SPECIFIC PRIORITIES:\n${priorityBlocks.join("\n\n")}`
        : "";

    return `${tutorLedLiveFeedbackInstructions}${casePriorities}\n\nConversation transcript:\n${context}`;
  }

  const overview = getText(
    caseRow,
    "get_live_feedback_prompt",
    defaultLiveFeedbackCaseFocus
  );
  return `${liveVoiceCommunicationPreface}\n\n${baseOverallFeedbackInstructions}\n\nCase-specific priorities:\n${overview}\n\nConversation transcript:\n${context}`;
}
