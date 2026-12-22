"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ClipboardList, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ResultMedia } from "@/features/cases/models/caseMedia";
import { ResultAttachments } from "./result-attachments";
import { INITIAL_VISIT, resultsForVisit, type ResultVisit } from "../utils/resultVisits";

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
  visitStart?: number;
  sourceKey?: string;
  category?: string;
  panelId?: string;
  panelTitle?: string;
  referenceRange?: string;
  abnormalFlag?: AbnormalFlag;
  simulated?: boolean;
  media?: ResultMedia[];
};

type TestResultsPanelProps = {
  findings: RevealedFinding[];
  visits?: readonly ResultVisit[];
  notRecorded?: string[];
  heldForWorkup?: HeldWorkupItem[];
  blockedByStage?: string[];
  onReleaseHeldItem?: (key: string) => void;
  defaultOpen?: boolean;
};

const DEFAULT_VISITS = [INITIAL_VISIT];

const LEGACY_PANEL_SIZE_STORAGE_KEY = "vewai:result-panel-size";
const PANEL_TEXT_SCALE_STORAGE_KEY = "vewai:result-panel-text-scale";

const DEFAULT_PANEL_WIDTH = 576;
const MIN_PANEL_WIDTH = 340;
const MIN_PANEL_HEIGHT = 240;
const KEYBOARD_RESIZE_STEP = 32;
const VIEWPORT_HORIZONTAL_MARGIN = 12;
const POPOVER_BOTTOM_OFFSET = 40; // Tailwind bottom-10 (2.5rem)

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

type ViewportBounds = {
  maxW: number;
  maxH: number;
  availLeft: number;
  availRight: number;
  hasMeasuredAnchor: boolean;
};

type ResizeAxis = "both" | "width" | "height";

