import { buildAuthHeaders, getAccessToken } from "@/lib/auth-headers";
import type {
  AttemptCollaborationPreview,
  AttemptCollaborator,
} from "../models/attempt";

async function authHeaders(): Promise<HeadersInit> {
  const token = await getAccessToken();
  return buildAuthHeaders({ Accept: "application/json", "Content-Type": "application/json" }, token);
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error || res.statusText || "Request failed";
}

export async function openAttemptCollaboration(
  attemptId: string,
): Promise<{ collaborationOpen: boolean; collaborationCode: string }> {
  const res = await fetch(`/api/attempts/${encodeURIComponent(attemptId)}/collaboration/open`, {
    method: "POST",
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function closeAttemptCollaboration(
  attemptId: string,
): Promise<{ collaborationOpen: boolean; collaboratorCount: number }> {
  const res = await fetch(`/api/attempts/${encodeURIComponent(attemptId)}/collaboration/close`, {
    method: "POST",
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function regenerateAttemptCollaborationCode(
  attemptId: string,
): Promise<{ collaborationOpen: boolean; collaborationCode: string }> {
  const res = await fetch(`/api/attempts/${encodeURIComponent(attemptId)}/collaboration/regenerate`, {
    method: "POST",
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function listAttemptCollaborators(attemptId: string): Promise<AttemptCollaborator[]> {
  const res = await fetch(
    `/api/attempts/${encodeURIComponent(attemptId)}/collaboration/collaborators`,
    { headers: await authHeaders() },
  );
  if (!res.ok) throw new Error(await readError(res));
  const body = (await res.json()) as { collaborators?: AttemptCollaborator[] };
  return Array.isArray(body.collaborators) ? body.collaborators : [];
}

export async function removeAttemptCollaborator(attemptId: string, userId: string): Promise<void> {
  const res = await fetch(
    `/api/attempts/${encodeURIComponent(attemptId)}/collaboration/collaborators/${encodeURIComponent(userId)}`,
    { method: "DELETE", headers: await authHeaders() },
  );
  if (!res.ok) throw new Error(await readError(res));
}

export async function removeAllAttemptCollaborators(
  attemptId: string,
): Promise<{ removed: number }> {
  const res = await fetch(
    `/api/attempts/${encodeURIComponent(attemptId)}/collaboration/collaborators`,
    { method: "DELETE", headers: await authHeaders() },
  );
  if (!res.ok) throw new Error(await readError(res));
  const body = (await res.json()) as { removed?: number };
  return { removed: body.removed ?? 0 };
}

/** Collaborator leaves the shared attempt (removes their own membership). */
export async function leaveAttemptCollaboration(attemptId: string): Promise<void> {
  const res = await fetch(`/api/attempts/${encodeURIComponent(attemptId)}/collaboration/leave`, {
    method: "POST",
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(await readError(res));
}

export async function lookupCollaborationCode(
  code: string,
): Promise<AttemptCollaborationPreview> {
  const res = await fetch(
    `/api/attempts/collaboration/lookup?code=${encodeURIComponent(code)}`,
    { headers: await authHeaders() },
  );
  if (!res.ok) throw new Error(await readError(res));
  const body = (await res.json()) as { preview?: AttemptCollaborationPreview };
  if (!body.preview) throw new Error("Invalid response");
  return body.preview;
}

export async function joinAttemptCollaboration(code: string): Promise<{ attemptId: string }> {
  const res = await fetch("/api/attempts/collaboration/join", {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ code }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}
