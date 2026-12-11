"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Bold,
  Download,
  Eraser,
  Italic,
  List,
  Maximize2,
  Minimize2,
  RotateCcw,
  Underline,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type NotepadProps = {
  isOpen: boolean;
  onClose: () => void;
  caseId?: string;
  attemptId?: string;
  /** Patient name from the case record (used for downloaded filename). */
  patientName?: string;
  /** Optional owner display name (surname used if patient has a single name). */
  ownerName?: string;
  /** Fallback case title when patientName is unset. */
  caseTitle?: string;
};

const NOTEPAD_SIZE_STORAGE_KEY = "vewai:notepad-size";
const NOTEPAD_TEXT_SCALE_STORAGE_KEY = "vewai:notepad-text-scale";

const DEFAULT_NOTEPAD_WIDTH = 448;
const DEFAULT_NOTEPAD_HEIGHT = 360;
const MIN_NOTEPAD_WIDTH = 320;
const MAX_NOTEPAD_WIDTH = 1040;
const MIN_NOTEPAD_HEIGHT = 260;
const MAX_NOTEPAD_HEIGHT = 820;
const KEYBOARD_RESIZE_STEP = 32;

const TEXT_SCALE_STEPS = [
  { id: "sm", label: "100%", bodyRem: 0.875 },
  { id: "md", label: "115%", bodyRem: 1.0 },
  { id: "lg", label: "135%", bodyRem: 1.15 },
  { id: "xl", label: "150%", bodyRem: 1.3 },
] as const;

const NOTE_TEXT_COLORS = [
  { id: "default", label: "Default text colour", hex: "" },
  { id: "emerald", label: "Green text", hex: "#047857" },
  { id: "red", label: "Red text", hex: "#dc2626" },
  { id: "blue", label: "Blue text", hex: "#2563eb" },
  { id: "amber", label: "Amber text", hex: "#b45309" },
  { id: "purple", label: "Purple text", hex: "#7c3aed" },
] as const;

const ALLOWED_HEX_COLORS = new Set<string>(
  NOTE_TEXT_COLORS.map((c) => c.hex.toLowerCase()).filter(Boolean),
);

type NotepadDimensions = {
  width: number;
  height: number;
};

type ResizeAxis = "both" | "width" | "height";

function clampNotepadDimensions(dims: NotepadDimensions): NotepadDimensions {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const maxW = Math.max(MIN_NOTEPAD_WIDTH, Math.min(MAX_NOTEPAD_WIDTH, vw - 24));
  const maxH = Math.max(MIN_NOTEPAD_HEIGHT, Math.min(MAX_NOTEPAD_HEIGHT, vh - 120));
  return {
    width: Math.round(Math.max(MIN_NOTEPAD_WIDTH, Math.min(dims.width, maxW))),
    height: Math.round(Math.max(MIN_NOTEPAD_HEIGHT, Math.min(dims.height, maxH))),
  };
}

function sanitizeFilenameToken(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 32);
}

/**
 * Builds the requested downloadable filename:
 * `vewai.<animalname>.<animallastname>.<YYYY-MM-DD>.<HH-MM>.txt`
 * (or `vewai.<animalname>.<YYYY-MM-DD>.<HH-MM>.txt` when no second/last name exists).
 */
export function buildClinicalNotesFilename(params: {
  patientName?: string;
  ownerName?: string;
  caseTitle?: string;
  now?: Date;
}): string {
  const now = params.now ?? new Date();
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const datePart = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const timePart = `${pad2(now.getHours())}-${pad2(now.getMinutes())}`;

  const patientWords = String(params.patientName ?? "")
    .trim()
    .split(/\s+/)
    .map(sanitizeFilenameToken)
    .filter(Boolean);

  let animalFirst = patientWords[0] ?? "";
  let animalLast = patientWords.length >= 2 ? patientWords[patientWords.length - 1] : "";

  if (animalFirst && !animalLast && params.ownerName) {
    const ownerWords = String(params.ownerName)
      .trim()
      .split(/\s+/)
      .map(sanitizeFilenameToken)
      .filter(Boolean);
    if (ownerWords.length >= 2) {
      animalLast = ownerWords[ownerWords.length - 1];
    }
  }

  if (!animalFirst && params.caseTitle) {
    const titleWords = String(params.caseTitle)
      .trim()
      .split(/\s+/)
      .map(sanitizeFilenameToken)
      .filter(Boolean);
    animalFirst = titleWords[0] ?? "";
    if (!animalLast && titleWords.length >= 2) {
      animalLast = titleWords[1];
    }
  }

  if (!animalFirst) {
    animalFirst = "patient";
  }

  const parts = ["vewai", animalFirst, ...(animalLast ? [animalLast] : []), datePart, timePart];
  return `${parts.join(".")}.txt`;
}

