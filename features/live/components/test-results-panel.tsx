"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardList, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { HeldWorkupItem } from "../utils/clinicalWorkupGuard";

export type RevealedFinding = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  revealedAt: number;
};

type TestResultsPanelProps = {
  findings: RevealedFinding[];
  notRecorded?: string[];
  heldForWorkup?: HeldWorkupItem[];
  blockedByStage?: string[];
  onReleaseHeldItem?: (key: string) => void;
  defaultOpen?: boolean;
};

export function TestResultsPanel({
  findings,
  notRecorded = [],
  heldForWorkup = [],
  blockedByStage = [],
  onReleaseHeldItem,
  defaultOpen = false,
}: TestResultsPanelProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [glow, setGlow] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const prevCountRef = useRef(0);
  const prevNoticeCountRef = useRef(0);
  const glowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const totalNotices = notRecorded.length + heldForWorkup.length + blockedByStage.length;

  // Auto-open and highlight the button whenever a new result or notice arrives.
  useEffect(() => {
    const hasNewFinding = findings.length > prevCountRef.current;
    const hasNewNotice = totalNotices > prevNoticeCountRef.current;
    if (hasNewFinding || hasNewNotice) {
      setIsOpen(true);
      setGlow(true);
      if (glowTimerRef.current) clearTimeout(glowTimerRef.current);
      glowTimerRef.current = setTimeout(() => setGlow(false), 5000);
    }
    prevCountRef.current = findings.length;
    prevNoticeCountRef.current = totalNotices;
  }, [findings.length, totalNotices]);

  useEffect(() => {
    return () => {
      if (glowTimerRef.current) clearTimeout(glowTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [isOpen]);

  const sorted = [...findings].sort((a, b) => a.revealedAt - b.revealedAt);

  return (
    <div className="relative" ref={panelRef}>
      <Button
        variant="ghost"
        onClick={() => setIsOpen((prev) => !prev)}
        className={cn(
          "h-10 gap-2 px-3",
          glow && "ring-2 ring-yellow-400 shadow-[0_0_20px_rgba(250,204,21,0.7)] animate-pulse"
        )}
        title="Result Panel"
      >
        <ClipboardList className="h-4 w-4" />
        <span>Result Panel</span>
        {findings.length > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-semibold text-white">
            {findings.length}
          </span>
        ) : totalNotices > 0 ? (
          <span
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white"
            title={`${totalNotices} notice(s) in Result Panel`}
          >
            !
          </span>
        ) : null}
      </Button>

      {isOpen && (
        <div className="absolute right-0 bottom-10 w-[28rem] max-w-[92vw] rounded-md border bg-popover shadow-md z-20 p-3 animate-in fade-in zoom-in-95 duration-150">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Result Panel
            </p>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 p-0"
              onClick={() => setIsOpen(false)}
            >
              <X className="h-3 w-3" />
            </Button>
          </div>

          {sorted.length === 0 && totalNotices === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">
              Results appear here as written text once you request each test or
              exam value.
            </p>
          ) : (
            <div className="max-h-[55vh] overflow-y-auto space-y-3">
              {/* Physical findings as cards */}
              {sorted.filter((f) => f.source === "physical").length > 0 && (
                <ul className="space-y-2">
                  {sorted
                    .filter((f) => f.source === "physical")
                    .map((f) => (
                      <li key={f.key} className="rounded-md border px-2 py-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold">{f.label}</span>
                          <span className="text-[10px] uppercase text-muted-foreground">exam</span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5 whitespace-pre-wrap">{f.value}</p>
                      </li>
                    ))}
                </ul>
              )}

              {/* Lab results as a table */}
              {sorted.filter((f) => f.source === "diagnostic").length > 0 && (
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="py-1 pr-2 font-semibold uppercase tracking-wide text-muted-foreground">Test</th>
                      <th className="py-1 font-semibold uppercase tracking-wide text-muted-foreground">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted
                      .filter((f) => f.source === "diagnostic")
                      .map((f) => (
                        <tr key={f.key} className="border-b border-muted/60">
                          <td className="py-1 pr-2 font-medium align-top">{f.label}</td>
                          <td className="py-1 align-top text-muted-foreground">{f.value}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}

              {/* Invasive/advanced procedures held pending first-opinion baseline steps */}
              {heldForWorkup.length > 0 && (
                <div className="space-y-1.5">
                  {heldForWorkup.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-md border border-amber-400/60 bg-amber-50/70 dark:bg-amber-950/30 px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
                          Held — check first-opinion steps first
                        </p>
                        {onReleaseHeldItem && (
                          <button
                            type="button"
                            onClick={() => onReleaseHeldItem(item.key)}
                            className="text-[10px] font-semibold underline text-amber-900 dark:text-amber-100 hover:opacity-80 shrink-0"
                          >
                            Release anyway
                          </button>
                        )}
                      </div>
                      <p className="text-xs font-medium text-amber-950 dark:text-amber-50 mt-0.5">
                        {item.label}
                      </p>
                      <p className="text-xs text-amber-900/85 dark:text-amber-200/90 mt-0.5">
                        {item.message}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Diagnostic requests blocked because the current stage only unlocks physical exam */}
              {blockedByStage.length > 0 && (
                <div className="rounded-md border border-slate-300/70 dark:border-slate-700 bg-muted/40 px-2.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Available in a later diagnostic stage
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {blockedByStage.join(" · ")} — advance stage or enable Labs &amp; diagnostics in Stage Manager.
                  </p>
                </div>
              )}

              {/* Explicitly requested parameters that have no entry in the case record */}
              {notRecorded.length > 0 && (
                <div className="rounded-md border border-dashed border-muted-foreground/40 bg-muted/30 px-2.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Not recorded in case file
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {notRecorded.join(" · ")}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
