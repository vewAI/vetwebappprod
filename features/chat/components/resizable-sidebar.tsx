"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const SIDEBAR_WIDTH_STORAGE_KEY = "vewai:progress-sidebar-width";
const DEFAULT_SIDEBAR_WIDTH = 320;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 560;
const MAX_VIEWPORT_FRACTION = 0.45;
const KEYBOARD_STEP = 24;

type ResizableSidebarProps = {
  children: ReactNode;
  className?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  storageKey?: string;
  label?: string;
};

function computeMaxSidebarWidth(maxCap: number, minWidth: number): number {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportBound = Math.floor(vw * MAX_VIEWPORT_FRACTION);
  return Math.max(minWidth, Math.min(maxCap, viewportBound));
}

function clampSidebarWidth(width: number, minWidth: number, maxCap: number): number {
  const effectiveMax = computeMaxSidebarWidth(maxCap, minWidth);
  return Math.round(Math.max(minWidth, Math.min(width, effectiveMax)));
}

export function ResizableSidebar({
  children,
  className,
  defaultWidth = DEFAULT_SIDEBAR_WIDTH,
  minWidth = MIN_SIDEBAR_WIDTH,
  maxWidth = MAX_SIDEBAR_WIDTH,
  storageKey = SIDEBAR_WIDTH_STORAGE_KEY,
  label = "Case progress sidebar",
}: ResizableSidebarProps) {
  const [width, setWidth] = useState<number>(defaultWidth);
  const [effectiveMax, setEffectiveMax] = useState<number>(maxWidth);
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
  } | null>(null);

  const persistWidth = useCallback(
    (nextWidth: number) => {
      try {
        window.localStorage?.setItem?.(storageKey, String(nextWidth));
      } catch {
        // Ignore storage failures (private browsing / restricted storage)
      }
    },
    [storageKey],
  );

  useEffect(() => {
    const nextMax = computeMaxSidebarWidth(maxWidth, minWidth);
    setEffectiveMax(nextMax);
    try {
      const saved = window.localStorage?.getItem?.(storageKey);
      if (saved !== null && saved !== undefined) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed > 0) {
          setWidth(clampSidebarWidth(parsed, minWidth, maxWidth));
          return;
        }
      }
    } catch {
      // Ignore storage failures
    }
    setWidth((prev) => clampSidebarWidth(prev, minWidth, maxWidth));
  }, [maxWidth, minWidth, storageKey]);

  useEffect(() => {
    const onResize = () => {
      setEffectiveMax(computeMaxSidebarWidth(maxWidth, minWidth));
      setWidth((prev) => clampSidebarWidth(prev, minWidth, maxWidth));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [maxWidth, minWidth]);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = containerRef.current?.getBoundingClientRect();
      const startWidth = rect && rect.width > 0 ? rect.width : width;
      setIsDragging(true);
      dragStartRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Fallback for environments without pointer capture (e.g. jsdom)
      }
    },
    [width],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const start = dragStartRef.current;
      if (!start || start.pointerId !== event.pointerId) return;
      const deltaX = event.clientX - start.startX;
      const nextWidth = clampSidebarWidth(start.startWidth + deltaX, minWidth, maxWidth);
      setWidth(nextWidth);
    },
    [maxWidth, minWidth],
  );

  const finishDrag = useCallback(
    (event?: React.PointerEvent<HTMLDivElement>) => {
      const start = dragStartRef.current;
      if (!start) return;
      if (event && start.pointerId !== event.pointerId) return;
      dragStartRef.current = null;
      setIsDragging(false);
      setWidth((current) => {
        persistWidth(current);
        return current;
      });
    },
    [persistWidth],
  );

  const handleDoubleClick = useCallback(() => {
    const reset = clampSidebarWidth(defaultWidth, minWidth, maxWidth);
    setWidth(reset);
    persistWidth(reset);
  }, [defaultWidth, maxWidth, minWidth, persistWidth]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home") {
        return;
      }
      event.preventDefault();
      setWidth((prev) => {
        const rawNext =
          event.key === "Home"
            ? defaultWidth
            : event.key === "ArrowRight"
              ? prev + KEYBOARD_STEP
              : prev - KEYBOARD_STEP;
        const clamped = clampSidebarWidth(rawNext, minWidth, maxWidth);
        persistWidth(clamped);
        return clamped;
      });
    },
    [defaultWidth, maxWidth, minWidth, persistWidth],
  );

  return (
    <div
      ref={containerRef}
      data-testid="progress-sidebar-shell"
      style={{
        width: `${width}px`,
        minWidth: `${minWidth}px`,
        maxWidth: `${Math.round(MAX_VIEWPORT_FRACTION * 100)}vw`,
      }}
      className={cn("relative h-full shrink-0", className)}
    >
      <div className="h-full w-full overflow-hidden">{children}</div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${label}. Drag left or right, use arrow keys, or double-click to reset.`}
        aria-valuemin={minWidth}
        aria-valuemax={effectiveMax}
        aria-valuenow={width}
        tabIndex={0}
        title="Drag left or right to resize sidebar (double-click to reset)"
        data-testid="progress-sidebar-resize-handle"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={() => finishDrag()}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
        style={{ WebkitUserSelect: "none" }}
        className={cn(
          "group absolute top-0 -right-1.5 bottom-0 z-20 flex w-3 cursor-col-resize touch-none select-none items-center justify-center focus:outline-none",
          isDragging && "bg-emerald-700/10 dark:bg-emerald-400/10",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "h-12 w-1 rounded-full transition-colors",
            isDragging
              ? "bg-emerald-700 dark:bg-emerald-400"
              : "bg-border/80 group-hover:bg-emerald-700/70 group-focus-visible:bg-emerald-700 dark:group-hover:bg-emerald-400/70 dark:group-focus-visible:bg-emerald-400",
          )}
        />
      </div>
    </div>
  );
}
