import { NextRequest, NextResponse } from "next/server";
import pdf from "pdf-parse";
import mammoth from "mammoth";
import { requireAdmin } from "@/app/api/_lib/auth";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getCaseSelectedPersonaRoles } from "@/features/cases/utils/casePersonaFields";
import {
  assembleCaseSourceTextForStageExtraction,
  extractStagesFromSourceText,
  type ExtractedStagePersonaRole,
} from "@/features/stages/services/stageExtractor";

export const maxDuration = 60;

type RouteContext = { params: Promise<{ caseId: string }> };

async function extractTextFromUploadedFile(file: File): Promise<string> {
  const fileName = file.name.toLowerCase();
  const mime = String(file.type || "").toLowerCase();
  const buffer = Buffer.from(await file.arrayBuffer());

  if (mime.includes("pdf") || fileName.endsWith(".pdf")) {
    const parsed = await pdf(buffer);
    return String(parsed.text || "").trim();
  }
  if (
    mime.includes("wordprocessingml") ||
    fileName.endsWith(".docx") ||
    mime.includes("msword") ||
    fileName.endsWith(".doc")
  ) {
    const parsed = await mammoth.extractRawText({ buffer });
    return String(parsed.value || "").trim();
  }
  if (mime.startsWith("text/") || fileName.endsWith(".txt") || fileName.endsWith(".md")) {
    return buffer.toString("utf-8").trim();
  }

  throw new Error("Unsupported file type. Allowed: .pdf, .txt, .md, .docx");
}

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const { caseId } = await context.params;
  if (!caseId) {
    return NextResponse.json({ error: "Missing caseId" }, { status: 400 });
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: "Database unavailable" }, { status: 500 });
  }

  try {
    // Load the saved case row, personas, and any saved intake checkpoints from Supabase
    const { data: caseRow, error: caseErr } = await supabase
      .from("cases")
      .select("*")
      .eq("id", caseId)
      .maybeSingle();

    if (caseErr) {
      return NextResponse.json({ error: caseErr.message }, { status: 500 });
    }
    if (!caseRow) {
      return NextResponse.json({ error: "Case not found" }, { status: 404 });
    }

    let checkpointPayloads: Array<Record<string, unknown>> = [];
    try {
      const { data: checkpoints } = await supabase
        .from("case_checkpoints")
        .select("payload")
        .eq("case_id", caseId)
        .order("created_at", { ascending: false })
        .limit(3);
      if (Array.isArray(checkpoints)) {
        checkpointPayloads = checkpoints
          .map((row) => row?.payload)
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"));
      }
    } catch {
      // case_checkpoints table is optional in some environments
    }

    const personaDisplayNames: Partial<Record<ExtractedStagePersonaRole, string>> = {};
    const dbPersonaRoles: string[] = [];
    try {
      const { data: casePersonas } = await supabase
        .from("case_personas")
        .select("role_key, display_name")
        .eq("case_id", caseId);
      if (Array.isArray(casePersonas)) {
        for (const p of casePersonas) {
          const rk = String(p?.role_key ?? "").trim();
          const name = String(p?.display_name ?? "").trim();
          if (rk) dbPersonaRoles.push(rk);
          if (
            (rk === "owner" || rk === "veterinary-nurse" || rk === "veterinarian" || rk === "lab-technician") &&
            name
          ) {
            personaDisplayNames[rk] = name;
          }
        }
      }
    } catch {
      // non-fatal
    }

    const contentType = request.headers.get("content-type") ?? "";
    let uploadedText = "";
    let pastedText = "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      pastedText = String(formData.get("rawText") ?? "").trim();
      const file = formData.get("sourceFile");
      if (file && file instanceof File && file.size > 0) {
        if (file.size > 10 * 1024 * 1024) {
          return NextResponse.json({ error: "File exceeds 10 MB limit." }, { status: 413 });
        }
        uploadedText = await extractTextFromUploadedFile(file);
      }
    } else {
      const body = (await request.json().catch(() => null)) as { rawText?: unknown } | null;
      pastedText = typeof body?.rawText === "string" ? body.rawText.trim() : "";
    }

    const assembled = assembleCaseSourceTextForStageExtraction(
      caseRow as Record<string, unknown>,
      checkpointPayloads,
    );

    const customInput = [pastedText, uploadedText].filter(Boolean).join("\n\n---\n\n").trim();
    const sourceText = customInput || assembled.sourceText;
    const sourceOrigin = customInput
      ? uploadedText
        ? "uploaded document"
        : "pasted stage outline"
      : assembled.sourceOrigin;

    if (!sourceText) {
      return NextResponse.json(
        { error: "No source document text was found on this case. Upload a document or paste the stage outline instead." },
        { status: 400 },
      );
    }

    const selectedRolesFromSettings = getCaseSelectedPersonaRoles(
      (caseRow as Record<string, unknown>).settings,
    );
    const effectiveSelectedRoles =
      selectedRolesFromSettings && selectedRolesFromSettings.length > 0
        ? selectedRolesFromSettings
        : dbPersonaRoles.length > 0
          ? dbPersonaRoles
          : undefined;

    const extracted = await extractStagesFromSourceText({
      sourceText,
      title: typeof caseRow.title === "string" ? caseRow.title : undefined,
      species: typeof caseRow.species === "string" ? caseRow.species : undefined,
      condition: typeof caseRow.condition === "string" ? caseRow.condition : undefined,
      selectedPersonaRoles: effectiveSelectedRoles,
      personaDisplayNames,
    });

    if (extracted.stages.length === 0) {
      return NextResponse.json(
        {
          error:
            "Could not detect distinct stages from the stored case text. Try uploading the original document or pasting the stage outline directly.",
          sourceOrigin,
          sourceChars: sourceText.length,
        },
        { status: 422 },
      );
    }

    return NextResponse.json({
      stages: extracted.stages,
      summary: extracted.summary,
      usedFallback: extracted.usedFallback,
      sourceOrigin,
      sourceChars: sourceText.length,
      selectedRoles: effectiveSelectedRoles ?? [],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message || "Failed to extract stages" }, { status: 500 });
  }
}
