# Attempts Feature Spec — Group Attempt Sharing

## User Story

In group activities (PBL/TBL), one student (the host) runs the Live simulation. Teammates join the same attempt with a short code or QR and keep read access, in their own accounts, to the attempt, transcript and feedback, during the session and afterwards. Sharing is formative: no fixed groups and no year-group or session locks.

## Data Model

Migration: `db/add_group_attempt_sharing.sql` (idempotent; the app degrades to "no group features" until it is applied).

- `attempts.join_code text UNIQUE`: 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no `0/O/1/I/L`), enforced by a CHECK constraint. A `BEFORE INSERT` trigger assigns one to every new attempt; older attempts get one lazily from `GET /api/attempts/[attemptId]/group`.
- `attempt_collaborators (attempt_id → attempts ON DELETE CASCADE, user_id → auth.users ON DELETE CASCADE, joined_at, PK (attempt_id, user_id))`.
- RLS: additive SELECT policies let owners and collaborators read `attempts`, `attempt_messages`, `attempt_feedback` and `followups`. `attempt_collaborators` has no INSERT policy: only the server (service role) adds members after checking the code.
- Clinical Notes in Live are browser-local (`localStorage`); each teammate keeps their own.

```ts
// Attempt / AttemptSummary gain optional flags set by the API routes
isGroupAttempt?: boolean;   // owned attempt with teammates, or one the user joined
isCollaborator?: boolean;   // the viewer joined it rather than owning it
collaboratorCount?: number;
joinCode?: string | null;   // Attempt only (view route)
```

Code helpers live in `features/attempts/utils/joinCode.ts` and must stay in sync with the migration (a test checks this).

## API

| Route | Behaviour |
| --- | --- |
| `POST /api/attempts/join` | Body `{ code }`, normalised (trim, uppercase, spaces/dashes removed). 400 malformed, 404 unknown code, 429 after 20 tries per 10 minutes. Owner or existing member → `alreadyJoined: true`; otherwise inserts the member. Returns `{ attemptId, caseId, status, alreadyJoined, isOwner }`. |
| `GET /api/attempts` | Own attempts plus joined ones (max 200, newest first) with group flags. |
| `GET /api/attempts/[attemptId]/view` | Also allowed for collaborators (read-only). Collaborators get the host's name but not their email. |
| `GET /api/attempts/[attemptId]/group` | `AttemptGroupInfo`: join code (assigned lazily), host name, teammates (display name, never email). Owner, collaborators, professors and admins. |
| `POST /api/live/session` with `attemptId` | For a collaborator on that case returns `{ follow: true, ... }` instead of 404; never creates or claims an attempt. |

Write routes (`DELETE /api/attempts`, `PATCH /api/live/session`, feedback, progress) keep owner/admin-only access: `authorizeAttemptAccess` grants collaborators read access only when a route passes `allowCollaboratorRead`.

## UI

- `/live/[id]`: compact **Group** button (popover: code + Copy, QR of `<origin>/join-attempt?code=CODE`, live teammate count/list, refreshed every 8 s while open and 30 s while closed).
- `/live/[id]?attempt=ID` opened by a teammate: read-only follow view (`LiveFollowView`) polling the transcript every 4 s, with Notes and a link to the review; it stops polling when the attempt ends.
- `/attempts/[id]`: Group Attempt badge, **Share code & QR** for the owner and joined teammates, **Follow live session** for teammates while in progress.
- Attempt review shows **Transcript** only after recorded dialogue. Stage filters cover only stages with dialogue. Students see their current stage number and only completed stage names, including when an attempt ends early. Feedback remains available independently.
- `/join-attempt`: protected; a signed-out visitor is sent to login and returned with `?code=` preserved (`features/auth/utils/pendingRedirect.ts`, 30-minute window). Joining redirects to `/live/[caseId]?attempt=ID` when in progress, otherwise `/attempts/ID`.
- `/attempts` and the student dashboard: **Join Group Attempt** button and a subtle **Group Attempt** badge.

## Tests

`features/attempts/__tests__/` (`joinCode`, `joinAttemptRoute`, `groupAttemptAccess`, `groupAttemptPanel`), `features/live/__tests__/liveFollowSession.test.ts`, `features/auth/utils/__tests__/pendingRedirect.test.ts`.