function getAppHeaderHeightPx(): number {
  if (typeof window === "undefined" || typeof document === "undefined") return 0;
  const raw =
    document.documentElement.style.getPropertyValue("--app-header-height").trim() ||
    window.getComputedStyle(document.documentElement).getPropertyValue("--app-header-height").trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function measureViewportBounds(anchorEl?: HTMLElement | null): ViewportBounds {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const maxW = Math.max(MIN_PANEL_WIDTH, vw - VIEWPORT_HORIZONTAL_MARGIN * 2);

  const rect = anchorEl?.getBoundingClientRect();
  if (rect && (rect.width > 0 || rect.height > 0 || rect.top > 0 || rect.right > 0)) {
    const topSafe = Math.max(12, getAppHeaderHeightPx() + 8);
    const popoverBottom = rect.bottom - POPOVER_BOTTOM_OFFSET;
    const maxH = Math.max(MIN_PANEL_HEIGHT, Math.floor(popoverBottom - topSafe));
    const availLeft = Math.max(MIN_PANEL_WIDTH, Math.floor(rect.right - VIEWPORT_HORIZONTAL_MARGIN));
    const availRight = Math.max(0, Math.floor(vw - rect.right - VIEWPORT_HORIZONTAL_MARGIN));
    return { maxW, maxH, availLeft, availRight, hasMeasuredAnchor: true };
  }

  return {
    maxW,
    maxH: Math.max(MIN_PANEL_HEIGHT, vh - 96),
    availLeft: maxW,
    availRight: 0,
    hasMeasuredAnchor: false,
  };
}

function clampPanelDimensions(
  dims: PanelDimensions,
  anchorEl?: HTMLElement | null,
): PanelDimensions {
  const { maxW, maxH } = measureViewportBounds(anchorEl);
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
  visits = DEFAULT_VISITS,
  notRecorded = [],
  heldForWorkup = [],
  blockedByStage = [],
  onReleaseHeldItem,
  defaultOpen = false,
}: TestResultsPanelProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [glow, setGlow] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("all");
  const [panelDims, setPanelDims] = useState<PanelDimensions>({
    width: DEFAULT_PANEL_WIDTH,
    height: null,
  });
  const [viewportBounds, setViewportBounds] = useState<ViewportBounds | null>(null);
  const [textScaleIdx, setTextScaleIdx] = useState(0);
  const [isDraggingResize, setIsDraggingResize] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabPanelNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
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

  // Always start every case at the compact original default panel size (clear any
  // previously saved oversized dimensions), while keeping the user's text-scale preference.
  useEffect(() => {
    try {
      if (typeof window.localStorage?.removeItem === "function") {
        window.localStorage.removeItem(LEGACY_PANEL_SIZE_STORAGE_KEY);
      }
      const savedScale = window.localStorage?.getItem?.(PANEL_TEXT_SCALE_STORAGE_KEY) ?? null;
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

  // Re-measure available viewport space and re-clamp dimensions whenever opened or
  // when the viewport resizes so controls never clip behind the top header or screen edges.
  useEffect(() => {
    if (!isOpen) return;
    const syncViewportBounds = () => {
      setViewportBounds(measureViewportBounds(panelRef.current));
      setPanelDims((prev) => clampPanelDimensions(prev, panelRef.current));
    };
    syncViewportBounds();
    window.addEventListener("resize", syncViewportBounds);
    return () => window.removeEventListener("resize", syncViewportBounds);
  }, [isOpen]);

  const updateTextScale = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(TEXT_SCALE_STEPS.length - 1, nextIdx));
      setTextScaleIdx(clamped);
      announceStatus(`Result Panel text size set to ${TEXT_SCALE_STEPS[clamped].label}`);
      try {
        window.localStorage?.setItem?.(PANEL_TEXT_SCALE_STORAGE_KEY, String(clamped));
      } catch {
        // Ignore storage errors
      }
    },
    [announceStatus],
  );

  const handleResetSize = useCallback(() => {
    const defaultDims = clampPanelDimensions(
      { width: DEFAULT_PANEL_WIDTH, height: null },
      panelRef.current,
    );
    setPanelDims(defaultDims);
    announceStatus("Result Panel restored to original size");
  }, [announceStatus]);

  const handleResizePointerDown = useCallback(
    (axis: ResizeAxis) => (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = popoverRef.current?.getBoundingClientRect();
      const startWidth = rect && rect.width > 0 ? rect.width : panelDims.width;
      const startHeight =
        rect && rect.height > 0 ? rect.height : (panelDims.height ?? 360);
      setViewportBounds(measureViewportBounds(panelRef.current));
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
    const clamped = clampPanelDimensions(
      { width: nextWidth, height: nextHeight },
      panelRef.current,
    );
    setPanelDims(clamped);
  }, []);

  const finishResizeDrag = useCallback((event?: React.PointerEvent<HTMLElement>) => {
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
  }, []);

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
      const fallbackHeight = rect && rect.height > 0 ? Math.round(rect.height) : 420;
      let nextAnnounced: PanelDimensions | null = null;
      setPanelDims((prev) => {
        let nextWidth = prev.width;
        let nextHeight = prev.height ?? fallbackHeight;
        if (event.key === "ArrowLeft") nextWidth += KEYBOARD_RESIZE_STEP;
        if (event.key === "ArrowRight") nextWidth -= KEYBOARD_RESIZE_STEP;
        if (event.key === "ArrowUp") nextHeight += KEYBOARD_RESIZE_STEP;
        if (event.key === "ArrowDown") nextHeight -= KEYBOARD_RESIZE_STEP;
        const clamped = clampPanelDimensions(
          { width: nextWidth, height: nextHeight },
          panelRef.current,
        );
        nextAnnounced = clamped;
        return clamped;
      });
      if (nextAnnounced) {
        const dims = nextAnnounced as PanelDimensions;
        announceStatus(`Result Panel resized to ${dims.width} by ${dims.height} pixels`);
      }
    },
    [announceStatus],
  );

  const currentVisit = visits[visits.length - 1] ?? INITIAL_VISIT;
  // A manual selection is local to this encounter. Entering a new visit must never flash old values.
  const [visitChoice, setVisitChoice] = useState<{ during: number; selected: number } | null>(null);
  const setSelectedVisit = useCallback((selected: number) => {
    setVisitChoice({ during: currentVisit.start, selected });
  }, [currentVisit.start]);
  const selectedVisit = visitChoice?.during === currentVisit.start ? visitChoice.selected : currentVisit.start;
  const previousVisit = useRef(currentVisit.start);
  const visitBar = useRef<HTMLDivElement>(null);
  const activeVisit = visits.find(v => v.start === selectedVisit) ?? currentVisit;
  const isCurrentVisit = activeVisit.start === currentVisit.start;
  const visitFindings = useMemo(
    () => resultsForVisit(findings, visits, activeVisit.start),
    [findings, visits, activeVisit.start],
  );

  useEffect(() => {
    if (!isOpen) return;
    const selected = visitBar.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    selected?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [isOpen, activeVisit.start]);

  const totalNotices = notRecorded.length + heldForWorkup.length + blockedByStage.length;
  const activeTextScale = TEXT_SCALE_STEPS[textScaleIdx] ?? TEXT_SCALE_STEPS[0];

  // Auto-open and highlight the button whenever a new result or notice arrives.
  useEffect(() => {
    const hasNewFinding = findings.length > prevCountRef.current;
    const hasNewNotice = totalNotices > prevNoticeCountRef.current;
    if (hasNewFinding || hasNewNotice) {
      const incoming = hasNewFinding ? findings[findings.length - 1] : undefined;
      setSelectedVisit(incoming?.visitStart ?? currentVisit.start);
      setIsOpen(true);
      setGlow(true);
      if (glowTimerRef.current) clearTimeout(glowTimerRef.current);
      glowTimerRef.current = setTimeout(() => setGlow(false), 5000);
    }
    prevCountRef.current = findings.length;
    prevNoticeCountRef.current = totalNotices;
  }, [findings, totalNotices, currentVisit.start, setSelectedVisit]);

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
    () => [...visitFindings].sort((a, b) => a.revealedAt - b.revealedAt),
    [visitFindings],
  );
  const groupedPanels = useMemo(() => groupFindingsIntoPanels(sorted), [sorted]);

  // Seed seen panel IDs from initial render so static/resumed multi-panel views
  // start on "All", while newly arriving test sheets during a live consultation
  // automatically switch to that newly revealed Excel-style sheet tab.
  const prevPanelIdsRef = useRef<string[]>(groupedPanels.map((p) => p.id));
  useEffect(() => {
    const currentIds = groupedPanels.map((p) => p.id);
    if (previousVisit.current !== activeVisit.start || currentIds.length === 0) {
      previousVisit.current = activeVisit.start;
      prevPanelIdsRef.current = currentIds;
      setActiveTab("all");
      return;
    }
    const prevSet = new Set(prevPanelIdsRef.current);
    const newlyAdded = currentIds.filter((id) => !prevSet.has(id));
    prevPanelIdsRef.current = currentIds;

    if (newlyAdded.length > 0) {
      // Focus the first newly arrived test sheet immediately (e.g. FWEC, Haematology)
      setActiveTab(newlyAdded[0]);
      return;
    }

    setActiveTab((prev) => {
      if (prev === "all") return prev;
      return currentIds.includes(prev) ? prev : currentIds[0] ?? "all";
    });
  }, [activeVisit.start, groupedPanels]);

  const sheetTabs = useMemo(() => {
    if (groupedPanels.length === 0) return [];
    const perSheet = groupedPanels.map((panel) => ({
      id: panel.id,
      label: panel.tabLabel,
      fullTitle: panel.title,
      count: panel.items.length,
      abnormalCount: panel.abnormalCount,
    }));
    if (groupedPanels.length >= 2) {
      const totalAbnormal = groupedPanels.reduce((sum, p) => sum + p.abnormalCount, 0);
      return [
        {
          id: "all",
          label: "All",
          fullTitle: `All results (${groupedPanels.length} sheets)`,
          count: sorted.length,
          abnormalCount: totalAbnormal,
        },
        ...perSheet,
      ];
    }
    return perSheet;
  }, [groupedPanels, sorted.length]);

  const effectiveActiveTab = useMemo(() => {
    if (groupedPanels.length === 0) return "all";
    if (groupedPanels.length === 1) return groupedPanels[0].id;
    if (activeTab === "all") return "all";
    return groupedPanels.some((p) => p.id === activeTab) ? activeTab : "all";
  }, [activeTab, groupedPanels]);

  // Browser find-in-page support: when Cmd/Ctrl+F matches text inside a hidden="until-found"
  // sheet panel, switch automatically to that sheet tab.
  useEffect(() => {
    if (!isOpen) return;
    const cleanups: Array<() => void> = [];
    for (const panel of groupedPanels) {
      const node = tabPanelNodeMapRef.current.get(panel.id);
      if (!node) continue;
      const onBeforeMatch = () => setActiveTab(panel.id);
      node.addEventListener("beforematch", onBeforeMatch);
      cleanups.push(() => node.removeEventListener("beforematch", onBeforeMatch));
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [isOpen, groupedPanels]);

  const handleTabKeyDown = useCallback(
    (index: number, event: React.KeyboardEvent<HTMLButtonElement>) => {
      const total = sheetTabs.length;
      if (total <= 1) return;
      let nextIndex: number | null = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % total;
      else if (event.key === "ArrowLeft") nextIndex = (index - 1 + total) % total;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = total - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      const targetTab = sheetTabs[nextIndex];
      if (!targetTab) return;
      setActiveTab(targetTab.id);
      tabButtonRefs.current[nextIndex]?.focus();
    },
    [sheetTabs],
  );

  const isCustomSize =
    panelDims.height !== null ||
    panelDims.width !== DEFAULT_PANEL_WIDTH;

  const visitPanelProps = visits.length > 1 ? {
    id: `${idPrefix}-visit-results`,
    role: "tabpanel",
    "aria-labelledby": `${idPrefix}-visit-${activeVisit.start}`,
  } : {};

  const rightOffsetPx =
    viewportBounds?.hasMeasuredAnchor && panelDims.width > viewportBounds.availLeft
      ? -Math.min(viewportBounds.availRight, panelDims.width - viewportBounds.availLeft)
      : 0;

  return (
    <div className="relative" ref={panelRef}>
      <Button
        variant="ghost"
        onClick={() => {
          if (!isOpen) setSelectedVisit(currentVisit.start);
          setIsOpen(prev => !prev);
        }}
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
            maxWidth: "calc(100vw - 24px)",
            ...(rightOffsetPx !== 0 ? { right: `${rightOffsetPx}px` } : {}),
            ...(panelDims.height !== null
              ? {
                  height: `${panelDims.height}px`,
                  maxHeight: viewportBounds
                    ? `${viewportBounds.maxH}px`
                    : "calc(100dvh - 6rem)",
                }
              : {
                  maxHeight: viewportBounds?.hasMeasuredAnchor
                    ? `min(62vh, ${viewportBounds.maxH}px)`
                    : "62vh",
                }),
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

          {visits.length > 1 && (
            <div
              ref={visitBar}
              role="tablist"
              aria-label="Clinical visits"
              className="mb-2 flex shrink-0 gap-1 overflow-x-auto rounded-lg bg-muted p-1"
            >
              {visits.map((visit, index) => (
                <button
                  key={visit.start}
                  id={`${idPrefix}-visit-${visit.start}`}
                  role="tab"
                  type="button"
                  aria-selected={visit.start === activeVisit.start}
                  aria-controls={`${idPrefix}-visit-results`}
                  tabIndex={visit.start === activeVisit.start ? 0 : -1}
                  onClick={() => setSelectedVisit(visit.start)}
                  onKeyDown={event => {
                    const next = event.key === "ArrowRight" ? (index + 1) % visits.length
                      : event.key === "ArrowLeft" ? (index + visits.length - 1) % visits.length
                      : event.key === "Home" ? 0 : event.key === "End" ? visits.length - 1 : -1;
                    if (next < 0) return;
                    event.preventDefault();
                    setSelectedVisit(visits[next].start);
                    visitBar.current?.querySelectorAll("button")[next]?.focus();
                  }}
                  className={cn(
                    "grow shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold focus-visible:outline-offset-[-2px]",
                    visit.start === activeVisit.start
                      ? "bg-emerald-800 text-white shadow-sm dark:bg-emerald-300 dark:text-emerald-950"
                      : "text-muted-foreground hover:bg-background hover:text-foreground",
                  )}
                >
                  {visit.label}
                </button>
              ))}
            </div>
          )}

          {sorted.length === 0 && (!isCurrentVisit || totalNotices === 0) ? (
            <div {...visitPanelProps} className="flex min-h-0 flex-1 items-center justify-center py-4 text-center">
              <p
                style={{ fontSize: `${activeTextScale.bodyRem}rem`, lineHeight: 1.5 }}
                className="text-muted-foreground"
              >
                {isCurrentVisit
                  ? "Request a test or examination finding to see its results, images and videos here."
                  : "No results were released during this visit."}
              </p>
            </div>
          ) : (
            <div
              key={activeVisit.start}
              {...visitPanelProps}
              data-testid="result-panel-content"
              style={{ fontSize: `${activeTextScale.bodyRem}rem`, lineHeight: 1.45 }}
              className="min-h-0 flex-1 overflow-y-auto space-y-3 pr-0.5"
            >
                {/* Separated boxes in clinical order: Physical Examination -> Haematology -> Biochemistry -> each test in its own sheet */}
                {groupedPanels.map((panel) => {
                  const safeId = panel.id.replace(/[^a-z0-9_-]/gi, "_");
                  const headingId = `${idPrefix}-panel-${safeId}`;
                  const tabDomId = `${idPrefix}-tab-${effectiveActiveTab === "all" && groupedPanels.length >= 2 ? "all" : safeId}`;
                  const isPanelVisible =
                    effectiveActiveTab === "all" || effectiveActiveTab === panel.id;
                  return (
                    <div
                      key={panel.id}
                      role="tabpanel"
                      aria-labelledby={tabDomId}
                      data-panel-id={panel.id}
                      hidden={!isPanelVisible ? ("until-found" as unknown as boolean) : undefined}
                      ref={(node) => {
                        if (node) tabPanelNodeMapRef.current.set(panel.id, node);
                        else tabPanelNodeMapRef.current.delete(panel.id);
                      }}
                    >
                      <section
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
                          <table className="w-full table-auto border-collapse text-[1em]">
                            <thead>
                              <tr className="border-b border-border/80 bg-muted/25 text-[0.83em] font-semibold uppercase tracking-wide text-muted-foreground">
                                <th scope="col" className="sticky top-0 bg-muted/40 px-2.5 py-1.5 text-left">
                                  Test/Parameter
                                </th>
                                <th scope="col" className="sticky top-0 bg-muted/40 px-2.5 py-1.5 text-center whitespace-nowrap">
                                  Value
                                </th>
                                <th scope="col" className="sticky top-0 bg-muted/40 px-2.5 py-1.5 text-right whitespace-nowrap">
                                  Reference Range
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {panel.items.map((f) => {
                                if (f.media?.length) {
                                  if (!isPanelVisible) return null;
                                  return (
                                    <tr key={f.key} className="border-b border-border/50 last:border-b-0">
                                      <td colSpan={3} className="p-2">
                                        <ResultAttachments label={f.label} files={f.media} />
                                      </td>
                                    </tr>
                                  );
                                }
                                const isAbnormal =
                                  f.abnormalFlag === "high" ||
                                  f.abnormalFlag === "low" ||
                                  f.abnormalFlag === "abnormal";
                                const badge = abnormalBadgeText(f.abnormalFlag);
                                const keepValueSingleLine =
                                  !f.value.includes("\n") && f.value.trim().length <= 32;
                                const keepRefSingleLine =
                                  Boolean(f.referenceRange) &&
                                  !f.referenceRange!.includes("\n") &&
                                  f.referenceRange!.trim().length <= 32;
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
                                        "px-2.5 py-1.5 text-center align-top tabular-nums",
                                        keepValueSingleLine ? "whitespace-nowrap" : "whitespace-pre-wrap",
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
                                    <td
                                      className={cn(
                                        "px-2.5 py-1.5 text-right align-top text-muted-foreground tabular-nums",
                                        keepRefSingleLine ? "whitespace-nowrap" : "whitespace-normal",
                                      )}
                                    >
                                      {f.referenceRange ? f.referenceRange : "—"}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </div>
                  );
                })}

                {/* Invasive/advanced procedures held pending first-opinion baseline steps */}
                {isCurrentVisit && heldForWorkup.length > 0 && (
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
                {isCurrentVisit && blockedByStage.length > 0 && (
                  <div className="rounded-md border border-slate-300/70 dark:border-slate-700 bg-muted/40 px-2.5 py-2">
                    <p className="text-[0.83em] font-semibold uppercase tracking-wide text-muted-foreground">
                      Available in a later diagnostic stage
                    </p>
                    <p className="text-[1em] text-muted-foreground mt-0.5">
                      {blockedByStage.join(" · ")}
                    </p>
                  </div>
                )}

                {/* Explicitly requested parameters that have no entry in the case record */}
                {isCurrentVisit && notRecorded.length > 0 && (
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

          {/* Persistent bottom bar: Excel-style wrapping sheet tabs on the left + bottom-right Original size button */}
          <div
            data-testid="result-panel-footer"
            className="mt-2 -mx-3 -mb-3 flex shrink-0 items-end justify-between gap-2 rounded-b-lg border-t border-border bg-muted/40 px-2.5 py-1.5"
          >
            {sheetTabs.length > 0 ? (
              <div
                role="tablist"
                aria-label="Test result sheets"
                data-testid="result-panel-tabs"
                className="flex min-w-0 flex-1 flex-wrap items-stretch gap-1"
              >
                {sheetTabs.map((tab, index) => {
                  const safeTabId = tab.id.replace(/[^a-z0-9_-]/gi, "_");
                  const isSelected = effectiveActiveTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabButtonRefs.current[index] = el;
                      }}
                      id={`${idPrefix}-tab-${safeTabId}`}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      data-testid={`result-panel-tab-${tab.id}`}
                      title={tab.fullTitle}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(index, e)}
                      className={cn(
                        "relative inline-flex max-w-full items-center gap-1.5 rounded-b-md rounded-t-[2px] border px-2.5 py-1 text-[11px] leading-tight transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700",
                        "after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-[2.5px] after:rounded-t-[1px] after:content-['']",
                        isSelected
                          ? "border-border border-t-transparent bg-card font-semibold text-foreground shadow-2xs after:bg-emerald-700 dark:after:bg-emerald-400"
                          : "border-border/70 bg-muted/65 font-medium text-muted-foreground hover:bg-card/80 hover:text-foreground after:bg-transparent",
                      )}
                    >
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="self-center text-[10px] text-muted-foreground">
                Drag top-left corner to resize
              </span>
            )}

            <div className="ml-auto flex shrink-0 items-center gap-1.5 self-end">
              {/* Text size controls (rem-based proportional scaling) */}
              <div
                className="inline-flex items-center rounded-md border border-border bg-background/80 p-0.5 shadow-2xs"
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
                  className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-foreground hover:bg-muted disabled:opacity-40 disabled:pointer-events-none"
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
                  className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-foreground hover:bg-muted disabled:opacity-40 disabled:pointer-events-none"
                >
                  A+
                </button>
              </div>

              <Button
                type="button"
                variant="outline"
                size="icon"
                data-testid="result-panel-reset-size"
                className={cn(
                  "h-6 w-6 shrink-0 rounded p-0 shadow-2xs transition-colors",
                  isCustomSize
                    ? "border-emerald-700/50 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-400/50 dark:bg-emerald-950/60 dark:text-emerald-100 dark:hover:bg-emerald-900/60"
                    : "border-border/80 bg-background/80 text-muted-foreground hover:text-foreground",
                )}
                onClick={handleResetSize}
                aria-label="Reset Result Panel to original size"
                title="Reset to original size"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
