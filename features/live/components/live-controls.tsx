"use client";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Mic, MicOff, Send, SkipForward, PhoneOff, Volume2, VolumeX, Hand, Pause, Play, Clock, ChevronLeft, ChevronRight } from "lucide-react";
import type { LiveSessionStatus } from "../types";
import { StageAdvanceHint } from "./stage-advance-hint";
import { GuidanceArrow } from "./guidance-arrow";
import { PersonaButton } from "@/features/chat/components/PersonaButton";

import type { StageTimerMode } from "@/features/stages/utils/stageTimer";

export type LivePersonaRoleKey = string;

function getSwitchPersonaCallout(roleKey: LivePersonaRoleKey, label?: string): string {
  switch (roleKey) {
    case "veterinary-nurse":
      return "Click to talk to nurse";
    case "veterinarian":
      return "Click to talk to vet";
    case "owner":
      return "Click to talk to owner";
    case "lab-technician":
      return "Click to talk to lab tech";
    default: {
      const cleanLabel = (label ?? "").trim();
      return cleanLabel ? `Click to talk to ${cleanLabel}` : "Click to switch persona";
    }
  }
}

function getClickPersonaHintLabel(roleKey: LivePersonaRoleKey, label?: string): string {
  switch (roleKey) {
    case "veterinary-nurse":
      return "Click Nurse";
    case "owner":
      return "Click Owner";
    case "veterinarian":
      return "Click Vet";
    case "lab-technician":
      return "Click Lab Tech";
    default: {
      const cleanLabel = (label ?? "").trim();
      return cleanLabel ? `Click ${cleanLabel}` : "Click here";
    }
  }
}

function isRightSideAdditionalRole(roleKey: string): boolean {
  return (
    roleKey.startsWith("veterinary-nurse-") ||
    roleKey.startsWith("lab-technician-") ||
    roleKey === "veterinary-assistant" ||
    roleKey.startsWith("veterinary-assistant-")
  );
}

export type LivePersonaDef = {
  roleKey: LivePersonaRoleKey;
  label: string;
  portraitUrl?: string;
  fallbackText: string;
  isActive: boolean;
};

type LiveControlsProps = {
  status: LiveSessionStatus;
  isRecording: boolean;
  isSpeaking: boolean;
  isTextMode: boolean;
  textInput: string;
  canAdvance: boolean;
  isMuted: boolean;
  showAdvanceHint: boolean;
  elapsedTime?: string;
  stageSecondsLeft?: number;
  timerMode?: StageTimerMode;
  timerLabel?: string;
  isOvertime?: boolean;
  isTimeApproaching?: boolean;
  stageTimeReachedHint?: boolean;
  /** Overall continuous wall-clock session time (ticks even while paused or mic is off). */
  sessionElapsedText?: string;
  /** Optional planned total duration across all stages (e.g. "45:00"). */
  sessionTotalText?: string;
  personas: LivePersonaDef[];
  /** Optional persona role key to highlight with a prominent ~1-inch guidance arrow. */
  cuedPersonaRole?: LivePersonaRoleKey | null;
  onToggleMic: () => void;
  onSelectPersona: (roleKey: LivePersonaRoleKey) => void;
  onTextInputChange: (value: string) => void;
  onSendText: () => void;
  onAdvanceStage: () => void;
  onEndSession: () => void;
  onInterrupt?: () => void;
  isPaused?: boolean;
  /** Fraction of the stage countdown remaining, in [0, 1]. */
  stageProgress?: number;
  onTogglePause?: () => void;
  onToggleMute: () => void;
};

