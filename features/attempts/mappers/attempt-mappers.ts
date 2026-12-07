import {
  Attempt,
  AttemptFeedback,
  AttemptMessage,
  AttemptSummary,
} from "../models/attempt";

type DbAttempt = {
  id?: string;
  user_id?: string;
  case_id?: string;
  session_id?: string | null;
  title?: string;
  created_at?: string;
  completed_at?: string | null;
  completion_status?: string;
  overall_feedback?: string | null;
  professor_feedback?: string | null;
  last_stage_index?: number;
  time_spent_seconds?: number;
  collaboration_open?: boolean | null;
  collaboration_code?: string | null;
};

type DbMessage = {
  id?: string;
  attempt_id?: string;
  role?: string;
  content?: string;
  timestamp?: string;
  stage_index?: number;
  display_role?: string | null;
};

type DbFeedback = {
  id?: string;
  attempt_id?: string;
  stage_index?: number;
  feedback_content?: string;
  created_at?: string;
};

// Helper functions to transform database objects to our interfaces
export function transformAttempt(
  data: DbAttempt,
  options: { includeCollaboration?: boolean } = {},
): Attempt {
  const base: Attempt = {
    id: data.id ?? "",
    userId: data.user_id ?? "",
    caseId: data.case_id ?? "",
    sessionId: data.session_id ?? undefined,
    title: data.title ?? "",
    createdAt: data.created_at ?? "",
    completedAt: data.completed_at ?? undefined,
    completionStatus: (() => {
      const cs = String(data.completion_status ?? "in_progress");
      if (cs === "completed") return "completed" as const;
      if (cs === "abandoned") return "abandoned" as const;
      return "in_progress" as const;
    })(),
    overallFeedback: data.overall_feedback ?? undefined,
    professorFeedback: data.professor_feedback ?? undefined,
    feedbackReadAt: (data as any).feedback_read_at ?? undefined,
    lastStageIndex: Number(data.last_stage_index ?? 0),
    timeSpentSeconds: Number(data.time_spent_seconds ?? 0),
  };
  if (options.includeCollaboration) {
    base.collaborationOpen = Boolean(data.collaboration_open);
    base.collaborationCode = data.collaboration_code ?? null;
  }
  return base;
}

function firstJoin<T>(value: T | T[] | null | undefined): T | null {
  if (value == null) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function transformAttemptSummary(
  data: any,
  options: { viewerRole?: "owner" | "collaborator" } = {},
): AttemptSummary {
  const session = firstJoin(data.case_sessions);
  const yearGroup = firstJoin(session?.year_groups);
  const profile = firstJoin(data.profiles);
  const cases = firstJoin(data.cases) ?? data.cases;
  const studentName =
    (typeof profile?.full_name === "string" && profile.full_name.trim()) || null;
  const studentEmail = (typeof profile?.email === "string" && profile.email.trim()) || null;
  return {
    id: data.id ?? "",
    userId: data.user_id ?? "",
    caseId: data.case_id ?? "",
    sessionId: data.session_id ?? null,
    sessionName: typeof session?.friendly_name === "string" ? session.friendly_name : null,
    sessionYearGroupId: typeof session?.year_group_id === "string" ? session.year_group_id : null,
    sessionYearGroupName: typeof yearGroup?.name === "string" ? yearGroup.name : null,
    studentName,
    studentEmail,
    title: data.title ?? "",
    createdAt: data.created_at ?? "",
    completedAt: data.completed_at ?? undefined,
    completionStatus: (() => {
      const cs = String(data.completion_status ?? "in_progress");
      if (cs === "completed") return "completed" as const;
      if (cs === "abandoned") return "abandoned" as const;
      return "in_progress" as const;
    })(),
    feedbackReadAt: (data as any).feedback_read_at ?? undefined,
    lastStageIndex: Number(data.last_stage_index ?? 0),
    timeSpentSeconds: Number(data.time_spent_seconds ?? 0),
    caseTitle: cases?.title ?? "",
    caseCategory: cases?.category ?? "",
    caseDifficulty: cases?.difficulty ?? "",
    caseImageUrl: cases?.image_url ?? null,
    viewerRole: options.viewerRole,
    collaborationOpen: Boolean(data.collaboration_open),
  };
}

export function transformMessage(data: DbMessage): AttemptMessage {
  return {
    id: data.id ?? "",
    attemptId: data.attempt_id ?? "",
    role: (data.role as "user" | "assistant" | "system") ?? "system",
    content: data.content ?? "",
    timestamp: data.timestamp ?? new Date().toISOString(),
    stageIndex: Number(data.stage_index ?? 0),
    displayRole: data.display_role ?? undefined,
  };
}

export function transformFeedback(data: DbFeedback): AttemptFeedback {
  return {
    id: data.id ?? "",
    attemptId: data.attempt_id ?? "",
    stageIndex: Number(data.stage_index ?? 0),
    feedbackContent: data.feedback_content ?? "",
    createdAt: data.created_at ?? "",
  };
}
