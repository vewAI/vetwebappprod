"use client";

import type { CSSProperties } from "react";
import { CheckCircle, Circle, ChevronLeft, Lightbulb, RotateCcw, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import type { Case } from "@/features/case-selection/models/case";
import type { Stage } from "@/features/stages/types";
import { getStudentGuidance } from "@/features/stages/services/studentGuidance";
import {
  computeAttemptLimitStatus,
  formatRemainingAttemptsBadge,
} from "@/features/attempts/utils/attemptLimit";
import {
  computeStageElapsedRatio,
  formatStageDurationBadge,
  formatStageTimerDisplay,
  getStagePacingMilestone,
  resolveStageDurationMinutes,
  type StageTimerMode,
} from "@/features/stages/utils/stageTimer";

type ProgressSidebarProps = {
  caseItem: Case;
  stages: Stage[];
  currentStageIndex: number;
  onStageSelect: (index: number) => void;
  guidedMode?: boolean;
  /** Live sessions: explicit "start over" action (creates a fresh attempt). */
  onRestartCase?: () => void;
  isRestarting?: boolean;
  /** Number of attempts used so far on this case (including current). */
  attemptsUsed?: number;
  /** Maximum attempts allowed (null/undefined = unlimited, e.g. educators/admins). */
  maxAttempts?: number | null;
  /** Whether feedback has already been generated for this case. */
  hasCompletedWithFeedback?: boolean;
  /** Live sessions: remaining seconds for the active stage (negative when in overtime). */
  stageSecondsLeft?: number;
  /** Live sessions: total configured/suggested seconds for the active stage. */
  stageDurationSeconds?: number;
  /** Live sessions: timer mode for the active stage. */
  stageTimerMode?: StageTimerMode;
  /** Live sessions: resolved durations in seconds per stage (matches `stages` index). */
  stageDurationsSeconds?: ReadonlyArray<number | null>;
  /** Live sessions: overall continuous wall-clock elapsed text (e.g. "12:34"). */
  sessionElapsedText?: string;
  /** Live sessions: planned total case time across all stages (e.g. "45:00"). */
  sessionTotalText?: string;
};

export function ProgressSidebar({
  caseItem,
  stages,
  currentStageIndex,
  onStageSelect,
  guidedMode,
  onRestartCase,
  isRestarting,
  attemptsUsed,
  maxAttempts,
  hasCompletedWithFeedback = false,
  stageSecondsLeft,
  stageDurationSeconds,
  stageTimerMode,
  stageDurationsSeconds,
  sessionElapsedText,
  sessionTotalText,
}: ProgressSidebarProps) {
  const currentStage = stages[currentStageIndex];
  const hasLiveActiveFill =
    typeof stageSecondsLeft === "number" &&
    typeof stageDurationSeconds === "number" &&
    stageDurationSeconds > 0 &&
    stageTimerMode !== undefined &&
    stageTimerMode !== "none";
  const activeElapsedRatio = hasLiveActiveFill
    ? computeStageElapsedRatio(stageSecondsLeft, stageDurationSeconds)
    : 0;
  const activeElapsedPercent = Math.round(activeElapsedRatio * 1000) / 10;
  const activeMilestone = hasLiveActiveFill
    ? getStagePacingMilestone(stageSecondsLeft, stageDurationSeconds)
    : "ok";
  const activeIsAmber =
    hasLiveActiveFill &&
    stageTimerMode === "suggested" &&
    (activeMilestone === "approaching" || activeMilestone === "elapsed");
  const activeIsUrgent =
    hasLiveActiveFill &&
    stageTimerMode === "countdown" &&
    stageSecondsLeft > 0 &&
    stageSecondsLeft <= 20;
  const activeTimerDisplay = hasLiveActiveFill
    ? formatStageTimerDisplay(stageSecondsLeft, stageTimerMode)
    : null;
  const completedCount = stages.filter((s) => s.completed).length;
  const attemptStatus = computeAttemptLimitStatus({
    attemptsUsed,
    maxAttempts,
    hasCompletedWithFeedback,
  });
  const remainingAttemptsLabel = formatRemainingAttemptsBadge(attemptStatus.attemptsRemaining);

  return (
    <div className="flex h-full flex-col border-r bg-muted/20">
      <div className="border-b p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Link href="/" className="flex-1">
            <Button variant="outline" size="sm" className="w-full">
              <ChevronLeft className="mr-2 h-4 w-4" />
              Back to Cases
            </Button>
          </Link>
        </div>
        {onRestartCase && (
          <div className="space-y-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={cn(
                "w-full justify-between gap-2",
                attemptStatus.isFinalAttempt &&
                  "border-amber-500/50 text-muted-foreground hover:bg-amber-50/70 dark:border-amber-400/40 dark:hover:bg-amber-950/30",
              )}
              onClick={onRestartCase}
              disabled={isRestarting}
              data-testid="sidebar-restart-case-btn"
            >
              <span className="inline-flex items-center">
                <RotateCcw className={cn("mr-2 h-4 w-4 shrink-0", isRestarting && "animate-spin")} />
                {isRestarting ? "Restarting…" : "Restart case"}
              </span>
              {remainingAttemptsLabel && !isRestarting && (
                <span
                  data-testid="sidebar-remaining-attempts"
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
                    attemptStatus.isFinalAttempt
                      ? "bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200"
                      : "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200",
                  )}
                >
                  {remainingAttemptsLabel}
                </span>
              )}
            </Button>
            {attemptStatus.isFinalAttempt && attemptStatus.maxAttempts !== null && (
              <p
                data-testid="sidebar-final-attempt-note"
                className="text-center text-[11px] font-medium text-amber-800 dark:text-amber-300"
              >
                Final attempt ({attemptStatus.attemptsUsed} of {attemptStatus.maxAttempts}) — no restarts left
              </p>
            )}
          </div>
        )}
        <div>
          <h2 className="text-lg font-semibold leading-tight">{caseItem.title}</h2>
          <div className="mt-1 text-sm text-muted-foreground">
            {caseItem.species} - {caseItem.category}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="mb-3 flex items-baseline justify-between gap-2 pr-3">
          <h3 className="text-sm font-medium">Case Progress</h3>
          {stages.some((stage, index) => {
            const override = stageDurationsSeconds?.[index];
            return (
              (typeof override === "number" && override > 0) ||
              resolveStageDurationMinutes(stage) !== null
            );
          }) && (
            <span
              data-testid="sidebar-suggested-duration-header"
              className="text-right text-[11px] font-medium leading-tight text-muted-foreground"
            >
              Suggested duration
            </span>
          )}
        </div>
        <div className="space-y-1.5">
          {stages.map((stage, index) => {
            const isCurrent = currentStageIndex === index;
            const isFuture = index > currentStageIndex;
            const isCompleted = Boolean(stage.completed) || index < currentStageIndex;
            const visibleLabel = isFuture ? "Upcoming Stage" : stage.title;
            const overrideSeconds = stageDurationsSeconds?.[index];
            const suggestedMinutes =
              typeof overrideSeconds === "number" && overrideSeconds > 0
                ? Math.round((overrideSeconds / 60) * 10) / 10
                : resolveStageDurationMinutes(stage);
            const durationBadge =
              suggestedMinutes !== null ? formatStageDurationBadge(suggestedMinutes) : null;
            const showTimedFill = isCurrent && hasLiveActiveFill;
            const trackColor = activeIsUrgent
              ? "rgb(239 68 68 / 0.20)"
              : activeIsAmber
                ? "rgb(245 158 11 / 0.22)"
                : "rgb(5 150 105 / 0.20)";
            const barColor = activeIsUrgent
              ? "rgb(220 38 38)"
              : activeIsAmber
                ? "rgb(217 119 6)"
                : "rgb(5 150 105)";
            const statusSubtext =
              showTimedFill && activeTimerDisplay
                ? activeTimerDisplay.isOvertime
                  ? `${activeTimerDisplay.text} over suggested time`
                  : `${activeTimerDisplay.text} remaining`
                : null;
            const progressAriaLabel = showTimedFill
              ? `${stage.title}: ${Math.round(activeElapsedRatio * 100)}% of ${durationBadge ?? "stage time"} elapsed${statusSubtext ? `, ${statusSubtext}` : ""}`
              : undefined;

            return (
              <button
                type="button"
                key={stage.id}
                onClick={() => onStageSelect(index)}
                aria-current={isCurrent ? "step" : undefined}
                data-testid={isCurrent ? "active-stage-progress-row" : `stage-progress-row-${index}`}
                className={cn(
                  "relative flex w-full items-start gap-2 overflow-hidden rounded-md px-3 py-2 text-left text-sm transition-colors",
                  showTimedFill && "pb-2.5",
                  showTimedFill
                    ? activeIsUrgent
                      ? "border-2 border-red-500/60 bg-red-50/90 text-foreground dark:bg-red-950/35"
                      : activeIsAmber
                        ? "border-2 border-amber-500/60 bg-amber-50/90 text-foreground dark:bg-amber-950/35"
                        : "border-2 border-emerald-600/55 bg-emerald-50/90 text-foreground dark:border-emerald-400/50 dark:bg-emerald-950/35"
                    : isCurrent
                      ? "bg-primary text-primary-foreground"
                      : isCompleted
                        ? "bg-emerald-500/10 text-foreground hover:bg-emerald-500/15 dark:bg-emerald-950/25"
                        : "hover:bg-muted",
                )}
              >
                {showTimedFill && (
                  <>
                    {/* Cross-browser full-height green fill sweeping left-to-right across the stage box */}
                    <span
                      data-testid="active-stage-fill-backdrop"
                      aria-hidden="true"
                      className={cn(
                        "pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-1000 ease-linear motion-reduce:transition-none",
                        activeIsUrgent
                          ? "bg-red-500/35 dark:bg-red-500/30"
                          : activeIsAmber
                            ? "bg-amber-500/35 dark:bg-amber-400/30"
                            : "bg-emerald-500/40 dark:bg-emerald-400/35",
                        activeElapsedPercent > 0 &&
                          activeElapsedPercent < 100 &&
                          (activeIsUrgent
                            ? "border-r-2 border-red-600/80"
                            : activeIsAmber
                              ? "border-r-2 border-amber-600/80"
                              : "border-r-2 border-emerald-600/80 dark:border-emerald-300/80"),
                      )}
                      style={{ width: `${activeElapsedPercent}%` }}
                    />
                    {/* Visible native <progress> track + fill along the bottom edge (accessible + clear at 0%) */}
                    <progress
                      data-testid="active-stage-time-fill"
                      className="stage-progress-bar pointer-events-none absolute bottom-0 left-0 right-0 h-1.5 w-full"
                      value={activeElapsedRatio}
                      max={1}
                      aria-label={progressAriaLabel}
                      style={
                        {
                          "--stage-progress-track": trackColor,
                          "--stage-progress-fill": barColor,
                        } as CSSProperties
                      }
                    />
                  </>
                )}

                {isCompleted ? (
                  <CheckCircle className="relative z-10 mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Circle
                    className={cn(
                      "relative z-10 mt-0.5 h-4 w-4 shrink-0",
                      showTimedFill &&
                        (activeIsUrgent
                          ? "text-red-600 dark:text-red-400"
                          : activeIsAmber
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-emerald-700 dark:text-emerald-300"),
                    )}
                  />
                )}

                <span className="relative z-10 flex min-w-0 flex-1 flex-col">
                  <span className="flex items-start justify-between gap-2">
                    <span className={cn("min-w-0 break-words leading-snug", isCurrent && "font-medium")}>
                      {visibleLabel}
                    </span>
                    {durationBadge && (
                      <span
                        data-testid={`stage-duration-badge-${index}`}
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums",
                          showTimedFill
                            ? activeIsAmber
                              ? "bg-amber-500/20 text-amber-800 dark:text-amber-200"
                              : "bg-emerald-600/15 text-emerald-900 dark:bg-emerald-400/20 dark:text-emerald-100"
                            : isCurrent
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {durationBadge}
                      </span>
                    )}
                  </span>
                  {statusSubtext && (
                    <span
                      className={cn(
                        "mt-0.5 text-[11px] leading-tight tabular-nums",
                        activeIsUrgent
                          ? "font-medium text-red-700 dark:text-red-300"
                          : activeIsAmber
                            ? "font-medium text-amber-800 dark:text-amber-200"
                            : "text-emerald-900/80 dark:text-emerald-100/85",
                      )}
                    >
                      {statusSubtext}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {guidedMode !== undefined && (
          <button
            onClick={() => {
              const next = !guidedMode;
              window.localStorage.setItem("guided-mode", String(next));
              window.dispatchEvent(new Event("guided-mode-change"));
            }}
            className={cn(
              "mt-4 flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
              guidedMode
                ? "bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/60"
                : "bg-muted text-muted-foreground hover:bg-muted/80",
            )}
          >
            <Lightbulb className={cn("h-4 w-4", guidedMode && "text-amber-600 dark:text-amber-400")} />
            <span>{guidedMode ? "Guided mode ON" : "Enable guided mode"}</span>
          </button>
        )}

        {/* Guided mode: concise stage tips right below the toggle */}
        {guidedMode && currentStage && (() => {
          const guidance = getStudentGuidance(currentStage);
          if (!guidance) return null;
          return (
            <div
              role="note"
              className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                {guidance.title}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-amber-900 dark:text-amber-100">
                {guidance.whatToDo}
              </p>
              <ul className="mt-2 space-y-1">
                {guidance.tips.slice(0, 3).map((tip) => (
                  <li key={tip} className="flex gap-1.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                    <span aria-hidden="true">·</span>
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
      </div>

      <div className="border-t p-4">
        <div className="text-sm text-muted-foreground">
          {sessionElapsedText && (
            <div
              data-testid="sidebar-session-timer"
              className="mb-2 flex items-center justify-between text-xs tabular-nums"
            >
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Session time
              </span>
              <span className="font-medium text-foreground">
                {sessionElapsedText}
                {sessionTotalText ? (
                  <span className="font-normal text-muted-foreground"> / {sessionTotalText}</span>
                ) : null}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span>Progress</span>
            <span>
              {completedCount}/{stages.length}
            </span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-all"
              style={{
                width: `${stages.length > 0 ? (completedCount / stages.length) * 100 : 0}%`,
              }}
            />
          </div>
          {process.env.NEXT_PUBLIC_COMMIT_SHA && (
            <p className="mt-2 text-[10px] text-muted-foreground">
              build {process.env.NEXT_PUBLIC_COMMIT_SHA.slice(0, 7)}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
