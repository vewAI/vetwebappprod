"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Link2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { AttemptGroupInfo } from "../models/attempt";
import { getAttemptGroup } from "../services/attemptGroupService";
import { joinAttemptPath } from "../utils/joinCode";

const OPEN_POLL_MS = 8_000;
const CLOSED_POLL_MS = 30_000;

/** Loads the attempt's code and teammates, refreshing while mounted. */
export function useAttemptGroup(attemptId: string, pollMs: number | null) {
  const [group, setGroup] = useState<AttemptGroupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const next = await getAttemptGroup(attemptId);
        if (cancelled) return;
        setGroup(next);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load the group");
      }
      if (!cancelled && pollMs) timer = setTimeout(load, pollMs);
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [attemptId, pollMs]);

  return { group, error };
}

function useQrSvgDataUrl(text: string | null) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!text) return;
    let cancelled = false;
    import("qrcode")
      .then((QRCode) => QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 1 }))
      .then((svg) => {
        if (!cancelled) setDataUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [text]);
  return dataUrl;
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 2000);
    } catch {
      setCopied(null);
    }
  }, []);
  return { copied, copy };
}

export function GroupAttemptPanel({ group, error }: { group: AttemptGroupInfo | null; error: string | null }) {
  // The panel only shows a code after a client-side fetch, so window is defined by then.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const code = group?.joinCode ?? null;
  const joinUrl = code && origin ? `${origin}${joinAttemptPath(code)}` : null;
  const qr = useQrSvgDataUrl(joinUrl);
  const { copied, copy } = useCopy();

  if (!group) {
    return <p className="text-sm text-muted-foreground">{error ?? "Loading group code…"}</p>;
  }
  if (!code) {
    return <p className="text-sm text-muted-foreground">Group codes are not available for this attempt yet.</p>;
  }

  const members = group.collaborators;
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Group code</p>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="font-mono text-2xl font-bold tracking-[0.3em] text-primary" aria-label={`Group code ${code.split("").join(" ")}`}>
            {code}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => copy("code", code)}>
            {copied === "code" ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
            {copied === "code" ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>

      <div className="flex justify-center rounded-md border bg-white p-2">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qr} alt={`QR code to join this attempt with code ${code}`} width={176} height={176} className="h-44 w-44" />
        ) : (
          <div className="flex h-44 w-44 items-center justify-center text-xs text-muted-foreground">Generating QR…</div>
        )}
      </div>

      {joinUrl && (
        <button
          type="button"
          onClick={() => copy("link", joinUrl)}
          className="flex w-full items-center gap-1.5 truncate text-left text-xs text-muted-foreground hover:text-foreground"
          title="Copy join link"
        >
          {copied === "link" ? <Check className="h-3 w-3 shrink-0 text-green-600" /> : <Link2 className="h-3 w-3 shrink-0" />}
          <span className="truncate">{copied === "link" ? "Link copied" : joinUrl}</span>
        </button>
      )}

      <div aria-live="polite">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Teammates joined ({group.collaboratorCount})
        </p>
        {members.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">No one yet. Teammates scan the QR or enter the code at /join-attempt.</p>
        ) : (
          <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto text-sm">
            {members.map((member) => (
              <li key={member.userId} className="truncate">
                {member.name}
              </li>
            ))}
          </ul>
        )}
        {group.hostName && !group.isOwner && (
          <p className="mt-2 text-xs text-muted-foreground">Host: {group.hostName}</p>
        )}
      </div>
    </div>
  );
}

/** Compact "Group" button with the code, QR and teammates in a popover. */
export function GroupAttemptButton({
  attemptId,
  className,
  label = "Group",
  variant = "ghost",
}: {
  attemptId: string;
  className?: string;
  label?: string;
  variant?: "ghost" | "outline" | "default";
}) {
  const [open, setOpen] = useState(false);
  const { group, error } = useAttemptGroup(attemptId, open ? OPEN_POLL_MS : CLOSED_POLL_MS);
  const count = group?.collaboratorCount ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={variant}
          className={cn("h-10 gap-2 px-3", className)}
          title="Share this attempt with your group"
          aria-label={`${label}: share this attempt with your group${count ? `, ${count} joined` : ""}`}
        >
          <Users className="h-4 w-4" />
          <span>{label}</span>
          {count > 0 && (
            <span className="rounded-full bg-primary px-1.5 text-xs font-semibold leading-5 text-primary-foreground">{count}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <GroupAttemptPanel group={group} error={error} />
      </PopoverContent>
    </Popover>
  );
}

export function GroupAttemptBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-brand-200 px-1.5 py-0.5 text-[11px] font-medium text-brand-700 dark:border-brand-800 dark:text-brand-400",
        className,
      )}
    >
      <Users className="h-3 w-3" aria-hidden="true" />
      Group Attempt
    </span>
  );
}
