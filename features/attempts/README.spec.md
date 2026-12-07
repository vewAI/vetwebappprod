# Attempts Feature Spec

## User Story

As a student or professor, I complete (or view) a case attempt and can open it for classroom collaboration. Classmates scan a QR code or enter a short share code, confirm the attempt preview, and become read-only collaborators who can review the attempt in their history. The host can list collaborators and remove them individually or all at once.

## Data Model

```ts
export type AttemptViewerRole = "owner" | "collaborator" | "professor" | "admin";

export interface Attempt {
  id: string;
  userId: string;
  caseId: string;
  sessionId?: string | null;
  title: string;
  createdAt: string;
  completedAt?: string;
  completionStatus: "in_progress" | "completed" | "abandoned";
  overallFeedback?: string;
  professorFeedback?: string;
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
  caseTitle: string;
  caseCategory: string;
  caseDifficulty: string;
  caseImageUrl: string | null;
  /** `owner` for attempts the user created; `collaborator` for shared joins. */
  viewerRole?: "owner" | "collaborator";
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
```

## API Contract

### GET /api/attempts/mine

- **Auth**: authenticated.
- **Response**: `{ attempts: AttemptSummary[] }` — owned attempts (`viewerRole: "owner"`) plus collaborated attempts (`viewerRole: "collaborator"`), newest first.

### GET /api/attempts/[attemptId]/view

- **Auth**: owner, admin, professor (read), or collaborator (read).
- **Response**: existing payload plus `viewerRole`. When `viewerRole === "owner"`, also `collaborationOpen` and `collaborationCode` on the attempt.

### POST /api/attempts/[attemptId]/collaboration/open

- **Auth**: attempt owner (or admin).
- **Effect**: `collaboration_open = true`; generate unique 6-char code if missing.
- **Response**: `{ collaborationOpen: true, collaborationCode: string }`

### POST /api/attempts/[attemptId]/collaboration/close

- **Auth**: owner/admin.
- **Effect**: `collaboration_open = false` (code no longer accepts new joins).
- **Response**: `{ collaborationOpen: false, collaboratorCount: number }`

### POST /api/attempts/[attemptId]/collaboration/regenerate

- **Auth**: owner/admin; collaboration must be open.
- **Effect**: new unique code; existing collaborators unchanged.
- **Response**: `{ collaborationOpen: true, collaborationCode: string }`

### GET /api/attempts/[attemptId]/collaboration/collaborators

- **Auth**: owner/admin.
- **Response**: `{ collaborators: AttemptCollaborator[] }`

### DELETE /api/attempts/[attemptId]/collaboration/collaborators/[userId]

- **Auth**: owner/admin.
- **Response**: `{ success: true }`

### DELETE /api/attempts/[attemptId]/collaboration/collaborators

- **Auth**: owner/admin.
- **Effect**: remove all collaborators for the attempt.
- **Response**: `{ success: true, removed: number }`

### POST /api/attempts/[attemptId]/collaboration/leave

- **Auth**: authenticated collaborator (self only).
- **Effect**: delete the caller's `attempt_collaborators` row for this attempt.
- **Response**: `{ success: true }` — 404 if the caller is not a collaborator.

### GET /api/attempts/collaboration/lookup?code=

- **Auth**: authenticated.
- **Rules**: code must match an attempt with `collaboration_open = true`. Reject own attempt. Preview only — no membership created; no messages/feedback.
- **Response**: `{ preview: AttemptCollaborationPreview }`

### POST /api/attempts/collaboration/join

- **Auth**: authenticated.
- **Body**: `{ code: string }`
- **Rules**: open code required; cannot join own attempt; idempotent if already a collaborator.
- **Response**: `{ attemptId: string }`

## Component Tree

- `AttemptCollaborationPanel` — owner-only on `/attempts/[id]`; open/close, code + QR + copy, regenerate, collaborator list, remove one / remove all; after close prompts “Remove all collaborators?”
- `JoinSharedAttemptPage` (`/attempts/join`) — step 1 enter/lookup code (`?code=` prefills); step 2 confirm preview; step 3 join + redirect.
- History (`/attempts`) — “Join shared attempt” CTA; **Collaborator** badge on shared rows.

## Critical Rules

- Collaboration may be opened on any attempt the owner can view on `/attempts/[id]`, including in-progress.
- Closing sharing only stops new joins; removing collaborators is a separate (prompted) action.
- Collaborators are read-only: no continue, delete, progress writes, mark-read, or collaboration manage. They may **leave** (remove themselves) via `POST .../collaboration/leave`.
- Share codes are 6-character Crockford-style uppercase; matching is case-insensitive.
- App routes authorize via service-role + `authorizeAttemptAccess`; RLS is defensive only.
