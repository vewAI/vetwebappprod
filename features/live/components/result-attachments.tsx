"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ResultMedia } from "@/features/cases/models/caseMedia";

export function ResultAttachments({ label, files }: { label: string; files: ResultMedia[] }) {
  const [expanded, setExpanded] = useState<ResultMedia | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  return (
    <div className="space-y-2">
      <div className="font-medium">{label}</div>
      {files.map((file, index) => {
        const name = `${label} · ${file.type} ${index + 1}`;
        const onError = () => setFailed(prev => [...prev, file.id]);
        if (failed.includes(file.id)) return <p key={file.id} role="status">{name} could not be loaded.</p>;
        return file.type === "video" ? (
          <video key={file.id} aria-label={name} controls playsInline preload="metadata"
            className="max-h-80 w-full rounded bg-black" src={file.url} onError={onError} />
        ) : (
          <button type="button" key={file.id} onClick={() => setExpanded(file)}
            className="block w-full rounded border bg-muted/30 text-center hover:border-primary">
            <img className="max-h-64 w-full object-contain" loading="lazy" referrerPolicy="no-referrer"
              alt={name} src={file.url} onError={onError} />
            <span className="block py-1 text-xs font-medium">Enlarge image</span>
          </button>
        );
      })}
      <Dialog open={!!expanded} onOpenChange={open => { if (!open) setExpanded(null); }}>
        <DialogContent className="max-h-[95vh] max-w-[95vw] overflow-auto" aria-describedby={undefined}>
          <DialogTitle>{label}</DialogTitle>
          {expanded && <img alt={label} src={expanded.url} referrerPolicy="no-referrer"
            className="max-h-[80vh] w-full object-contain" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