function normalizeSafeColor(rawColor: string): string | null {
  const trimmed = rawColor.trim().toLowerCase();
  if (!trimmed) return null;
  if (ALLOWED_HEX_COLORS.has(trimmed)) return trimmed;
  // Convert rgb(r, g, b) emitted by browser execCommand back to allowed hex
  const rgb = trimmed.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
  if (rgb) {
    const hex = `#${[rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0"))
      .join("")}`;
    if (ALLOWED_HEX_COLORS.has(hex)) return hex;
  }
  return null;
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Sanitizes rich clinical notes HTML to a strict formatting-only allowlist
 * (`b`, `strong`, `i`, `em`, `u`, `ul`, `ol`, `li`, `p`, `div`, `br`, and
 * `<span style="color:...">` limited to palette colours). Plain text stored by
 * earlier sessions is converted cleanly to safe HTML with line breaks preserved.
 */
export function sanitizeClinicalNotesHtml(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  if (!/[<>]/.test(raw)) {
    return escapeHtmlText(raw).replace(/\r?\n/g, "<br>");
  }

  if (typeof DOMParser === "undefined") {
    return escapeHtmlText(raw.replace(/<[^>]+>/g, ""));
  }

  const doc = new DOMParser().parseFromString(`<div>${raw}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return "";

  const ALLOWED_TAGS = new Set([
    "B",
    "STRONG",
    "I",
    "EM",
    "U",
    "UL",
    "OL",
    "LI",
    "P",
    "DIV",
    "BR",
    "SPAN",
    "FONT",
  ]);
  const DROP_SUBTREE_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG"]);

  const serializeNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtmlText(node.textContent ?? "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (DROP_SUBTREE_TAGS.has(tag)) return "";

    const childrenHtml = Array.from(el.childNodes).map(serializeNode).join("");

    if (!ALLOWED_TAGS.has(tag)) {
      return childrenHtml;
    }
    if (tag === "BR") return "<br>";

    if (tag === "FONT" || tag === "SPAN") {
      const colorRaw =
        (tag === "FONT" ? el.getAttribute("color") : null) ||
        el.style?.color ||
        "";
      const safeColor = normalizeSafeColor(colorRaw);
      if (safeColor) {
        return `<span style="color:${safeColor}">${childrenHtml}</span>`;
      }
      return childrenHtml;
    }

    const lowerTag = tag.toLowerCase();
    return `<${lowerTag}>${childrenHtml}</${lowerTag}>`;
  };

  return Array.from(root.childNodes).map(serializeNode).join("");
}

/**
 * Converts formatted clinical notes HTML into clean, readable plain text for `.txt` export.
 */
export function htmlToPlainTextNotes(html: string): string {
  if (!html || typeof html !== "string") return "";
  if (!/[<>]/.test(html)) return html.replace(/\r\n/g, "\n").trimEnd();

  if (typeof DOMParser === "undefined") {
    return html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|ul|ol)>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd();
  }

  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return "";

  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? "";
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (tag === "BR") return "\n";
    const inner = Array.from(el.childNodes).map(walk).join("");
    if (tag === "LI") {
      const clean = inner.replace(/^\n+|\n+$/g, "");
      return clean ? `- ${clean}\n` : "";
    }
    if (tag === "UL" || tag === "OL") {
      return `${inner.endsWith("\n") ? inner : `${inner}\n`}`;
    }
    if (tag === "P" || tag === "DIV") {
      return `${inner.endsWith("\n") ? inner : `${inner}\n`}`;
    }
    return inner;
  };

  return Array.from(root.childNodes)
    .map(walk)
    .join("")
    .replace(/\u00A0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

export function Notepad({
  isOpen,
  onClose,
  caseId,
  attemptId,
  patientName,
  ownerName,
  caseTitle,
}: NotepadProps) {
  const [notesHtml, setNotesHtml] = useState("");
  const [dims, setDims] = useState<NotepadDimensions>({
    width: DEFAULT_NOTEPAD_WIDTH,
    height: DEFAULT_NOTEPAD_HEIGHT,
  });
  const [isExpanded, setIsExpanded] = useState(false);
  const [textScaleIdx, setTextScaleIdx] = useState(0);
  const [isDraggingResize, setIsDraggingResize] = useState(false);
  const [activeFormats, setActiveFormats] = useState({
    bold: false,
    italic: false,
    underline: false,
    bulletList: false,
    color: "",
  });
  const [statusAnnouncement, setStatusAnnouncement] = useState("");

  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    axis: ResizeAxis;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);
  const editorId = useId();
  const storageKey = `osce-notes-${caseId || "nocase"}-${attemptId || "noattempt"}`;

  const announceStatus = useCallback((msg: string) => {
    setStatusAnnouncement(msg);
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    announceTimerRef.current = setTimeout(() => setStatusAnnouncement(""), 2200);
  }, []);

  // Load saved notes per case/attempt (compatible with plain text from older sessions)
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      const clean = saved ? sanitizeClinicalNotesHtml(saved) : "";
      setNotesHtml(clean);
      if (editorRef.current && editorRef.current.innerHTML !== clean) {
        editorRef.current.innerHTML = clean;
      }
    } catch {
      setNotesHtml("");
    }
  }, [storageKey]);

  // Sync DOM innerHTML when the overlay opens
  useEffect(() => {
    if (!isOpen || !editorRef.current) return;
    if (editorRef.current.innerHTML !== notesHtml) {
      editorRef.current.innerHTML = notesHtml;
    }
  }, [isOpen, notesHtml]);

  // Hydrate persisted window size & text scale safely on mount
  useEffect(() => {
    try {
      const savedSize = window.localStorage.getItem(NOTEPAD_SIZE_STORAGE_KEY);
      if (savedSize) {
        const parsed = JSON.parse(savedSize) as Partial<NotepadDimensions>;
        if (
          typeof parsed.width === "number" &&
          Number.isFinite(parsed.width) &&
          typeof parsed.height === "number" &&
          Number.isFinite(parsed.height)
        ) {
          setDims(clampNotepadDimensions({ width: parsed.width, height: parsed.height }));
        }
      }
      const savedScale = window.localStorage.getItem(NOTEPAD_TEXT_SCALE_STORAGE_KEY);
      if (savedScale !== null) {
        const idx = Number(savedScale);
        if (Number.isInteger(idx) && idx >= 0 && idx < TEXT_SCALE_STEPS.length) {
          setTextScaleIdx(idx);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Keep notepad dimensions clamped inside the visible viewport on open / resize
  useEffect(() => {
    if (!isOpen) return;
    const clampNow = () => setDims((prev) => clampNotepadDimensions(prev));
    clampNow();
    window.addEventListener("resize", clampNow);
    return () => window.removeEventListener("resize", clampNow);
  }, [isOpen]);

  // Roving tabindex fallback on the formatting toolbar when native `focusgroup` is unsupported
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!isOpen || !bar) return;
    if ("focusGroup" in HTMLElement.prototype) return;

    const getButtons = () =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));
    const items = getButtons();
    items.forEach((b, i) => {
      b.tabIndex = i === 0 ? 0 : -1;
    });

    const onFocusIn = (e: FocusEvent) => {
      const current = getButtons();
      const target = e.target as HTMLButtonElement | null;
      if (target && current.includes(target)) {
        current.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const current = getButtons();
      const idx = current.indexOf(document.activeElement as HTMLButtonElement);
      if (idx === -1) return;
      let nextIdx: number | null = null;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % current.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + current.length) % current.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = current.length - 1;
      if (nextIdx === null) return;
      e.preventDefault();
      current.forEach((b, i) => {
        b.tabIndex = i === nextIdx ? 0 : -1;
      });
      current[nextIdx]?.focus();
    };

    bar.addEventListener("focusin", onFocusIn);
    bar.addEventListener("keydown", onKeyDown);
    return () => {
      bar.removeEventListener("focusin", onFocusIn);
      bar.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    };
  }, []);

  const persistDims = useCallback((next: NotepadDimensions) => {
    try {
      window.localStorage.setItem(NOTEPAD_SIZE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const persistNotes = useCallback(
    (rawHtml: string) => {
      const clean = sanitizeClinicalNotesHtml(rawHtml);
      setNotesHtml(clean);
      try {
        window.localStorage.setItem(storageKey, clean);
      } catch {
        // Ignore storage errors
      }
    },
    [storageKey],
  );

  const syncFormatState = useCallback(() => {
    if (typeof document === "undefined" || typeof document.queryCommandState !== "function") return;
    try {
      const fore =
        typeof document.queryCommandValue === "function"
          ? normalizeSafeColor(String(document.queryCommandValue("foreColor") || "")) ?? ""
          : "";
      setActiveFormats({
        bold: Boolean(document.queryCommandState("bold")),
        italic: Boolean(document.queryCommandState("italic")),
        underline: Boolean(document.queryCommandState("underline")),
        bulletList: Boolean(document.queryCommandState("insertUnorderedList")),
        color: fore,
      });
    } catch {
      // queryCommandState may throw in non-browser test environments
    }
  }, []);

  const applyFormatCommand = useCallback(
    (command: string, value?: string, announcement?: string) => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      try {
        if (command === "foreColor" && !value) {
          document.execCommand("removeFormat", false);
        } else {
          document.execCommand(command, false, value);
        }
      } catch {
        // Ignore unsupported execCommand in synthetic environments
      }
      persistNotes(editor.innerHTML);
      syncFormatState();
      if (announcement) announceStatus(announcement);
    },
    [announceStatus, persistNotes, syncFormatState],
  );

  const updateTextScale = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(TEXT_SCALE_STEPS.length - 1, nextIdx));
      setTextScaleIdx(clamped);
      announceStatus(`Clinical Notes text size set to ${TEXT_SCALE_STEPS[clamped].label}`);
      try {
        window.localStorage.setItem(NOTEPAD_TEXT_SCALE_STORAGE_KEY, String(clamped));
      } catch {
        // Ignore storage errors
      }
    },
    [announceStatus],
  );

  const handleResetSize = useCallback(() => {
    const next = clampNotepadDimensions({
      width: DEFAULT_NOTEPAD_WIDTH,
      height: DEFAULT_NOTEPAD_HEIGHT,
    });
    setDims(next);
    setIsExpanded(false);
    persistDims(next);
    announceStatus("Clinical Notes restored to original size");
  }, [announceStatus, persistDims]);

  const handleToggleExpand = useCallback(() => {
    setIsExpanded((prev) => {
      const nextExpanded = !prev;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
      const vh = typeof window !== "undefined" ? window.innerHeight : 800;
      const nextDims = nextExpanded
        ? clampNotepadDimensions({
            width: Math.min(920, Math.round(vw * 0.85)),
            height: Math.min(720, Math.round(vh * 0.76)),
          })
        : clampNotepadDimensions({
            width: DEFAULT_NOTEPAD_WIDTH,
            height: DEFAULT_NOTEPAD_HEIGHT,
          });
      setDims(nextDims);
      persistDims(nextDims);
      announceStatus(
        nextExpanded ? "Clinical Notes expanded" : "Clinical Notes restored to original size",
      );
      return nextExpanded;
    });
  }, [announceStatus, persistDims]);

  const handleResizePointerDown = useCallback(
    (axis: ResizeAxis) => (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = containerRef.current?.getBoundingClientRect();
      setIsDraggingResize(true);
      dragStartRef.current = {
        pointerId: event.pointerId,
        axis,
        startX: event.clientX,
        startY: event.clientY,
        startWidth: rect?.width ?? dims.width,
        startHeight: rect?.height ?? dims.height,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Fallback for environments without pointer capture
      }
    },
    [dims.height, dims.width],
  );

  const handleResizePointerMove = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    // Anchored bottom-right: dragging left widens, dragging up increases height.
    const deltaX = start.startX - event.clientX;
    const deltaY = start.startY - event.clientY;
    const nextWidth = start.axis === "height" ? start.startWidth : start.startWidth + deltaX;
    const nextHeight = start.axis === "width" ? start.startHeight : start.startHeight + deltaY;
    const clamped = clampNotepadDimensions({ width: nextWidth, height: nextHeight });
    setDims(clamped);
    setIsExpanded(false);
  }, []);

  const finishResizeDrag = useCallback(
    (event?: React.PointerEvent<HTMLElement>) => {
      const start = dragStartRef.current;
      if (!start) return;
      if (event && start.pointerId !== event.pointerId) return;
      dragStartRef.current = null;
      setIsDraggingResize(false);
      setDims((current) => {
        persistDims(current);
        return current;
      });
    },
    [persistDims],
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
      const key = event.key;
      setIsExpanded(false);
      setDims((prev) => {
        let nextWidth = prev.width;
        let nextHeight = prev.height;
        if (key === "ArrowLeft") nextWidth += KEYBOARD_RESIZE_STEP;
        if (key === "ArrowRight") nextWidth -= KEYBOARD_RESIZE_STEP;
        if (key === "ArrowUp") nextHeight += KEYBOARD_RESIZE_STEP;
        if (key === "ArrowDown") nextHeight -= KEYBOARD_RESIZE_STEP;
        const clamped = clampNotepadDimensions({ width: nextWidth, height: nextHeight });
        persistDims(clamped);
        announceStatus(`Clinical Notes resized to ${clamped.width} by ${clamped.height} pixels`);
        return clamped;
      });
    },
    [announceStatus, persistDims],
  );

  const handleDownloadNotes = useCallback(() => {
    const htmlNow = editorRef.current ? editorRef.current.innerHTML : notesHtml;
    const plain = htmlToPlainTextNotes(htmlNow);
    const filename = buildClinicalNotesFilename({
      patientName,
      ownerName,
      caseTitle,
    });
    const blob = new Blob([plain], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    announceStatus(`Downloaded ${filename}`);
  }, [announceStatus, caseTitle, notesHtml, ownerName, patientName]);

  if (!isOpen) return null;

  const activeTextScale = TEXT_SCALE_STEPS[textScaleIdx] ?? TEXT_SCALE_STEPS[0];

  return (
    <div
      ref={containerRef}
      data-testid="notepad-panel"
      data-text-scale={activeTextScale.id}
      style={{
        width: `${dims.width}px`,
        height: `${dims.height}px`,
        maxWidth: "94vw",
        maxHeight: "84vh",
      }}
      className={cn(
        "fixed bottom-[80px] right-4 z-50 flex flex-col rounded-lg border bg-background shadow-lg",
        isDraggingResize && "ring-2 ring-emerald-700/40 dark:ring-emerald-400/40",
      )}
    >
      {/* Dedicated resize handles (top-left corner + left & top edges, anchored bottom-right) */}
      <button
        type="button"
        data-testid="notepad-resize-handle"
        aria-label="Resize Clinical Notes. Drag or use arrow keys to adjust size."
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

      {/* Header bar: title + text scale + Reset size + Expand + Download + Close */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b px-3 py-2 pl-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Clinical Notes
        </h3>
        <div className="flex items-center gap-1">
          <div
            className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
            role="group"
            aria-label="Clinical Notes text size"
          >
            <button
              type="button"
              data-testid="notepad-text-decrease"
              onClick={() => updateTextScale(textScaleIdx - 1)}
              disabled={textScaleIdx === 0}
              aria-label="Decrease Clinical Notes text size"
              title="Smaller text"
              className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-foreground hover:bg-background disabled:opacity-40 disabled:pointer-events-none"
            >
              A−
            </button>
            <button
              type="button"
              data-testid="notepad-text-reset"
              onClick={() => updateTextScale(0)}
              aria-label={`Current text size ${activeTextScale.label}. Click to reset.`}
              title="Reset text size to 100%"
              className="px-1 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground hover:text-foreground"
            >
              {activeTextScale.label}
            </button>
            <button
              type="button"
              data-testid="notepad-text-increase"
              onClick={() => updateTextScale(textScaleIdx + 1)}
              disabled={textScaleIdx === TEXT_SCALE_STEPS.length - 1}
              aria-label="Increase Clinical Notes text size"
              title="Larger text"
              className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-foreground hover:bg-background disabled:opacity-40 disabled:pointer-events-none"
            >
              A+
            </button>
          </div>

          <Button
            variant="ghost"
            size="sm"
            data-testid="notepad-reset-size"
            className="h-6 gap-1 px-1.5 text-[10px] font-medium text-muted-foreground hover:text-foreground"
            onClick={handleResetSize}
            aria-label="Reset Clinical Notes to original size"
            title="Reset to original size"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset</span>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            data-testid="notepad-expand-toggle"
            className="h-6 w-6 p-0"
            onClick={handleToggleExpand}
            aria-label={isExpanded ? "Restore original Clinical Notes size" : "Expand Clinical Notes"}
            title={isExpanded ? "Restore original size" : "Expand window"}
          >
            {isExpanded ? (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 p-0"
            onClick={onClose}
            aria-label="Close Clinical Notes"
            title="Close"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Formatting toolbar (single tab stop with arrow-key roving focus per WAI-ARIA toolbar pattern) */}
      <div className="shrink-0 border-b bg-muted/25 px-3 py-1.5">
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label="Clinical notes formatting"
          aria-controls={editorId}
          data-testid="notepad-formatting-toolbar"
          {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
          className="flex flex-wrap items-center gap-1"
        >
          <div role="group" aria-label="Text style" className="inline-flex items-center gap-0.5">
            <button
              type="button"
              aria-label="Bold"
              title="Bold (Ctrl/Cmd+B)"
              aria-pressed={activeFormats.bold}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyFormatCommand("bold")}
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent px-1 text-foreground hover:bg-muted aria-pressed:border-emerald-700/40 aria-pressed:bg-emerald-700/15 aria-pressed:text-emerald-800 dark:aria-pressed:text-emerald-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              <Bold className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Italic"
              title="Italic (Ctrl/Cmd+I)"
              aria-pressed={activeFormats.italic}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyFormatCommand("italic")}
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent px-1 text-foreground hover:bg-muted aria-pressed:border-emerald-700/40 aria-pressed:bg-emerald-700/15 aria-pressed:text-emerald-800 dark:aria-pressed:text-emerald-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              <Italic className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Underline"
              title="Underline (Ctrl/Cmd+U)"
              aria-pressed={activeFormats.underline}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyFormatCommand("underline")}
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent px-1 text-foreground hover:bg-muted aria-pressed:border-emerald-700/40 aria-pressed:bg-emerald-700/15 aria-pressed:text-emerald-800 dark:aria-pressed:text-emerald-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              <Underline className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Bullet list"
              title="Bullet list"
              aria-pressed={activeFormats.bulletList}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyFormatCommand("insertUnorderedList")}
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent px-1 text-foreground hover:bg-muted aria-pressed:border-emerald-700/40 aria-pressed:bg-emerald-700/15 aria-pressed:text-emerald-800 dark:aria-pressed:text-emerald-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <span
            role="separator"
            aria-orientation="vertical"
            className="mx-1 h-4 border-l border-border"
          />

          <div role="group" aria-label="Text colour" className="inline-flex items-center gap-1">
            {NOTE_TEXT_COLORS.map((swatch) => {
              const isSelected = activeFormats.color === swatch.hex;
              return (
                <button
                  key={swatch.id}
                  type="button"
                  aria-label={swatch.label}
                  title={swatch.label}
                  aria-pressed={isSelected}
                  data-testid={`notepad-color-${swatch.id}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyFormatCommand("foreColor", swatch.hex)}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent p-1 hover:bg-muted aria-pressed:border-foreground/50 aria-pressed:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-3.5 w-3.5 rounded-full border border-border/80",
                      !swatch.hex && "bg-foreground",
                    )}
                    style={swatch.hex ? { backgroundColor: swatch.hex } : undefined}
                  />
                </button>
              );
            })}
          </div>

          <span
            role="separator"
            aria-orientation="vertical"
            className="mx-1 h-4 border-l border-border"
          />

          <button
            type="button"
            aria-label="Clear formatting"
            title="Clear formatting"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand("removeFormat", undefined, "Formatting cleared")}
            className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent px-1 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
          >
            <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-1 text-[11px] text-muted-foreground">
          Select text to apply bold, italic, underline, bullets, or font colour.
        </p>
      </div>

      {/* Editable clinical notes area */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div
          id={editorId}
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-label="Clinical notes editor"
          data-testid="notepad-editor"
          contentEditable
          suppressContentEditableWarning
          onInput={(e) => persistNotes(e.currentTarget.innerHTML)}
          onKeyUp={syncFormatState}
          onMouseUp={syncFormatState}
          onFocus={syncFormatState}
          data-placeholder="Take notes during your examination..."
          style={{ fontSize: `${activeTextScale.bodyRem}rem`, lineHeight: 1.5 }}
          className="min-h-full w-full rounded-md border border-input bg-background px-3 py-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]"
        />
      </div>

      {/* Footer: autosave status + Download .txt button */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-2">
        <p className="truncate text-[11px] text-muted-foreground">
          Saved per case &amp; attempt
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="notepad-download"
          onClick={handleDownloadNotes}
          className="h-7 gap-1.5 px-2.5 text-xs"
          title="Download clinical notes as a text file"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Download (.txt)</span>
        </Button>
      </div>

      <p role="status" className="sr-only">
        {statusAnnouncement}
      </p>
    </div>
  );
}
