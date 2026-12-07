export type AttemptViewerRole = "owner" | "collaborator" | "professor" | "admin";

export interface Attempt {
  id: string;
  userId: string;
  caseId: string;
  /** Set when attempt was created inside a case session */
  sessionId?: string | null;
  title: string;
  createdAt: string;
  completedAt?: string;
  completionStatus: "in_progress" | "completed" | "abandoned";
  overallFeedback?: string;
  professorFeedback?: string;
  // Timestamp when the student last read professor feedback (nullable)
  feedbackReadAt?: string;
  lastStageIndex: number;
  timeSpentSeconds: number;
  /** Present for owner on view/manage responses when collaboration is configured. */
  collaborationOpen?: boolean;
  /** Share code — only returned to the attempt owner. */
  collaborationCode?: string | null;
}

export interface AttemptSummary {
  id: string;
  userId: string;
  caseId: string;
  sessionId?: string | null;
  sessionName?: string | null;
  /** Year group of the session the attempt was taken in, not the student's current year. */
  sessionYearGroupId?: string | null;
  sessionYearGroupName?: string | null;
  studentName?: string | null;
  studentEmail?: string | null;
  title: string;
  createdAt: string;
  completedAt?: string;
  completionStatus: "in_progress" | "completed" | "abandoned";
  feedbackReadAt?: string;
  lastStageIndex: number;
  timeSpentSeconds: number;
  // NEW: Case details (joined from cases table)
  caseTitle: string;
  caseCategory: string;
  caseDifficulty: string;
  caseImageUrl: string | null;
  /** `owner` for attempts the user created; `collaborator` for shared joins. */
  viewerRole?: "owner" | "collaborator";
  /** True when the host has opened this attempt for collaboration. */
  collaborationOpen?: boolean;
}

export interface AttemptMessage {
  id: string;
  attemptId: string;
  role: string;
  content: string;
  timestamp: string;
  stageIndex: number;
  displayRole?: string;
}

export interface AttemptFeedback {
  id: string;
  attemptId: string;
  stageIndex: number;
  feedbackContent: string;
  createdAt: string;
}

export interface AttemptCollaborator {
  userId: string;
  email?: string | null;
  fullName?: string | null;
  joinedAt: string;
}

export interface AttemptCollaborationPreview {
  attemptId: string;
  title: string;
  completionStatus: "in_progress" | "completed" | "abandoned";
  createdAt: string;
  caseTitle: string;
  caseImageUrl: string | null;
  hostDisplayName: string;
  alreadyCollaborator: boolean;
}
