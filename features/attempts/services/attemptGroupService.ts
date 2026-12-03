import { buildAuthHeaders, getAccessToken } from "@/lib/auth-headers";
import type { AttemptGroupInfo } from "../models/attempt";
import { normalizeJoinCode } from "../utils/joinCode";

export type JoinAttemptResult = {
  attemptId: string;
  caseId: string;
  status: string;
  alreadyJoined: boolean;
  isOwner?: boolean;
};

async function authHeaders(extra: Record<string, string> = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error("Your session expired. Please sign in again.");
  return buildAuthHeaders({ Accept: "application/json", ...extra }, token);
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === "string" && body.error ? body.error : `Request failed (${res.status})`;
}

export async function getAttemptGroup(attemptId: string): Promise<AttemptGroupInfo> {
  const res = await fetch(`/api/attempts/${encodeURIComponent(attemptId)}/group`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as AttemptGroupInfo;
}

export async function joinAttemptByCode(code: string): Promise<JoinAttemptResult> {
  const res = await fetch("/api/attempts/join", {
    method: "POST",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ code: normalizeJoinCode(code) }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as JoinAttemptResult;
}

/** Where a teammate lands after joining: the live session while it runs, otherwise the review. */
export function joinedAttemptHref(result: Pick<JoinAttemptResult, "attemptId" | "caseId" | "status">): string {
  if (result.status === "in_progress") {
    return `/live/${encodeURIComponent(result.caseId)}?attempt=${encodeURIComponent(result.attemptId)}`;
  }
  return `/attempts/${encodeURIComponent(result.attemptId)}`;
}
