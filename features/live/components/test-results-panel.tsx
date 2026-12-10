"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ClipboardList, Maximize2, Minimize2, X } from "lucide-react";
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

const PANEL_SIZE_STORAGE_KEY = "vewai:result-panel-size";
const PANEL_TEXT_SCALE_STORAGE_KEY = "vewai:result-panel-text-scale";

const DEFAULT_PANEL_WIDTH = 576;
const MIN_PANEL_WIDTH = 340;
const MAX_PANEL_WIDTH = 1120;
const MIN_PANEL_HEIGHT = 240;
const MAX_PANEL_HEIGHT = 820;
const KEYBOARD_RESIZE_STEP = 32;

const TEXT_SCALE_STEPS = [
  { id: "sm", label: "100%", bodyRem: 0.75 },
  { id: "md", label: "115%", bodyRem: 0.875 },
  { id: "lg", label: "135%", bodyRem: 1.0 },
  { id: "xl", label: "150%", bodyRem: 1.125 },
] as const;

type PanelDimensions = {
  width: number;
  height: number | null;
};

type ResizeAxis = "both" | "width" | "height";

function clampPanelDimensions(dims: PanelDimensions): PanelDimensions {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const maxW = Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, vw - 24));
  const maxH = Math.max(MIN_PANEL_HEIGHT, Math.min(MAX_PANEL_HEIGHT, vh - 110));
  return {
    width: Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(dims.width, maxW))),
    height:
      dims.height === null
        ? null
        : Math.round(Math.max(MIN_PANEL_HEIGHT, Math.min(dims.height, maxH))),
  };
}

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
  const [panelDims, setPanelDims] = useState<PanelDimensions>({
    width: DEFAULT_PANEL_WIDTH,
    height: null,
  });
  const [isExpanded, setIsExpanded] = useState(false);
  const [textScaleIdx, setTextScaleIdx] = useState(0);
  const [isDraggingResize, setIsDraggingResize] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const prevCountRef = useRef(0);
  const prevNoticeCountRef = useRef(0);
  const glowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isResizingRef = useRef(false);
  const dragStartRef = useRef<{
    pointerId: number;
    axis: ResizeAxis;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);
  const idPrefix = useId();

  const announceStatus = useCallback((msg: string) => {
    setLiveAnnouncement(msg);
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    announceTimerRef.current = setTimeout(() => setLiveAnnouncement(""), 1200);
  }, []);

  // Hydrate persisted panel size and text-scale preferences safely on mount.
  useEffect(() => {
    try {
      const savedSize = window.localStorage.getItem(PANEL_SIZE_STORAGE_KEY);
      if (savedSize) {
        const parsed = JSON.parse(savedSize) as Partial<PanelDimensions>;
        if (typeof parsed.width === "number" && Number.isFinite(parsed.width)) {
          const parsedHeight =
            typeof parsed.height === "number" && Number.isFinite(parsed.height)
              ? parsed.height
              : null;
          setPanelDims(clampPanelDimensions({ width: parsed.width, height: parsedHeight }));
        }
      }
      const savedScale = window.localStorage.getItem(PANEL_TEXT_SCALE_STORAGE_KEY);
      if (savedScale !== null) {
        const idx = Number(savedScale);
        if (Number.isInteger(idx) && idx >= 0 && idx < TEXT_SCALE_STEPS.length) {
          setTextScaleIdx(idx);
        }
      }
    } catch {
      // Ignore storage failures (private browsing / restricted storage)
    }
  }, []);

  // Re-clamp panel dimensions whenever the viewport resizes.
  useEffect(() => {
    if (!isOpen) return;
    const onWindowResize = () => {
      setPanelDims((prev) => clampPanelDimensions(prev));
    };
    window.addEventListener("resize", onWindowResize);
    return () => window.removeEventListener("resize", onWindowResize);
  }, [isOpen]);

  const persistPanelDims = useCallback((next: PanelDimensions) => {
    try {
      window.localStorage.setItem(PANEL_SIZE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const updateTextScale = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(TEXT_SCALE_STEPS.length - 1, nextIdx));
      setTextScaleIdx(clamped);
      announceStatus(`Result Panel text size set to ${TEXT_SCALE_STEPS[clamped].label}`);
      try {
        window.localStorage.setItem(PANEL_TEXT_SCALE_STORAGE_KEY, String(clamped));
      } catch {
        // Ignore storage errors
      }
    },
    [announceStatus],
  );

  const handleToggleExpand = useCallback(() => {
    setIsExpanded((prev) => {
      const nextExpanded = !prev;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
      const vh = typeof window !== "undefined" ? window.innerHeight : 800;
      const nextDims = nextExpanded
        ? clampPanelDimensions({
            width: Math.min(960, Math.round(vw * 0.88)),
            height: Math.min(760, Math.round(vh * 0.78)),
          })
        : clampPanelDimensions({ width: DEFAULT_PANEL_WIDTH, height: null });
      setPanelDims(nextDims);
      persistPanelDims(nextDims);
      announceStatus(
        nextExpanded ? "Result Panel expanded" : "Result Panel restored to default size",
      );
      return nextExpanded;
    });
  }, [announceStatus, persistPanelDims]);

  const handleResizePointerDown = useCallback(
    (axis: ResizeAxis) => (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = popoverRef.current?.getBoundingClientRect();
      const startWidth = rect?.width ?? panelDims.width;
      const startHeight = rect?.height ?? panelDims.height ?? 420;
      isResizingRef.current = true;
      setIsDraggingResize(true);
      dragStartRef.current = {
        pointerId: event.pointerId,
        axis,
        startX: event.clientX,
        startY: event.clientY,
        startWidth,
        startHeight,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Fallback for environments without pointer capture (e.g. jsdom)
      }
    },
    [panelDims.height, panelDims.width],
  );

  const handleResizePointerMove = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    // Anchored bottom-right: dragging left widens, dragging up increases height.
    const deltaX = start.startX - event.clientX;
    const deltaY = start.startY - event.clientY;
    const nextWidth = start.axis === "height" ? start.startWidth : start.startWidth + deltaX;
    const nextHeight = start.axis === "width" ? start.startHeight : start.startHeight + deltaY;
    const clamped = clampPanelDimensions({ width: nextWidth, height: nextHeight });
    setPanelDims(clamped);
    setIsExpanded(false);
  }, []);

  const finishResizeDrag = useCallback(
    (event?: React.PointerEvent<HTMLElement>) => {
      const start = dragStartRef.current;
      if (!start) return;
      if (event && start.pointerId !== event.pointerId) return;
      dragStartRef.current = null;
      setIsDraggingResize(false);
      // Keep isResizingRef true briefly so the pointerup/click at the end of a drag
      // never triggers the outside-click dismiss handler.
      setTimeout(() => {
        isResizingRef.current = false;
      }, 0);
      setPanelDims((current) => {
        persistPanelDims(current);
        return current;
      });
    },
    [persistPanelDims],
  );

  const handleResizeKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (
        event.key !== "ArrowLeft" &&
        event.key !== "ArrowRight" &&
        event.key !== "ArrowUp" &&
        event.key !== "ArrowDown"
      ) {
        return;
      }
      event.preventDefault();
      const rect = popoverRef.current?.getBoundingClientRect();
      const curWidth = panelDims.width;
      const curHeight = panelDims.height ?? Math.round(rect?.height ?? 420);
      let nextWidth = curWidth;
      let nextHeight = curHeight;
      if (event.key === "ArrowLeft") nextWidth += KEYBOARD_RESIZE_STEP;
      if (event.key === "ArrowRight") nextWidth -= KEYBOARD_RESIZE_STEP;
      if (event.key === "ArrowUp") nextHeight += KEYBOARD_RESIZE_STEP;
      if (event.key === "ArrowDown") nextHeight -= KEYBOARD_RESIZE_STEP;
      const clamped = clampPanelDimensions({ width: nextWidth, height: nextHeight });
      setPanelDims(clamped);
      setIsExpanded(false);
      persistPanelDims(clamped);
      announceStatus(`Result Panel resized to ${clamped.width} by ${clamped.height} pixels`);
    },
    [announceStatus, panelDims.height, panelDims.width, persistPanelDims],
  );

  const totalNotices = notRecorded.length + heldForWorkup.length + blockedByStage.length;
  const activeTextScale = TEXT_SCALE_STEPS[textScaleIdx] ?? TEXT_SCALE_STEPS[0];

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
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: MouseEvent) => {
      if (isResizingRef.current) return;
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

      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      {isOpen && (
        <div
          ref={popoverRef}
          data-testid="result-panel-popover"
          data-text-scale={activeTextScale.id}
          style={{
            width: `${panelDims.width}px`,
            maxWidth: "94vw",
            ...(panelDims.height !== null
              ? { height: `${panelDims.height}px`, maxHeight: "86vh" }
              : { maxHeight: "74vh" }),
          }}
          className={cn(
            "absolute right-0 bottom-10 flex flex-col rounded-lg border bg-popover shadow-lg z-20 p-3 animate-in fade-in zoom-in-95 duration-150",
            isDraggingResize && "ring-2 ring-emerald-700/40 dark:ring-emerald-400/40",
          )}
        >
          {/* Dedicated resize handles (top-left corner + top & left edges, since panel opens up-left) */}
          <button
            type="button"
            data-testid="result-panel-resize-handle"
            aria-label="Resize Result Panel. Drag or use arrow keys to adjust size."
            title="Drag or use arrow keys to resize"
            onPointerDown={handleResizePointerDown("both")}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishResizeDrag}
            onPointerCancel={finishResizeDrag}
            onLostPointerCapture={() => finishResizeDrag()}
            onKeyDown={handleResizeKeyDown}
            style={{ WebkitUserSelect: "none" }}
            className="absolute -top-1 -left-1 z-30 flex h-5 w-5 cursor-nwse-resize touch-none select-none items-center justify-center rounded-tl-md text-muted-foreground/70 hover:text-emerald-700 dark:hover:text-emerald-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
          >
            <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
              <path
                d="M2 7L7 2M2 10L10 2"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <div
            aria-hidden="true"
            onPointerDown={handleResizePointerDown("width")}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishResizeDrag}
            onPointerCancel={finishResizeDrag}
            onLostPointerCapture={() => finishResizeDrag()}
            style={{ WebkitUserSelect: "none" }}
            className="absolute top-4 bottom-2 -left-1 z-20 w-2 cursor-ew-resize touch-none select-none"
          />
          <div
            aria-hidden="true"
            onPointerDown={handleResizePointerDown("height")}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishResizeDrag}
            onPointerCancel={finishResizeDrag}
            onLostPointerCapture={() => finishResizeDrag()}
            style={{ WebkitUserSelect: "none" }}
            className="absolute -top-1 left-4 right-4 z-20 h-2 cursor-ns-resize touch-none select-none"
          />

          <div className="flex shrink-0 items-center justify-between gap-2 mb-2 pl-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Result Panel
            </p>
            <div className="flex items-center gap-1">
              {/* Text size controls (rem-based proportional scaling) */}
              <div
                className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
                role="group"
                aria-label="Result Panel text size"
              >
                <button
                  type="button"
                  data-testid="result-panel-text-decrease"
                  onClick={() => updateTextScale(textScaleIdx - 1)}
                  disabled={textScaleIdx === 0}
                  aria-label="Decrease Result Panel text size"
                  title="Smaller text"
                  className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-foreground hover:bg-background disabled:opacity-40 disabled:pointer-events-none"
                >
                  A−
                </button>
                <button
                  type="button"
                  data-testid="result-panel-text-reset"
                  onClick={() => updateTextScale(0)}
                  aria-label={`Current text size ${activeTextScale.label}. Click to reset.`}
                  title="Reset text size to 100%"
                  className="px-1 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground hover:text-foreground"
                >
                  {activeTextScale.label}
                </button>
                <button
                  type="button"
                  data-testid="result-panel-text-increase"
                  onClick={() => updateTextScale(textScaleIdx + 1)}
                  disabled={textScaleIdx === TEXT_SCALE_STEPS.length - 1}
                  aria-label="Increase Result Panel text size"
                  title="Larger text"
                  className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-foreground hover:bg-background disabled:opacity-40 disabled:pointer-events-none"
                >
                  A+
                </button>
              </div>

              <Button
                variant="ghost"
                size="icon"
                data-testid="result-panel-expand-toggle"
                className="h-6 w-6 p-0"
                onClick={handleToggleExpand}
                aria-label={isExpanded ? "Restore default Result Panel size" : "Expand Result Panel"}
                title={isExpanded ? "Restore default size" : "Expand panel"}
              >
                {isExpanded ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </Button>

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
          </div>

          {sorted.length === 0 && totalNotices === 0 ? (
            <p
              style={{ fontSize: `${activeTextScale.bodyRem}rem`, lineHeight: 1.5 }}
              className="text-muted-foreground py-4 text-center"
            >
              Results appear here as written text once you request each test or
              exam value.
            </p>
          ) : (
            <div
              data-testid="result-panel-content"
              style={{ fontSize: `${activeTextScale.bodyRem}rem`, lineHeight: 1.45 }}
              className="min-h-0 flex-1 overflow-y-auto space-y-3 pr-0.5"
            >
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
                        className="text-[1em] font-semibold tracking-tight text-foreground"
                      >
                        {panel.title}
                      </h3>
                      <div className="flex items-center gap-1.5">
                        {panel.abnormalCount > 0 && (
                          <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[0.83em] font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                            {panel.abnormalCount} abnormal
                          </span>
                        )}
                        <span className="text-[0.83em] uppercase tracking-wide text-muted-foreground">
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
                      <table className="w-full border-collapse text-[1em]">
                        <thead>
                          <tr className="border-b border-border/80 bg-muted/25 text-left text-[0.83em] font-semibold uppercase tracking-wide text-muted-foreground">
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
                                      className="ml-1 inline-flex items-center rounded bg-red-600/15 px-1 py-0 text-[0.83em] font-bold text-red-700 dark:bg-red-500/25 dark:text-red-300"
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
                        <p className="text-[0.83em] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-200">
                          Held — check first-opinion steps first
                        </p>
                        {onReleaseHeldItem && (
                          <button
                            type="button"
                            onClick={() => onReleaseHeldItem(item.key)}
                            className="text-[0.83em] font-semibold underline text-emerald-900 dark:text-emerald-100 hover:opacity-80 shrink-0"
                          >
                            Release anyway
                          </button>
                        )}
                      </div>
                      <p className="text-[1em] font-medium text-emerald-950 dark:text-emerald-50 mt-0.5">
                        {item.label}
                      </p>
                      <p className="text-[1em] text-emerald-900/90 dark:text-emerald-100/90 mt-0.5">
                        {item.message}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Diagnostic requests blocked because the current stage only unlocks physical exam */}
              {blockedByStage.length > 0 && (
                <div className="rounded-md border border-slate-300/70 dark:border-slate-700 bg-muted/40 px-2.5 py-2">
                  <p className="text-[0.83em] font-semibold uppercase tracking-wide text-muted-foreground">
                    Available in a later diagnostic stage
                  </p>
                  <p className="text-[1em] text-muted-foreground mt-0.5">
                    {blockedByStage.join(" · ")} — advance stage or enable Labs &amp; diagnostics in Stage Manager.
                  </p>
                </div>
              )}

              {/* Explicitly requested parameters that have no entry in the case record */}
              {notRecorded.length > 0 && (
                <div className="rounded-md border border-dashed border-muted-foreground/40 bg-muted/30 px-2.5 py-2">
                  <p className="text-[0.83em] font-semibold uppercase tracking-wide text-muted-foreground">
                    Not recorded in case file
                  </p>
                  <p className="text-[1em] text-muted-foreground mt-0.5">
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
