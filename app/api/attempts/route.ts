import { NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { authorizeAttemptAccess } from "@/app/api/_lib/authorization";
import { countCollaboratorsByAttempt, listCollaboratedAttemptIds } from "@/app/api/_lib/attemptGroup";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { selectAttemptSummaryRows } from "@/features/attempts/services/attemptSummarySelect";
import { transformAttemptSummary } from "@/features/attempts/mappers/attempt-mappers";
import type { AttemptSummary } from "@/features/attempts/models/attempt";

const MAX_ATTEMPTS = 200;

// List the user's attempts: their own plus group attempts they joined.
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  const admin = auth.adminSupabase ?? getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }
  const userId = auth.user.id;

  try {
    const url = new URL(req.url);
    const caseIdParam = url.searchParams.get("caseId")?.trim() || undefined;

    const sharedIds = await listCollaboratedAttemptIds(admin, userId);
    const [owned, shared] = await Promise.all([
      selectAttemptSummaryRows(admin, { userId, ...(caseIdParam ? { caseId: caseIdParam } : {}) }, MAX_ATTEMPTS),
      sharedIds.length > 0
        ? selectAttemptSummaryRows(
            admin,
            { attemptIds: sharedIds, ...(caseIdParam ? { caseId: caseIdParam } : {}) },
            MAX_ATTEMPTS,
          )
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (owned.error) {
      return NextResponse.json({ error: owned.error.message }, { status: 500 });
    }

    const ownedIds = owned.data.map((row) => String(row.id ?? ""));
    const counts = await countCollaboratorsByAttempt(admin, ownedIds);

    const byId = new Map<string, AttemptSummary>();
    for (const row of owned.data) {
      const summary = transformAttemptSummary(row);
      const collaboratorCount = counts.get(summary.id) ?? 0;
      byId.set(summary.id, {
        ...summary,
        isGroupAttempt: collaboratorCount > 0,
        isCollaborator: false,
        collaboratorCount,
      });
    }
    for (const row of shared.error ? [] : shared.data) {
      const summary = transformAttemptSummary(row);
      if (byId.has(summary.id) || summary.userId === userId) continue;
      byId.set(summary.id, { ...summary, isGroupAttempt: true, isCollaborator: true });
    }

    const attempts = [...byId.values()]
      .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
      .slice(0, MAX_ATTEMPTS);
    return NextResponse.json({ attempts });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg || "Unknown error" }, { status: 500 });
  }
}

// Delete an attempt by id (query param ?id=...)
export async function DELETE(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase } = auth;
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json(
        { error: "id query param is required" },
        { status: 400 }
      );
    }

    const adminClient = auth.adminSupabase ?? supabase;
    const access = await authorizeAttemptAccess(adminClient, id, auth.user.id, auth.role);
    if (access.error) {
      return NextResponse.json({ error: "Failed to verify permissions" }, { status: 500 });
    }
    if (access.notFound) {
      return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
    }
    if (!access.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await adminClient.from("attempts").delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: msg || "Unknown error" },
      { status: 500 }
    );
  }
}
