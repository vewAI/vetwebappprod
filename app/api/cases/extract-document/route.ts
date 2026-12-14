import { NextResponse } from "next/server";
import pdf from "pdf-parse";
import mammoth from "mammoth";
import { requireUser } from "@/app/api/_lib/auth";
import { MAX_KNOWLEDGE_DOC_CHARS } from "@/features/cases/models/caseKnowledgeBase";

export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

function inferKind(fileName: string, mimeType: string): "pdf" | "docx" | "text" | null {
  const lowerName = (fileName || "").toLowerCase();
  const lowerMime = (mimeType || "").toLowerCase();

  if (lowerMime === "application/pdf" || lowerName.endsWith(".pdf")) {
    return "pdf";
  }
  if (
    lowerMime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lowerMime === "application/msword" ||
    lowerName.endsWith(".docx") ||
    lowerName.endsWith(".doc")
  ) {
    return "docx";
  }
  if (
    lowerMime.startsWith("text/") ||
    lowerName.endsWith(".txt") ||
    lowerName.endsWith(".md") ||
    lowerName.endsWith(".markdown") ||
    lowerName.endsWith(".csv")
  ) {
    return "text";
  }
  return null;
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ("error" in auth) return auth.error;

  if (auth.role !== "professor" && auth.role !== "admin") {
    return NextResponse.json(
      { error: "Forbidden. Only professors and admins can upload case knowledge documents." },
      { status: 403 },
    );
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please attach a file." }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: "The uploaded file is empty." }, { status: 400 });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "File exceeds the 10 MB size limit." }, { status: 413 });
    }

    const kind = inferKind(file.name, file.type);
    if (!kind) {
      return NextResponse.json(
        { error: "Unsupported file format. Upload a PDF, Word (.docx), Markdown (.md), or text (.txt) file." },
        { status: 415 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    let extracted = "";

    if (kind === "pdf") {
      const parsed = await pdf(buffer);
      extracted = parsed?.text || "";
    } else if (kind === "docx") {
      const parsed = await mammoth.extractRawText({ buffer });
      extracted = parsed?.value || "";
    } else {
      extracted = buffer.toString("utf-8");
    }

    const cleaned = extracted.replace(/\0/g, "").replace(/\r\n?/g, "\n").trim();
    if (!cleaned) {
      return NextResponse.json(
        { error: "No readable text could be extracted from this file. If it is a scanned PDF, paste the text directly." },
        { status: 422 },
      );
    }

    const truncated = cleaned.length > MAX_KNOWLEDGE_DOC_CHARS;
    const text = truncated ? cleaned.slice(0, MAX_KNOWLEDGE_DOC_CHARS) : cleaned;

    return NextResponse.json({
      fileName: file.name,
      text,
      charCount: text.length,
      truncated,
    });
  } catch (err: unknown) {
    console.error("[extract-document] Failed to extract document text:", err);
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: `Failed to read document: ${msg || "unknown error"}` },
      { status: 500 },
    );
  }
}
