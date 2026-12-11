"use client";

/**
 * Adapted from TailAdmin React (MIT).
 * https://github.com/TailAdmin/free-react-tailwind-admin-dashboard
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Pure helper computing the vertical offset needed to keep a table's `<thead>`
 * frozen flush beneath the viewport top header when horizontal overflow forces
 * `overflow-x: auto` on the table wrapper (which would otherwise trap CSS
 * `position: sticky` inside the inner box instead of the page scrollport).
 */
export function computeStickyHeaderOffset(params: {
  tableTop: number;
  tableHeight: number;
  theadHeight: number;
  viewportTopOffset: number;
}): number {
  const { tableTop, tableHeight, theadHeight, viewportTopOffset } = params;
  if (
    !Number.isFinite(tableTop) ||
    !Number.isFinite(tableHeight) ||
    !Number.isFinite(theadHeight) ||
    !Number.isFinite(viewportTopOffset)
  ) {
    return 0;
  }
  if (theadHeight <= 0 || tableHeight <= theadHeight) return 0;
  const raw = viewportTopOffset - tableTop;
  if (raw <= 0) return 0;
  const maxOffset = Math.max(0, tableHeight - theadHeight);
  return Math.min(raw, maxOffset);
}

function readViewportHeaderOffset(el: HTMLElement | null): number {
  if (typeof window === "undefined") return 0;
  const candidates = [
    el ? getComputedStyle(el).getPropertyValue("--app-header-height").trim() : "",
    getComputedStyle(document.documentElement).getPropertyValue("--app-header-height").trim(),
    document.documentElement.style.getPropertyValue("--app-header-height").trim(),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Spreadsheet-style table wrapper that keeps the table's header row frozen at
 * the top of the screen while scrolling down the page and lets the whole page
 * scroll back up naturally when scrolling up.
 *
 * - When the table fits horizontally, uses `overflow-x: clip` (never `hidden`
 *   or `auto`) so native CSS `position: sticky` sticks directly to the page
 *   scrollport with zero scroll jank.
 * - When a wide table overflows horizontally (e.g. narrow screens or multi-column
 *   admin tables), enables keyboard-accessible `overflow-x: auto` AND keeps the
 *   real `<thead>` pinned vertically to the viewport so columns stay 100% aligned
 *   while scrolling horizontally or vertically.
 */
export function StickyTableContainer({
  children,
  footer,
  minWidthClassName,
  className,
  ariaLabel = "Scrollable data table",
}: {
  children: ReactNode;
  footer?: ReactNode;
  minWidthClassName?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);

  // Detect whether the inner table actually exceeds the card width so we only
  // activate `overflow-x: auto` when horizontal scrolling is genuinely needed.
  useEffect(() => {
    const card = cardRef.current;
    const inner = innerRef.current;
    if (!card || !inner) return;

    const measureOverflow = () => {
      const table = inner.querySelector("table");
      const contentWidth = Math.max(inner.scrollWidth, table?.scrollWidth ?? 0);
      const availableWidth = card.clientWidth;
      const overflowing = availableWidth > 0 && contentWidth > availableWidth + 1;
      setHasHorizontalOverflow((prev) => (prev === overflowing ? prev : overflowing));
    };

    measureOverflow();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measureOverflow);
      ro.observe(card);
      ro.observe(inner);
      const table = inner.querySelector("table");
      if (table) ro.observe(table);
    }
    window.addEventListener("resize", measureOverflow);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measureOverflow);
    };
  }, []);

  // Synchronize stuck styling (`data-stuck`) in BOTH modes, and apply exact
  // GPU-composited vertical pinning on `<thead>` whenever `overflow-x: auto` is active.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof window === "undefined") return;

    let rafId = 0;
    let scheduled = false;

    const syncHeaderPosition = () => {
      const table = card.querySelector<HTMLTableElement>('table[data-sticky-table="true"]');
      const thead = table?.querySelector<HTMLTableSectionElement>(
        'thead[data-sticky-table-header="true"]',
      );
      if (!table || !thead) return;

      const tableRect = table.getBoundingClientRect();
      const theadHeight = thead.getBoundingClientRect().height;
      const headerOffset = readViewportHeaderOffset(card);
      const offset = computeStickyHeaderOffset({
        tableTop: tableRect.top,
        tableHeight: tableRect.height,
        theadHeight,
        viewportTopOffset: headerOffset,
      });

      const isStuck = offset > 0.5;
      if (thead.dataset.stuck !== (isStuck ? "true" : "false")) {
        thead.dataset.stuck = isStuck ? "true" : "false";
      }

      const headerCells = Array.from(thead.querySelectorAll<HTMLTableCellElement>("th"));
      if (hasHorizontalOverflow) {
        const transformValue = isStuck ? `translate3d(0, ${Math.round(offset)}px, 0)` : "";
        for (const th of headerCells) {
          th.style.position = "relative";
          th.style.zIndex = "30";
          th.style.transform = transformValue;
        }
      } else {
        for (const th of headerCells) {
          th.style.position = "";
          th.style.zIndex = "";
          th.style.transform = "";
        }
      }
    };

    const scheduleSync = () => {
      if (scheduled) return;
      scheduled = true;
      rafId = window.requestAnimationFrame(() => {
        scheduled = false;
        rafId = 0;
        syncHeaderPosition();
      });
    };

    syncHeaderPosition();
    window.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("resize", scheduleSync, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(scheduleSync);
      ro.observe(card);
      const table = card.querySelector("table");
      if (table) ro.observe(table);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      ro?.disconnect();
      const thead = card.querySelector<HTMLTableSectionElement>(
        'thead[data-sticky-table-header="true"]',
      );
      if (thead) {
        for (const th of thead.querySelectorAll<HTMLTableCellElement>("th")) {
          th.style.position = "";
          th.style.zIndex = "";
          th.style.transform = "";
        }
        delete thead.dataset.stuck;
      }
    };
  }, [hasHorizontalOverflow]);

  return (
    <div
      ref={cardRef}
      data-sticky-table-container="true"
      data-sticky-mode={hasHorizontalOverflow ? "transform" : "native"}
      tabIndex={hasHorizontalOverflow ? 0 : undefined}
      role={hasHorizontalOverflow ? "region" : undefined}
      aria-label={hasHorizontalOverflow ? ariaLabel : undefined}
      style={{ overflowAnchor: "none" }}
      className={cn(
        "max-w-full rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]",
        hasHorizontalOverflow
          ? "overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          : "overflow-x-clip",
        className,
      )}
    >
      <div ref={innerRef} className={minWidthClassName}>
        {children}
      </div>
      {footer}
    </div>
  );
}

export function Table({
  children,
  className,
  stickyHeader = true,
}: {
  children: ReactNode;
  className?: string;
  stickyHeader?: boolean;
}) {
  return (
    <table
      data-sticky-table={stickyHeader ? "true" : undefined}
      className={cn("min-w-full", className)}
    >
      {children}
    </table>
  );
}

export function TableHeader({
  children,
  className,
  sticky = true,
}: {
  children: ReactNode;
  className?: string;
  sticky?: boolean;
}) {
  return (
    <thead
      data-sticky-table-header={sticky ? "true" : undefined}
      className={className}
    >
      {children}
    </thead>
  );
}

export function TableBody({ children, className }: { children: ReactNode; className?: string }) {
  return <tbody className={className}>{children}</tbody>;
}

export function TableRow({ children, className }: { children: ReactNode; className?: string }) {
  return <tr className={className}>{children}</tr>;
}

export function TableCell({
  children,
  isHeader = false,
  className,
  colSpan,
}: {
  children?: ReactNode;
  isHeader?: boolean;
  className?: string;
  colSpan?: number;
}) {
  const CellTag = isHeader ? "th" : "td";
  return (
    <CellTag className={className} colSpan={colSpan}>
      {children}
    </CellTag>
  );
}
