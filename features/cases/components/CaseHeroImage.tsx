"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ImagePlus, Link2, Loader2, Pencil, Sparkles, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";

const CASE_IMAGE_BUCKET =
  process.env.NEXT_PUBLIC_CASE_IMAGE_BUCKET ?? "case-images";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export type CaseHeroImageProps = {
  caseId: string;
  imageUrl: string;
  editable: boolean;
  onChangeUrl: (nextUrl: string) => void;
  onAutoGenerate?: () => Promise<void> | void;
  autoGenerating?: boolean;
  autoGenerateMessage?: string | null;
  autoGenerateError?: string | null;
  modalOpen?: boolean;
  onModalOpenChange?: (open: boolean) => void;
};

export function validateCaseImageFile(file: Pick<File, "type" | "size" | "name">): string | null {
  const mime = (file.type || "").toLowerCase();
  const hasImageExt = /\.(png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(file.name || "");
  if (!mime.startsWith("image/") && !hasImageExt) {
    return "Please choose an image file (PNG, JPG, WebP, or GIF).";
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return "Image file is too large (maximum 10 MB).";
  }
  return null;
}

export function normalizeHeroImageUrlInput(raw: string): { valid: true; url: string } | { valid: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, url: "" };
  }
  if (trimmed.startsWith("/")) {
    return { valid: true, url: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valid: false, error: "Please enter a valid http(s) image link." };
    }
    return { valid: true, url: trimmed };
  } catch {
    return { valid: false, error: "Please enter a valid image URL (starting with https:// or http://)." };
  }
}

