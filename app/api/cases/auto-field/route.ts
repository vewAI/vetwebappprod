import { NextResponse } from "next/server";

import {
  generateCaseFieldContentForCaseField,
  isCaseFieldAutomatable,
  type CasePromptAutomationOptions,
} from "@/features/prompts/services/casePromptAutomation";
import {
  extractCaseFieldFromSource,
  isAiExtractableCaseField,
} from "@/features/cases/services/caseFieldExtractor";
import {
  buildDiagnosticPromptCopy,
  DEFAULT_DIAGNOSTIC_PROMPT_COPY,
  DIAGNOSTIC_FINDINGS_FOOTER_PREFIX_PROMPT_ID,
  DIAGNOSTIC_FINDINGS_FOOTER_SUFFIX_PROMPT_ID,
  DIAGNOSTIC_FINDINGS_HEADER_PROMPT_ID,
} from "@/features/prompts/config/diagnosticPrompts";
import { resolvePromptValue } from "@/features/prompts/services/promptService";
import { requireUser } from "@/app/api/_lib/auth";

export const maxDuration = 60;

export async function POST(request: Request) {
  let caseId: string | undefined;
  let field: string | undefined;
  let draftSourceText: string | undefined;
  let selectedRoles: string[] | undefined;

  const auth = await requireUser(request, { requireAdmin: true });
  if ("error" in auth) {
    return auth.error;
  }
  const { supabase } = auth;
  const adminDb = auth.adminSupabase ?? supabase;

  try {
    const body = await request.json();
    if (typeof body?.caseId === "string") {
      caseId = body.caseId;
    }
    if (typeof body?.field === "string") {
      field = body.field;
    }
    if (typeof body?.sourceText === "string" && body.sourceText.trim().length > 0) {
      draftSourceText = body.sourceText.slice(0, 100_000);
    }
    if (Array.isArray(body?.selectedRoles)) {
      selectedRoles = body.selectedRoles
        .map((r: unknown) => (typeof r === "string" ? r.trim() : ""))
        .filter(Boolean);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!caseId) {
    return NextResponse.json({ error: "caseId is required" }, { status: 400 });
  }

  if (!field) {
    return NextResponse.json({ error: "field is required" }, { status: 400 });
  }

  if (!isCaseFieldAutomatable(field)) {
    return NextResponse.json(
      { error: "Automation is not available for this field" },
      { status: 422 }
    );
  }

  const { data: caseRow, error: caseError } = await adminDb
    .from("cases")
    .select("*")
    .eq("id", caseId)
    .maybeSingle();

  if (caseError) {
    return NextResponse.json(
      { error: caseError.message ?? "Failed to load case" },
      { status: 500 }
    );
  }

  if (!caseRow) {
    return NextResponse.json({ error: "Case not found" }, { status: 404 });
  }

  // Primary path: AI extraction grounded strictly in the case's Full Clinical History
  // and saved intake checkpoints (never fabricating clinical values).
  if (isAiExtractableCaseField(field)) {
    let checkpointPayloads: Array<Record<string, unknown>> = [];
    try {
      const { data: checkpoints } = await adminDb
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
      // case_checkpoints table is optional
    }

    try {
      const extracted = await extractCaseFieldFromSource({
        field,
        caseRow: caseRow as Record<string, unknown>,
        draftSourceText,
        checkpointPayloads,
        selectedRoles,
      });

      if (extracted.found && extracted.content) {
        return NextResponse.json({
          content: extracted.content,
          sourceOrigin: extracted.sourceOrigin,
          note: extracted.note,
        });
      }

      return NextResponse.json(
        {
          error:
            extracted.note ??
            `No relevant content for "${field.replace(/_/g, " ")}" was found in Full Clinical History.`,
        },
        { status: 422 },
      );
    } catch (aiErr) {
      console.warn(`[cases/auto-field] AI extraction failed for "${field}", falling back to deterministic generator:`, aiErr);
    }
  }

  let options: CasePromptAutomationOptions | undefined;
  if (field === "diagnostic_findings") {
    const [header, footerPrefix, footerSuffix] = await Promise.all([
      resolvePromptValue(
        supabase,
        DIAGNOSTIC_FINDINGS_HEADER_PROMPT_ID,
        DEFAULT_DIAGNOSTIC_PROMPT_COPY.header
      ),
      resolvePromptValue(
        supabase,
        DIAGNOSTIC_FINDINGS_FOOTER_PREFIX_PROMPT_ID,
        DEFAULT_DIAGNOSTIC_PROMPT_COPY.footerPrefix
      ),
      resolvePromptValue(
        supabase,
        DIAGNOSTIC_FINDINGS_FOOTER_SUFFIX_PROMPT_ID,
        DEFAULT_DIAGNOSTIC_PROMPT_COPY.footerSuffix
      ),
    ]);

    options = {
      diagnosticCopy: buildDiagnosticPromptCopy({
        header,
        footerPrefix,
        footerSuffix,
      }),
    };
  }

  const generated = generateCaseFieldContentForCaseField(
    caseId,
    field,
    caseRow,
    options
  );
  if (!generated) {
    return NextResponse.json(
      { error: "Automation could not generate content for this field." },
      { status: 422 }
    );
  }

  return NextResponse.json({ content: generated });
}
