"use client";

import React, { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { resultMediaFile, type CaseMediaItem } from "@/features/cases/models/caseMedia";

export type ResultLibrary = {
  caseId?: string;
  items: CaseMediaItem[];
  onChange: (items: CaseMediaItem[]) => void;
  uploading: boolean;
  setUploading: (busy: boolean) => void;
};

type Props = {
  library: ResultLibrary;
  title: string;
  ids: string[];
  onLink: (ids: string[]) => void;
  readOnly: boolean;
};

export function ResultMediaPicker({ library, title, ids, onLink, readOnly }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const { caseId, items, setUploading } = library;
  useEffect(() => () => {
    if (pending.current) {
      pending.current = false;
      setUploading(false);
    }
  }, [caseId, setUploading]);

  const candidates = items.filter(item => resultMediaFile(item) && !ids.includes(item.id));
  const upload = async (file: File) => {
    if (!title.trim() || pending.current) return;
    const type = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : null;
    if (!type || !file.size || file.type === "image/svg+xml") {
      setError("Choose a non-empty photo or video file.");
      return;
    }
    setError("");
    pending.current = true;
    setBusy(true);
    setUploading(true);
    try {
      const { uploadFile } = await import("./case-media-editor");
      const { url } = await uploadFile(file, type, caseId);
      if (!pending.current) return;
      const id = crypto.randomUUID();
      library.onChange([...items, { id, type, url, mimeType: file.type, trigger: "result" }]);
      onLink([...ids, id]);
    } catch {
      if (pending.current) setError("Upload failed. Check the file size and connection, then try again.");
    } finally {
      if (pending.current) {
        pending.current = false;
        setBusy(false);
        setUploading(false);
      }
    }
  };

  if (readOnly && !ids.length) return null;
  return (
    <div className="space-y-2 rounded-md border border-dashed p-3">
      <div className="text-sm font-medium">Result images and videos</div>
      {!!ids.length && (
        <div className="flex flex-wrap gap-3">
          {ids.map((id, index) => {
            const item = items.find(file => file.id === id);
            const file = item && resultMediaFile(item);
            return (
              <div key={id} className="w-44 space-y-1 text-xs">
                {!file ? <span role="alert">File unavailable</span> : file.type === "image"
                  ? <img src={file.url} alt={`Image ${index + 1} for ${title}`} className="h-28 w-full rounded bg-muted object-contain" />
                  : <video src={file.url} controls preload="metadata" className="h-28 w-full rounded bg-black" />}
                {item?.caption && <p className="break-words">{item.caption}</p>}
                {!readOnly && <Button size="sm" variant="outline" type="button"
                  onClick={() => onLink(ids.filter(other => other !== id))}>Unlink</Button>}
              </div>
            );
          })}
        </div>
      )}
      {!readOnly && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input hidden ref={input} type="file" accept="image/*,video/*" aria-label={`Upload media for ${title}`}
              onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }} />
            <Button type="button" variant="outline" size="sm" disabled={busy || !title.trim()}
              onClick={() => input.current?.click()}>{busy ? "Uploading…" : "Upload image or video"}</Button>
            {candidates.length > 0 && (
              <select className="max-w-full rounded-md border bg-background p-2 text-sm"
                aria-label={`Link media to ${title}`} disabled={busy || !title.trim()} value=""
                onChange={e => {
                  const id = e.target.value;
                  if (!id) return;
                  library.onChange(items.map(item => item.id === id ? { ...item, trigger: "result" } : item));
                  onLink([...ids, id]);
                }}>
                <option value="">Link from Media Library…</option>
                {candidates.map(item => <option key={item.id} value={item.id}>
                  {items.indexOf(item) + 1}. {item.type} — {item.caption || item.url.split("/").pop()?.split("?")[0]}
                </option>)}
              </select>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {!title.trim() ? "Enter a test heading first. " : ""}
            Leave the written result blank for students to interpret the media. Use de-identified files only.
            {items.some(item => item.type === "image" || item.type === "video")
              ? " Only Global files without a persona restriction can be linked. Linking replaces automatic or on-demand display." : ""}
          </p>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </>
      )}
    </div>
  );
}