export function LiveControls({
  status,
  isRecording,
  isSpeaking,
  isTextMode,
  textInput,
  canAdvance,
  isMuted,
  showAdvanceHint,
  elapsedTime,
  stageSecondsLeft,
  timerMode = "countdown",
  timerLabel,
  isOvertime = false,
  isTimeApproaching = false,
  stageTimeReachedHint = false,
  sessionElapsedText,
  sessionTotalText,
  personas,
  cuedPersonaRole = null,
  onToggleMic,
  onSelectPersona,
  onTextInputChange,
  onSendText,
  onAdvanceStage,
  onEndSession,
  onToggleMute,
  isPaused,
  onTogglePause,
  stageProgress,
  onInterrupt,
}: LiveControlsProps) {
  const isConnected = status === "connected";
  const isConnecting = status === "connecting";
  const canSendText = isConnected && isTextMode && textInput.trim().length > 0;
  const isTimeLow =
    timerMode === "countdown" &&
    typeof stageSecondsLeft === "number" &&
    stageSecondsLeft > 0 &&
    stageSecondsLeft <= 20;
  const showTimerRing = timerMode !== "none";
  const owner = personas.find((persona) => persona.roleKey === "owner");
  const vet = personas.find((persona) => persona.roleKey === "veterinarian");
  const nurse = personas.find((persona) => persona.roleKey === "veterinary-nurse");
  const lab = personas.find((persona) => persona.roleKey === "lab-technician");
  const standardKeys = new Set(["owner", "veterinarian", "veterinary-nurse", "lab-technician"]);
  const leftPersonas: LivePersonaDef[] = [owner, vet].filter((p): p is LivePersonaDef => Boolean(p));
  const rightPersonas: LivePersonaDef[] = [nurse, lab].filter((p): p is LivePersonaDef => Boolean(p));

  const extraPersonas = personas.filter((persona) => !standardKeys.has(persona.roleKey));
  for (const extra of extraPersonas) {
    if (isRightSideAdditionalRole(extra.roleKey)) {
      rightPersonas.push(extra);
    } else if (leftPersonas.length <= rightPersonas.length + 1) {
      leftPersonas.push(extra);
    } else {
      rightPersonas.push(extra);
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-center gap-2 px-3 pb-2 pt-1 sm:px-4">
      {isTextMode && isConnected && (
        <div className="w-full max-w-xl rounded-lg border border-primary/25 bg-primary/5 p-2">
          <p className="mb-2 text-center text-xs text-muted-foreground">
            Prefer to write? Type your message below. To continue speaking, click the microphone again.
          </p>
          <div className="flex items-end gap-2">
            <textarea
              autoFocus
              value={textInput}
              onChange={(event) => onTextInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (canSendText) onSendText();
                }
              }}
              placeholder="Write your message..."
              rows={2}
              maxLength={2000}
              className="min-h-10 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Write a message"
            />
            <Button
              type="button"
              size="icon"
              onClick={onSendText}
              disabled={!canSendText}
              aria-label="Send written message"
              className="h-10 w-10 shrink-0 rounded-full"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Press Enter to send · Shift+Enter for a new line
          </p>
        </div>
      )}

      {/* Legacy-style persona switcher around the central microphone. */}
      <div className="flex w-full max-w-5xl flex-wrap items-center justify-center gap-2 sm:gap-4">
        {leftPersonas.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            {leftPersonas.map((persona) => {
              const isCued = Boolean(cuedPersonaRole && cuedPersonaRole === persona.roleKey && !persona.isActive);
              return (
                <div key={persona.roleKey} className="flex items-center gap-1.5 sm:gap-2">
                  {!persona.isActive && personas.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onSelectPersona(persona.roleKey)}
                      data-testid={`switch-callout-${persona.roleKey}`}
                      className={cn(
                        "hidden sm:inline-flex max-w-[180px] items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium shadow-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isCued
                          ? "border-red-500 bg-red-50 text-red-800 font-semibold hover:bg-red-100 dark:border-red-400 dark:bg-red-950/60 dark:text-red-100"
                          : "border-border bg-muted/70 text-muted-foreground hover:border-primary/50 hover:bg-primary/10 hover:text-foreground",
                      )}
                    >
                      <span className="truncate">{getSwitchPersonaCallout(persona.roleKey, persona.label)}</span>
                      <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </button>
                  )}
                  <div
                    className={cn(
                      "relative flex flex-col items-center",
                      isCued && "rounded-xl bg-red-50/70 p-1 ring-2 ring-red-600 ring-offset-2 dark:bg-red-950/30 dark:ring-red-400",
                    )}
                  >
                    {isCued && (
                      <div
                        role="status"
                        data-testid={`persona-guidance-arrow-${persona.roleKey}`}
                        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 flex -translate-x-1/2 flex-col items-center gap-1 motion-safe:animate-bounce"
                      >
                        <span className="whitespace-nowrap rounded-full border border-red-700/60 bg-red-600 px-3 py-1 text-xs font-semibold text-white shadow-md dark:border-red-300/60 dark:bg-red-500">
                          {getClickPersonaHintLabel(persona.roleKey, persona.label)}
                        </span>
                        <GuidanceArrow direction="down" tone="red" />
                      </div>
                    )}
                    <PersonaButton
                      roleKey={persona.roleKey}
                      label={persona.label}
                      portraitUrl={persona.portraitUrl}
                      fallbackText={persona.fallbackText}
                      isActive={persona.isActive}
                      onClick={() => onSelectPersona(persona.roleKey)}
                      testId={`live-persona-${persona.roleKey}`}
                      align="end"
                      compact
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex shrink-0 flex-col items-center gap-2">
          <button
            type="button"
            onClick={onToggleMic}
            disabled={!isConnected || isPaused}
            aria-label={isPaused ? "Session paused" : isRecording ? "Stop speaking and write instead" : "Use microphone to speak"}
            className={cn(
              "relative flex h-14 w-14 items-center justify-center rounded-full transition-all duration-300 sm:h-16 sm:w-16",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              "disabled:cursor-not-allowed disabled:opacity-40",
              isRecording
                ? "scale-105 bg-red-500 shadow-[0_0_24px_rgba(239,68,68,0.4)] hover:bg-red-600"
                : "bg-primary shadow-lg hover:bg-primary/90 hover:shadow-xl",
            )}
          >
            {isRecording ? <MicOff className="h-6 w-6 text-white sm:h-7 sm:w-7" /> : <Mic className="h-6 w-6 text-primary-foreground sm:h-7 sm:w-7" />}
            {isRecording && <span className="absolute inset-0 animate-ping rounded-full bg-red-400 opacity-30" />}
          </button>
          <p className="text-center text-xs text-muted-foreground">
            {isConnecting
              ? "Connecting..."
              : !isConnected
                ? "Disconnected"
                : isPaused
                  ? "Session paused"
                  : isRecording
                    ? "Tap mic to write"
                    : isTextMode
                      ? "Tap mic to speak"
                      : isSpeaking
                        ? "Speaking..."
                        : "Tap to speak"}
          </p>
        </div>

        {rightPersonas.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            {rightPersonas.map((persona) => {
              if (!persona) return null;
              const isCued = Boolean(cuedPersonaRole && cuedPersonaRole === persona.roleKey && !persona.isActive);
              return (
                <div key={persona.roleKey} className="flex items-center gap-1.5 sm:gap-2">
                  <div
                    className={cn(
                      "relative flex flex-col items-center",
                      isCued && "rounded-xl bg-red-50/70 p-1 ring-2 ring-red-600 ring-offset-2 dark:bg-red-950/30 dark:ring-red-400",
                    )}
                  >
                    {isCued && (
                      <div
                        role="status"
                        data-testid={`persona-guidance-arrow-${persona.roleKey}`}
                        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 flex -translate-x-1/2 flex-col items-center gap-1 motion-safe:animate-bounce"
                      >
                        <span className="whitespace-nowrap rounded-full border border-red-700/60 bg-red-600 px-3 py-1 text-xs font-semibold text-white shadow-md dark:border-red-300/60 dark:bg-red-500">
                          {getClickPersonaHintLabel(persona.roleKey, persona.label)}
                        </span>
                        <GuidanceArrow direction="down" tone="red" />
                      </div>
                    )}
                    <PersonaButton
                      roleKey={persona.roleKey}
                      label={persona.label}
                      portraitUrl={persona.portraitUrl}
                      fallbackText={persona.fallbackText}
                      isActive={persona.isActive}
                      onClick={() => onSelectPersona(persona.roleKey)}
                      testId={`live-persona-${persona.roleKey}`}
                      align="start"
                      compact
                    />
                  </div>
                  {!persona.isActive && personas.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onSelectPersona(persona.roleKey)}
                      data-testid={`switch-callout-${persona.roleKey}`}
                      className={cn(
                        "hidden sm:inline-flex max-w-[180px] items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium shadow-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isCued
                          ? "border-red-500 bg-red-50 text-red-800 font-semibold hover:bg-red-100 dark:border-red-400 dark:bg-red-950/60 dark:text-red-100"
                          : "border-border bg-muted/70 text-muted-foreground hover:border-primary/50 hover:bg-primary/10 hover:text-foreground",
                      )}
                    >
                      <ChevronLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{getSwitchPersonaCallout(persona.roleKey, persona.label)}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {isConnected && (
        <p className="text-center text-xs text-muted-foreground/80">
          You are talking to {personas.find((persona) => persona.isActive)?.label ?? "the current persona"} — click an avatar to switch.
        </p>
      )}

      {/* Secondary controls */}
      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
        {/* Pause with stage countdown ring: larger and always visible. The
            ring drains as the stage seconds are consumed. When <= 20s remain, a flashing red ring warns the user. */}
        {onTogglePause && (
          <div
            className={cn(
              "relative flex h-14 w-14 items-center justify-center rounded-full transition-all duration-300",
              isTimeLow && "ring-4 ring-red-500 ring-offset-2 ring-offset-background shadow-[0_0_15px_rgba(239,68,68,0.7)] animate-pulse",
            )}
          >
            {isTimeLow && (
              <span className="pointer-events-none absolute -inset-1 rounded-full border-2 border-red-500 animate-ping opacity-75" />
            )}
            {showTimerRing && (
              <svg viewBox="0 0 56 56" className="pointer-events-none absolute inset-0 h-14 w-14 -rotate-90" aria-hidden="true">
                <circle cx="28" cy="28" r="25" fill="none" strokeWidth="3" className="stroke-muted" />
                <circle
                  cx="28"
                  cy="28"
                  r="25"
                  fill="none"
                  strokeWidth={isTimeLow ? "4" : "3"}
                  strokeLinecap="round"
                  className={cn(
                    "transition-[stroke-dashoffset] duration-1000 ease-linear",
                    isTimeLow
                      ? "stroke-red-500 drop-shadow-[0_0_8px_rgba(239,68,68,0.9)] animate-pulse"
                      : timerMode === "suggested" && (isOvertime || isTimeApproaching)
                        ? "stroke-amber-500"
                        : timerMode === "suggested"
                          ? "stroke-sky-400"
                          : "stroke-emerald-700 dark:stroke-emerald-400",
                  )}
                  strokeDasharray={157.08}
                  strokeDashoffset={157.08 * (1 - (stageProgress ?? 1))}
                />
              </svg>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={onTogglePause}
              className={cn(
                "relative z-10 h-11 w-11 rounded-full",
                isPaused
                  ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : isTimeLow
                  ? "text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  : "text-muted-foreground hover:bg-muted",
              )}
              aria-label={isPaused ? "Resume session" : "Pause session"}
              title={isPaused ? "Resume" : "Pause"}
            >
              {isPaused ? <Play className="h-6 w-6" /> : <Pause className="h-6 w-6" />}
            </Button>
          </div>
        )}

        {/* Barge-in: cut the persona off mid-sentence */}
        {isSpeaking && onInterrupt && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onInterrupt}
            className="h-9 w-9 rounded-full text-amber-500 hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-950/20"
            aria-label="Interrupt the speaker"
            title="Interrupt"
          >
            <Hand className="h-5 w-5" />
          </Button>
        )}

        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleMute}
          disabled={!isConnected}
          className="h-9 w-9 rounded-full"
          aria-label={isMuted ? "Unmute avatar" : "Mute avatar"}
        >
          {isMuted ? (
            <VolumeX className="h-5 w-5 text-muted-foreground" />
          ) : (
            <Volume2 className="h-5 w-5" />
          )}
        </Button>

        {sessionElapsedText && (
          <span
            data-testid="session-wall-timer"
            title="Total case time (keeps counting during pauses and group discussion)"
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 py-1 text-xs tabular-nums text-muted-foreground"
          >
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>Session:</span>
            <strong className="font-semibold text-foreground">{sessionElapsedText}</strong>
            {sessionTotalText && <span className="text-muted-foreground">/ {sessionTotalText}</span>}
          </span>
        )}

        {timerMode !== "none" && elapsedTime && (timerMode === "suggested" || isConnected) && (
          timerMode === "suggested" ? (
            <span
              data-testid="suggested-stage-timer"
              title="Suggested countdown for the current stage (keeps counting during pauses and group discussion)"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs tabular-nums transition-colors duration-300",
                isOvertime
                  ? "border-amber-400/60 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium"
                  : isTimeApproaching
                    ? "border-amber-400/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-border bg-muted/40 text-muted-foreground",
              )}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>{timerLabel ?? "Suggested time remaining for this stage"}:</span>
              <strong className="font-semibold text-foreground">{elapsedTime}</strong>
            </span>
          ) : (
            <span
              className={cn(
                "text-xs tabular-nums transition-colors duration-300",
                isTimeLow
                  ? "text-red-500 font-bold animate-pulse scale-110 drop-shadow-[0_0_6px_rgba(239,68,68,0.8)]"
                  : "text-muted-foreground",
              )}
            >
              {elapsedTime}
            </span>
          )
        )}

        <div className="relative">
          {/* Next Stage is ALWAYS clickable — the case must never get stuck. */}
          <StageAdvanceHint visible={showAdvanceHint} />
          <Button
            variant="outline"
            size="sm"
            onClick={onAdvanceStage}
            className={cn(
              "gap-2 rounded-full px-4",
              "border-emerald-700/50 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900 dark:border-emerald-400/50 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/60",
              stageTimeReachedHint &&
                "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800 hover:text-white dark:border-emerald-400 dark:bg-emerald-600 dark:text-white dark:hover:bg-emerald-500 ring-2 ring-emerald-700/35 dark:ring-emerald-400/40",
              showAdvanceHint && "animate-pulse",
            )}
          >
            <SkipForward className="h-4 w-4" />
            Next Stage
          </Button>
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={onEndSession}
          className="h-9 w-9 rounded-full text-red-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/20"
          aria-label="End session"
        >
          <PhoneOff className="h-5 w-5" />
        </Button>
      </div>
    </div>
  );
}
