import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/app/api/_lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getNurseForSpecies } from "@/features/personas/services/nurseSpecializationService";

export async function GET(request: NextRequest) {
  const auth = await requireUser(request);
  if ("error" in auth) return auth.error;
  // Read nurse_specializations via admin service client (consistent with
  // /api/admin/nurse-specializations and /api/personas) so RLS on the
  // reference table never hides configured species nurses from educators.
  const db = auth.adminSupabase ?? getSupabaseAdminClient() ?? auth.supabase;

  const speciesRaw = request.nextUrl.searchParams.get("species") ?? undefined;
  if (!speciesRaw) {
    return NextResponse.json({ error: "species query param is required" }, { status: 400 });
  }

  try {
    const nurse = await getNurseForSpecies(db, speciesRaw);
    return NextResponse.json({ nurse });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Unhandled nurse API error", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
