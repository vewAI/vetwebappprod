"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ClipboardList, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { HeldWorkupItem } from "../utils/clinicalWorkupGuard";
import {
  groupFindingsIntoPanels,
  type AbnormalFlag,
} from "../utils/resultPanelGrouping";

export type RevealedFinding = {
  key: string;
  label: string;
  value: string;
  source: "physical" | "diagnostic";
  revealedAt: number;
  /** Stage index during which this finding was first released. */
  stageIndex?: number;
  category?: string;
  panelId?: string;
  panelTitle?: string;
  referenceRange?: string;
  abnormalFlag?: AbnormalFlag;
  simulated?: boolean;
};

type TestResultsPanelProps = {
  findings: RevealedFinding[];
  notRecorded?: string[];
  heldForWorkup?: HeldWorkupItem[];
  blockedByStage?: string[];
  onReleaseHeldItem?: (key: string) => void;
  defaultOpen?: boolean;
};

function abnormalBadgeText(flag: AbnormalFlag | undefined): string | null {
  if (flag === "high") return "H";
  if (flag === "low") return "L";
  if (flag === "abnormal") return "!";
  return null;
}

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
  const idPrefix = useId();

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

  const sorted = useMemo(
    () => [...findings].sort((a, b) => a.revealedAt - b.revealedAt),
    [findings],
  );
  const groupedPanels = useMemo(() => groupFindingsIntoPanels(sorted), [sorted]);

  return (
    <div className="relative" ref={panelRef}>
      <Button
        variant="ghost"
        onClick={() => setIsOpen((prev) => !prev)}
        className={cn(
          "h-10 gap-2 px-3",
          glow && "ring-2 ring-emerald-700 dark:ring-emerald-400 shadow-[0_0_20px_rgba(4,120,87,0.55)] animate-pulse",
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
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-700 px-1 text-[10px] font-semibold text-white"
            title={`${totalNotices} notice(s) in Result Panel`}
          >
            !
          </span>
        ) : null}
      </Button>

      {isOpen && (
        <div className="absolute right-0 bottom-10 w-[36rem] max-w-[94vw] rounded-lg border bg-popover shadow-lg z-20 p-3 animate-in fade-in zoom-in-95 duration-150">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Result Panel
            </p>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 p-0"
              onClick={() => setIsOpen(false)}
              aria-label="Close Result Panel"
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
            <div className="max-h-[62vh] overflow-y-auto space-y-3 pr-0.5">
              {/* Separated boxes in clinical order: Physical Examination -> Haematology -> Biochemistry -> each test in its own box */}
              {groupedPanels.map((panel) => {
                const headingId = `${idPrefix}-panel-${panel.id.replace(/[^a-z0-9_-]/gi, "_")}`;
                return (
                  <section
                    key={panel.id}
                    data-testid={`result-panel-box-${panel.id}`}
                    aria-labelledby={headingId}
                    className="overflow-hidden rounded-md border border-border bg-card shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-2.5 py-1.5">
                      <h3
                        id={headingId}
                        className="text-xs font-semibold tracking-tight text-foreground"
                      >
                        {panel.title}
                      </h3>
                      <div className="flex items-center gap-1.5">
                        {panel.abnormalCount > 0 && (
                          <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                            {panel.abnormalCount} abnormal
                          </span>
                        )}
                        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                          {panel.source === "physical" ? "exam" : `${panel.items.length} ${panel.items.length === 1 ? "item" : "items"}`}
                        </span>
                      </div>
                    </div>

                    <div
                      tabIndex={0}
                      role="region"
                      aria-labelledby={headingId}
                      className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-border/80 bg-muted/25 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            <th scope="col" className="sticky top-0 bg-muted/40 px-2.5 py-1.5 w-[36%]">
                              Test/Parameter
                            </th>
                            <th scope="col" className="sticky top-0 bg-muted/40 px-2 py-1.5 w-[34%]">
                              Value
                            </th>
                            <th scope="col" className="sticky top-0 bg-muted/40 px-2.5 py-1.5 text-right w-[30%]">
                              Reference Range
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {panel.items.map((f) => {
                            const isAbnormal =
                              f.abnormalFlag === "high" ||
                              f.abnormalFlag === "low" ||
                              f.abnormalFlag === "abnormal";
                            const badge = abnormalBadgeText(f.abnormalFlag);
                            return (
                              <tr
                                key={f.key}
                                data-abnormal={isAbnormal ? "true" : "false"}
                                className={cn(
                                  "border-b border-border/50 last:border-b-0",
                                  isAbnormal && "bg-red-50/75 dark:bg-red-950/30",
                                )}
                              >
                                <th
                                  scope="row"
                                  className={cn(
                                    "px-2.5 py-1.5 text-left align-top font-medium",
                                    isAbnormal
                                      ? "font-semibold text-red-700 dark:text-red-400"
                                      : "text-foreground",
                                  )}
                                >
                                  {f.label}
                                </th>
                                <td
                                  className={cn(
                                    "px-2 py-1.5 align-top whitespace-pre-wrap tabular-nums",
                                    isAbnormal
                                      ? "font-semibold text-red-600 dark:text-red-400"
                                      : "text-foreground/90",
                                  )}
                                >
                                  <span>{f.value}</span>
                                  {badge && (
                                    <span
                                      aria-label={
                                        f.abnormalFlag === "high"
                                          ? "High"
                                          : f.abnormalFlag === "low"
                                            ? "Low"
                                            : "Abnormal"
                                      }
                                      className="ml-1 inline-flex items-center rounded bg-red-600/15 px-1 py-0 text-[10px] font-bold text-red-700 dark:bg-red-500/25 dark:text-red-300"
                                    >
                                      {badge}
                                    </span>
                                  )}
                                </td>
                                <td className="px-2.5 py-1.5 text-right align-top text-muted-foreground tabular-nums">
                                  {f.referenceRange ? f.referenceRange : "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                );
              })}

              {/* Invasive/advanced procedures held pending first-opinion baseline steps */}
              {heldForWorkup.length > 0 && (
                <div className="space-y-1.5">
                  {heldForWorkup.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-md border border-emerald-700/40 bg-emerald-50/90 dark:border-emerald-500/40 dark:bg-emerald-950/40 px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-200">
                          Held — check first-opinion steps first
                        </p>
                        {onReleaseHeldItem && (
                          <button
                            type="button"
                            onClick={() => onReleaseHeldItem(item.key)}
                            className="text-[10px] font-semibold underline text-emerald-900 dark:text-emerald-100 hover:opacity-80 shrink-0"
                          >
                            Release anyway
                          </button>
                        )}
                      </div>
                      <p className="text-xs font-medium text-emerald-950 dark:text-emerald-50 mt-0.5">
                        {item.label}
                      </p>
                      <p className="text-xs text-emerald-900/90 dark:text-emerald-100/90 mt-0.5">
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
