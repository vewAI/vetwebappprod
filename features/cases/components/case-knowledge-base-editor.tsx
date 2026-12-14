"use client";

import React, { useRef, useState } from "react";
import { BookOpen, FileText, Loader2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { buildAuthHeaders } from "@/lib/auth-headers";
import {
  MAX_KNOWLEDGE_BASE_DOCUMENTS,
  type CaseKnowledgeBase,
  type CaseKnowledgeDocument,
} from "@/features/cases/models/caseKnowledgeBase";

type CaseKnowledgeBaseEditorProps = {
  value: CaseKnowledgeBase;
  onChange: (next: CaseKnowledgeBase) => void;
  readOnly?: boolean;
  /** Optional callback to unlock Edit mode on read-only pages (e.g. /case-viewer). */
  onRequestEdit?: () => void;
  /** Optional auth headers passed to POST /api/cases/extract-document. */
  authHeaders?: Record<string, string>;
};

export function CaseKnowledgeBaseEditor({
  value,
  onChange,
  readOnly = false,
  onRequestEdit,
  authHeaders,
}: CaseKnowledgeBaseEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  const safeValue: CaseKnowledgeBase = {
    text: typeof value?.text === "string" ? value.text : "",
    documents: Array.isArray(value?.documents) ? value.documents : [],
  };
  const canModify = !readOnly || Boolean(onRequestEdit);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (safeValue.documents.length >= MAX_KNOWLEDGE_BASE_DOCUMENTS) {
      setUploadError(`You can attach up to ${MAX_KNOWLEDGE_BASE_DOCUMENTS} reference documents per case.`);
      return;
    }

    if (readOnly && onRequestEdit) {
      onRequestEdit();
    }

    setUploading(true);
    setUploadError(null);
    setUploadMessage(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const resolvedHeaders = authHeaders
        ? { ...authHeaders }
        : await buildAuthHeaders().catch(() => ({}));

      const response = await fetch("/api/cases/extract-document", {
        method: "POST",
        headers: Object.keys(resolvedHeaders).length > 0 ? resolvedHeaders : undefined,
        body: formData,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        fileName?: string;
        text?: string;
        charCount?: number;
        truncated?: boolean;
        error?: string;
      };

      if (!response.ok || !payload.text) {
        setUploadError(payload.error || "Failed to extract text from document.");
        return;
      }

      const newDoc: CaseKnowledgeDocument = {
        id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        fileName: payload.fileName || file.name,
        content: payload.text,
        uploadedAt: new Date().toISOString(),
        charCount: payload.charCount ?? payload.text.length,
      };

      const withoutSameName = safeValue.documents.filter(
        (d) => d.fileName.toLowerCase() !== newDoc.fileName.toLowerCase(),
      );
      onChange({
        ...safeValue,
        documents: [...withoutSameName, newDoc],
      });
      setUploadMessage(
        payload.truncated
          ? `Added "${newDoc.fileName}" (${newDoc.charCount?.toLocaleString()} chars; trimmed to fit limit). Remember to save changes.`
          : `Added "${newDoc.fileName}" (${newDoc.charCount?.toLocaleString()} chars). Remember to save changes.`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setUploadError(msg || "Network error while reading document.");
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveDocument = (docId: string) => {
    if (readOnly && onRequestEdit) {
      onRequestEdit();
    }
    setUploadError(null);
    setUploadMessage(null);
    if (previewDocId === docId) setPreviewDocId(null);
    onChange({
      ...safeValue,
      documents: safeValue.documents.filter((d) => d.id !== docId),
    });
  };

  const handleTextChange = (nextText: string) => {
    onChange({
      ...safeValue,
      text: nextText,
    });
  };

  const totalChars =
    safeValue.text.trim().length +
    safeValue.documents.reduce((acc, d) => acc + d.content.length, 0);

  return (
    <div
      className="space-y-4 rounded-lg border border-border bg-card p-4"
      data-testid="case-knowledge-base-editor"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <BookOpen className="h-4 w-4 text-primary" />
            Case Knowledge Base (AI Guidance &amp; Feedback)
          </h3>
          <p className="text-xs text-muted-foreground">
            Upload reference documents (PDF, DOCX, TXT, MD) and/or paste disease guidelines, clinical reasoning notes, or
            feedback criteria. Used by the AI Veterinary Tutor to guide discussion and by AI Feedback after the session
            (never shown to students or read aloud by the Owner or Nurse).
          </p>
        </div>
        {canModify && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.doc,.txt,.md,.markdown"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
              aria-label="Upload knowledge base document"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploading}
              onClick={() => {
                if (readOnly && onRequestEdit) {
                  onRequestEdit();
                }
                fileInputRef.current?.click();
              }}
            >
              {uploading ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Reading document...
                </>
              ) : (
                <>
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                  Upload document (PDF, DOCX, TXT, MD)
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      {uploadError ? (
        <p className="text-xs text-red-600 dark:text-red-400" role="alert">
          {uploadError}
        </p>
      ) : null}
      {uploadMessage ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">{uploadMessage}</p>
      ) : null}

      {safeValue.documents.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">
            Attached reference documents ({safeValue.documents.length})
          </div>
          <div className="space-y-2">
            {safeValue.documents.map((doc) => {
              const isOpen = previewDocId === doc.id;
              return (
                <div
                  key={doc.id}
                  className="rounded-md border border-border bg-muted/20 p-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <FileText className="h-4 w-4 shrink-0 text-primary" />
                      <span className="truncate font-medium">{doc.fileName}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {(doc.charCount ?? doc.content.length).toLocaleString()} chars
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => setPreviewDocId(isOpen ? null : doc.id)}
                      >
                        {isOpen ? "Hide text" : "Preview text"}
                      </Button>
                      {canModify && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`Remove document ${doc.fileName}`}
                          className="h-7 px-2 text-xs text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:border-red-800 dark:hover:bg-red-950/40"
                          onClick={() => handleRemoveDocument(doc.id)}
                        >
                          <Trash2 className="mr-1 h-3 w-3" />
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded border border-border bg-background p-2 text-[11px] text-muted-foreground">
                      {doc.content.slice(0, 4000)}
                      {doc.content.length > 4000 ? "\n[...preview truncated...]" : ""}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="case-knowledge-base-text"
            className="block text-xs font-medium text-muted-foreground"
          >
            Pasted reference notes / disease knowledge (optional)
          </label>
          {readOnly && onRequestEdit && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              onClick={onRequestEdit}
            >
              Edit notes
            </Button>
          )}
        </div>
        <Textarea
          id="case-knowledge-base-text"
          value={safeValue.text}
          readOnly={readOnly}
          rows={6}
          placeholder="Paste clinical guidelines, disease background (e.g. strangles biosecurity / carrier screening protocols, parasite life cycles), differential nuances, or key teaching & feedback points here..."
          onChange={(e) => handleTextChange(e.target.value)}
          className="w-full text-sm"
        />
      </div>

      <p className="text-[11px] text-muted-foreground">
        {totalChars > 0
          ? `Active knowledge base: ${safeValue.documents.length} document(s), ${totalChars.toLocaleString()} total characters used by AI Tutor & Feedback.`
          : "No knowledge base material added yet. Upload a document above or paste text directly."}
      </p>
    </div>
  );
}