export async function uploadCaseHeroImageFile(file: File, caseId: string): Promise<string> {
  const validationError = validateCaseImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const ext = (file.name.split(".").pop() || "png").replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "png";
  const safeCaseId = (caseId || "draft").replace(/[^a-zA-Z0-9_-]/g, "");
  const path = `cases/${safeCaseId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

  const { data, error: upError } = await supabase.storage
    .from(CASE_IMAGE_BUCKET)
    .upload(path, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type || undefined,
    });

  if (upError || !data) {
    throw upError ?? new Error("Upload failed");
  }

  const { data: urlData } = supabase.storage
    .from(CASE_IMAGE_BUCKET)
    .getPublicUrl(data.path);
  const publicUrl = urlData?.publicUrl;
  if (!publicUrl) {
    throw new Error("Could not obtain public URL for uploaded image.");
  }

  return publicUrl;
}

export function CaseHeroImage({
  caseId,
  imageUrl,
  editable,
  onChangeUrl,
  onAutoGenerate,
  autoGenerating = false,
  autoGenerateMessage = null,
  autoGenerateError = null,
  modalOpen,
  onModalOpenChange,
}: CaseHeroImageProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = modalOpen !== undefined ? modalOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (onModalOpenChange) {
      onModalOpenChange(next);
    } else {
      setInternalOpen(next);
    }
  };

  const [urlDraft, setUrlDraft] = useState(imageUrl);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setUrlDraft(imageUrl);
  }, [imageUrl]);

  useEffect(() => {
    if (!editable && isOpen) {
      setOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const trimmedUrl = imageUrl.trim();

  // In read-only mode, preserve clean layout when no cover picture exists
  if (!trimmedUrl && !editable) {
    return null;
  }

  const handleOpenModal = () => {
    if (!editable) return;
    setUrlDraft(imageUrl);
    setLocalError(null);
    setLocalSuccess(null);
    setOpen(true);
  };

  const handleUploadFile = async (file: File) => {
    setLocalError(null);
    setLocalSuccess(null);

    setUploading(true);
    try {
      const publicUrl = await uploadCaseHeroImageFile(file, caseId);
      setUrlDraft(publicUrl);
      onChangeUrl(publicUrl);
      setLocalSuccess("Picture uploaded. Click Save in the toolbar to keep your changes.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg.startsWith("Please choose") || msg.startsWith("Image file") ? msg : `Upload failed: ${msg}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleUploadFile(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleUploadFile(file);
    }
  };

  const handleApplyUrl = () => {
    setLocalError(null);
    setLocalSuccess(null);
    const checked = normalizeHeroImageUrlInput(urlDraft);
    if (!checked.valid) {
      setLocalError(checked.error);
      return;
    }
    onChangeUrl(checked.url);
    setLocalSuccess(
      checked.url
        ? "Image link applied. Click Save in the toolbar to keep your changes."
        : "Cover picture removed. Click Save in the toolbar to keep your changes.",
    );
  };

  const handleRemove = () => {
    setLocalError(null);
    setUrlDraft("");
    onChangeUrl("");
    setLocalSuccess("Cover picture removed. Click Save in the toolbar to keep your changes.");
  };

  const previewUrl = normalizeHeroImageUrlInput(urlDraft).valid ? urlDraft.trim() : trimmedUrl;

  return (
    <>
      <div className="mx-auto mb-4 max-w-[300px]">
        <div
          className="group relative w-full overflow-hidden rounded-lg border border-border bg-muted/40"
          style={{ aspectRatio: "4 / 3" }}
        >
          {trimmedUrl ? (
            <Image
              src={trimmedUrl}
              alt={`Case ${caseId} cover image`}
              fill
              className="object-contain object-center"
              sizes="300px"
              unoptimized
            />
          ) : (
            <button
              type="button"
              onClick={handleOpenModal}
              className="flex h-full w-full flex-col items-center justify-center gap-2 border-2 border-dashed border-muted-foreground/30 text-sm text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
            >
              <ImagePlus className="h-7 w-7" />
              <span className="font-medium">Add cover picture</span>
            </button>
          )}

          {editable && (
            <button
              type="button"
              onClick={handleOpenModal}
              aria-label="Edit case cover picture"
              title="Edit case cover picture"
              data-testid="edit-case-cover-button"
              className="absolute right-2 top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-background/90 text-foreground shadow-md ring-1 ring-border backdrop-blur-sm transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {isOpen && editable && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-case-cover-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-card text-card-foreground shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <h3 id="edit-case-cover-title" className="text-lg font-semibold">
                  Edit Case Cover Picture
                </h3>
                <p className="text-xs text-muted-foreground">
                  Shown at the top of the case and on case selection cards (Hero image URL).
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close cover picture editor"
                onClick={() => setOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-4 p-5">
              {/* Live preview */}
              <div
                className="relative mx-auto w-full max-w-[280px] overflow-hidden rounded-lg border border-border bg-muted/40"
                style={{ aspectRatio: "4 / 3" }}
              >
                {previewUrl ? (
                  <Image
                    src={previewUrl}
                    alt={`Case ${caseId} cover preview`}
                    fill
                    className="object-contain object-center"
                    sizes="280px"
                    unoptimized
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
                    <ImagePlus className="h-6 w-6 opacity-60" />
                    <span>No cover picture selected</span>
                  </div>
                )}
              </div>

              {/* Upload from computer (click or drag-and-drop) */}
              <div>
                <label className="mb-1.5 block text-sm font-medium">Upload from device</label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="sr-only"
                />
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-4 text-center transition-colors ${
                    dragOver
                      ? "border-primary bg-primary/5"
                      : "border-border bg-muted/20 hover:border-primary/50"
                  }`}
                >
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      <>
                        <Upload className="mr-2 h-4 w-4" />
                        Choose image file
                      </>
                    )}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    or drag and drop a PNG, JPG, WebP, or GIF here (max 10 MB)
                  </p>
                </div>
              </div>

              {/* Paste direct image URL */}
              <div>
                <label htmlFor="case-cover-url-input" className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
                  <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Or paste an image link (URL)</span>
                </label>
                <div className="flex gap-2">
                  <input
                    id="case-cover-url-input"
                    type="url"
                    value={urlDraft}
                    onChange={(e) => {
                      setUrlDraft(e.target.value);
                      setLocalError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleApplyUrl();
                      }
                    }}
                    placeholder="https://example.com/horse-photo.jpg"
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <Button type="button" variant="outline" size="sm" onClick={handleApplyUrl}>
                    Apply link
                  </Button>
                </div>
              </div>

              {/* Status feedback */}
              {(localError || autoGenerateError) && (
                <p className="text-sm text-red-600">{localError || autoGenerateError}</p>
              )}
              {(localSuccess || autoGenerateMessage) && !localError && !autoGenerateError && (
                <p className="text-sm text-emerald-600 dark:text-emerald-400">
                  {localSuccess || autoGenerateMessage}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
              <div className="flex items-center gap-2">
                {onAutoGenerate && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={autoGenerating || uploading}
                    onClick={() => void onAutoGenerate()}
                  >
                    {autoGenerating ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Generating...
                      </>
                    ) : (
                      <>
                        <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                        Auto-generate
                      </>
                    )}
                  </Button>
                )}
                {trimmedUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={uploading}
                    onClick={handleRemove}
                    className="text-destructive hover:text-destructive"
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Remove
                  </Button>
                )}
              </div>
              <Button type="button" size="sm" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
