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
  /** Group attempts: set by API routes, absent before the sharing migration. */
  joinCode?: string | null;
  isGroupAttempt?: boolean;
  /** The viewer joined this attempt with its code rather than owning it. */
  isCollaborator?: boolean;
  collaboratorCount?: number;
}

/** Group membership details returned by GET /api/attempts/[attemptId]/group. */
export interface AttemptGroupInfo {
  attemptId: string;
  caseId: string;
  status: Attempt["completionStatus"];
  joinCode: string | null;
  isOwner: boolean;
  isCollaborator: boolean;
  isGroupAttempt: boolean;
  hostName: string | null;
  collaboratorCount: number;
  collaborators: { userId: string; name: string; joinedAt: string }[];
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
  /** Group attempts: owned attempts with teammates, or attempts the user joined. */
  isGroupAttempt?: boolean;
  isCollaborator?: boolean;
  collaboratorCount?: number;
  caseImageUrl: string | null;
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
