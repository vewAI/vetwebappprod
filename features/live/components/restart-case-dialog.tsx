"use client";

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getRestartConfirmationCopy } from "@/features/attempts/utils/attemptLimit";

export type RestartCaseDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  attemptsUsed?: number | null;
  maxAttempts?: number | null;
  hasCompletedWithFeedback?: boolean;
  isRestarting?: boolean;
  onConfirmRestart: () => void;
};

export function RestartCaseDialog({
  open,
  onOpenChange,
  attemptsUsed,
  maxAttempts,
  hasCompletedWithFeedback = false,
  isRestarting = false,
  onConfirmRestart,
}: RestartCaseDialogProps) {
  const copy = getRestartConfirmationCopy({
    attemptsUsed,
    maxAttempts,
    hasCompletedWithFeedback,
  });

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !isRestarting && onOpenChange(nextOpen)}>
      <DialogContent className="max-w-md" data-testid="restart-case-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle
              className={copy.canConfirm ? "h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" : "h-5 w-5 shrink-0 text-red-600 dark:text-red-400"}
              aria-hidden="true"
            />
            <span>{copy.title}</span>
          </DialogTitle>
          <DialogDescription className="pt-1 text-sm leading-relaxed text-foreground">
            {copy.message}
          </DialogDescription>
        </DialogHeader>

        {copy.warning && (
          <div
            role="alert"
            data-testid="restart-case-warning"
            className={
              copy.canConfirm
                ? "rounded-md border border-amber-500/50 bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-950 dark:border-amber-400/50 dark:bg-amber-950/40 dark:text-amber-100"
                : "rounded-md border border-red-500/40 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-900 dark:border-red-400/40 dark:bg-red-950/40 dark:text-red-100"
            }
          >
            {copy.warning}
          </div>
        )}

        <DialogFooter className="gap-2 pt-2 sm:gap-2">
          <Button
            type="button"
            variant={copy.canConfirm ? "outline" : "default"}
            onClick={() => onOpenChange(false)}
            disabled={isRestarting}
          >
            {copy.cancelLabel}
          </Button>
          {copy.canConfirm && copy.confirmLabel && (
            <Button
              type="button"
              variant="destructive"
              onClick={onConfirmRestart}
              disabled={isRestarting}
              data-testid="confirm-restart-case-btn"
            >
              <RotateCcw className={isRestarting ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"} />
              {isRestarting ? "Restarting…" : copy.confirmLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
