"use client";

import React, { useEffect, useRef, useState } from "react";
import { Camera, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase";

const imageTypes = ["image/jpeg", "image/png", "image/webp"];

async function uploadPortrait(image: HTMLImageElement) {
  // Re-encode the visible pixels to discard camera metadata and limit upload size.
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image processing unavailable");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Cannot encode portrait");

  const bucket = supabase.storage.from(process.env.NEXT_PUBLIC_PERSONA_IMAGE_BUCKET ?? "persona-images");
  const { data, error } = await bucket.upload(`portraits/${crypto.randomUUID()}.png`, blob, {
    contentType: "image/png", upsert: false,
  });
  if (error || !data) throw new Error("Upload failed");
  return bucket.getPublicUrl(data.path).data.publicUrl;
}

type PictureProps = {
  name: string;
  url?: string | null;
  onChange?: (url: string) => void;
  scope?: "case" | "library";
  hideThumbnail?: boolean;
};

export function PersonaPicture({ name, url, onChange, scope = "case", hideThumbnail }: PictureProps) {
  const input = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  const [localUrl, setLocalUrl] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => { if (localUrl) URL.revokeObjectURL(localUrl); }, [localUrl]);

  function choose(file?: File) {
    if (!file) return;
    setReady(false);
    if (!imageTypes.includes(file.type) || file.size > 10 * 1024 * 1024 || !file.size) {
      setError("Choose a JPG, PNG or WebP picture up to 10 MB.");
      return;
    }
    setError("");
    setLocalUrl(URL.createObjectURL(file));
  }

  async function confirm() {
    if (!preview.current || !ready || busy || !onChange) return;
    setBusy(true);
    setError("");
    try {
      const publicUrl = await uploadPortrait(preview.current);
      onChange(publicUrl);
      setLocalUrl("");
    } catch {
      setError("Picture upload failed. Your previous picture is unchanged. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const title = url ? "Change picture" : "Add picture";
  const thumbnail = url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name || "Persona"} className="h-12 w-12 shrink-0 rounded-full border object-cover" />
  ) : null;
  if (!onChange) return thumbnail;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!hideThumbnail && (thumbnail ?? <User aria-hidden className="h-12 w-12 rounded-full bg-muted p-3 text-muted-foreground" />)}
      <input ref={input} type="file" hidden accept={imageTypes.join(",")} aria-label={`Picture for ${name || "persona"}`}
        onChange={e => { choose(e.target.files?.[0]); e.target.value = ""; }} />
      <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
        <Camera className="mr-2 h-4 w-4" />{title}
      </Button>
      {!localUrl && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Dialog open={Boolean(localUrl)} onOpenChange={open => {
        if (!open && !busy) { setLocalUrl(""); setError(""); }
      }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{title}{name ? ` for ${name}` : ""}</DialogTitle>
            <DialogDescription>
              {scope === "case" ? "Save the case afterwards to keep this picture for this case only."
                : "Save the persona afterwards. Existing case copies keep their own pictures."}
              {" "}Uploads have public links. Only use pictures approved for sharing.
            </DialogDescription>
          </DialogHeader>
          {localUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img ref={preview} src={localUrl} alt="Portrait preview" className="mx-auto h-40 w-40 rounded-full object-cover"
              onLoad={() => setReady(true)} onError={() => { setLocalUrl(""); setError("Cannot open this picture. Choose another file."); }} />
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => { setLocalUrl(""); setError(""); }}>Cancel</Button>
            <Button type="button" disabled={!ready || busy} onClick={confirm}>{busy ? "Uploading…" : "Use picture"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
