import type { SupabaseClient } from "@supabase/supabase-js";
import type { AttemptViewerRole } from "@/features/attempts/models/attempt";

type AttemptOwnerRow = {
  id: string;
  user_id: string;
  case_id?: string;
};

type AccessResult = {
  allowed: boolean;
  notFound?: boolean;
  error?: string;
  attempt?: AttemptOwnerRow;
  accessRole?: AttemptViewerRole;
};

/**
 * Check access using the service-role client before a route performs a
 * privileged read or write. Database policies remain important, but route
 * handlers must not rely on permissive/legacy policies for object ownership.
 */
export async function authorizeAttemptAccess(
  supabase: SupabaseClient,
  attemptId: string,
  userId: string,
  role: string | null,
  options: { allowProfessorRead?: boolean; allowCollaboratorRead?: boolean } = {},
): Promise<AccessResult> {
  const allowCollaboratorRead = options.allowCollaboratorRead !== false;

  const { data: attempt, error: attemptError } = await supabase
    .from("attempts")
    .select("id, user_id, case_id")
    .eq("id", attemptId)
    .maybeSingle();

  if (attemptError) return { allowed: false, error: attemptError.message };
  if (!attempt) return { allowed: false, notFound: true };

  const owner = attempt as AttemptOwnerRow;
  if (role === "admin") {
    return { allowed: true, attempt: owner, accessRole: "admin" };
  }
  if (owner.user_id === userId) {
    return { allowed: true, attempt: owner, accessRole: "owner" };
  }

  // Professors can review any student's attempt from case/session dashboards.
  if (role === "professor" && options.allowProfessorRead) {
    return { allowed: true, attempt: owner, accessRole: "professor" };
  }

  if (allowCollaboratorRead) {
    const { data: collab, error: collabError } = await supabase
      .from("attempt_collaborators")
      .select("user_id")
      .eq("attempt_id", attemptId)
      .eq("user_id", userId)
      .maybeSingle();

    if (collabError) return { allowed: false, error: collabError.message };
    if (collab) {
      return { allowed: true, attempt: owner, accessRole: "collaborator" };
    }
  }

  return { allowed: false };
}

/** Owner or admin may mutate attempt rows / collaboration state. */
export function canMutateAttempt(access: AccessResult): boolean {
  return Boolean(
    access.allowed && (access.accessRole === "owner" || access.accessRole === "admin"),
  );
}

export async function authorizeProfessorStudent(
  supabase: SupabaseClient,
  professorId: string,
  studentId: string,
): Promise<{ allowed: boolean; error?: string }> {
  const { data, error } = await supabase
    .from("professor_students")
    .select("student_id")
    .eq("professor_id", professorId)
    .eq("student_id", studentId)
    .maybeSingle();

  if (error) return { allowed: false, error: error.message };
  return { allowed: Boolean(data) };
}
