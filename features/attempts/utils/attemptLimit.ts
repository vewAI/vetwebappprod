export const DEFAULT_STUDENT_MAX_ATTEMPTS_PER_CASE = 2;

const FEEDBACK_UNAVAILABLE_MARKERS = [
  "automated detailed feedback is currently unavailable",
  "unable to generate feedback at this time",
  "session ended with no recorded interaction",
];

export function isAttemptLimitExemptRole(role?: string | null): boolean {
  return role === "admin" || role === "professor";
}

export function resolveEffectiveMaxAttempts(params: {
  role?: string | null;
  sessionAttemptLimit?: number | null;
}): number | null {
  if (isAttemptLimitExemptRole(params.role)) {
    return null;
  }
  if (
    typeof params.sessionAttemptLimit === "number" &&
    Number.isInteger(params.sessionAttemptLimit) &&
    params.sessionAttemptLimit > 0
  ) {
    return params.sessionAttemptLimit;
  }
  return DEFAULT_STUDENT_MAX_ATTEMPTS_PER_CASE;
}

/**
 * Returns true when an attempt has genuinely generated student feedback
 * (excluding transient upstream-error or empty-session placeholder text).
 */
export function hasGeneratedAttemptFeedback(
  row: { overall_feedback?: unknown; overallFeedback?: unknown } | null | undefined,
): boolean {
  if (!row) return false;
  const raw =
    typeof row.overall_feedback === "string"
      ? row.overall_feedback
      : typeof row.overallFeedback === "string"
        ? row.overallFeedback
        : "";
  const plain = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (plain.length === 0) return false;
  const lower = plain.toLowerCase();
  return !FEEDBACK_UNAVAILABLE_MARKERS.some((marker) => lower.includes(marker));
}

export type AttemptLimitStatus = {
  attemptsUsed: number;
  maxAttempts: number | null;
  attemptsRemaining: number | null;
  hasCompletedWithFeedback: boolean;
  canRestart: boolean;
  isFinalAttempt: boolean;
  isNextAttemptFinal: boolean;
  hasReachedLimit: boolean;
};

export function computeAttemptLimitStatus(params: {
  attemptsUsed?: number | null;
  maxAttempts?: number | null;
  hasCompletedWithFeedback?: boolean | null;
}): AttemptLimitStatus {
  const used =
    typeof params.attemptsUsed === "number" && Number.isFinite(params.attemptsUsed) && params.attemptsUsed >= 0
      ? Math.floor(params.attemptsUsed)
      : 1;
  const max =
    typeof params.maxAttempts === "number" && Number.isFinite(params.maxAttempts) && params.maxAttempts > 0
      ? Math.floor(params.maxAttempts)
      : null;
  const completedWithFeedback = params.hasCompletedWithFeedback === true;

  if (max === null) {
    return {
      attemptsUsed: used,
      maxAttempts: null,
      attemptsRemaining: null,
      hasCompletedWithFeedback: completedWithFeedback,
      canRestart: true,
      isFinalAttempt: false,
      isNextAttemptFinal: false,
      hasReachedLimit: false,
    };
  }

  // Once feedback has been generated for this case (solo or as a group member),
  // remaining attempts immediately drop to 0 so each student gets one feedback.
  const remaining = completedWithFeedback ? 0 : Math.max(0, max - used);
  return {
    attemptsUsed: used,
    maxAttempts: max,
    attemptsRemaining: remaining,
    hasCompletedWithFeedback: completedWithFeedback,
    canRestart: !completedWithFeedback && remaining > 0,
    isFinalAttempt: remaining === 0,
    isNextAttemptFinal: !completedWithFeedback && remaining === 1,
    hasReachedLimit: completedWithFeedback || used >= max,
  };
}

export function formatRemainingAttemptsBadge(attemptsRemaining: number | null): string | null {
  if (attemptsRemaining === null) return null;
  if (attemptsRemaining <= 0) return "0 attempts left";
  if (attemptsRemaining === 1) return "1 attempt left";
  return `${attemptsRemaining} attempts left`;
}

export function formatAttemptLimitBlockedMessage(params: {
  maxAttempts: number;
  hasCompletedWithFeedback: boolean;
}): string {
  if (params.hasCompletedWithFeedback) {
    return "You have already completed this case and received feedback. No more attempts are possible.";
  }
  return `You have reached the maximum of ${params.maxAttempts} ${params.maxAttempts === 1 ? "attempt" : "attempts"} for this case. No more attempts are possible.`;
}

export type RestartConfirmationCopy = {
  title: string;
  message: string;
  warning: string | null;
  confirmLabel: string | null;
  cancelLabel: string;
  canConfirm: boolean;
};

export function getRestartConfirmationCopy(params: {
  attemptsUsed?: number | null;
  maxAttempts?: number | null;
  hasCompletedWithFeedback?: boolean | null;
}): RestartConfirmationCopy {
  const status = computeAttemptLimitStatus(params);

  if (status.maxAttempts !== null && status.hasCompletedWithFeedback) {
    return {
      title: "Case completed — no more attempts remaining",
      message: "Feedback has already been generated for this case. No more attempts are possible.",
      warning: "Students can receive feedback once per case (including group attempts).",
      confirmLabel: null,
      cancelLabel: "Close",
      canConfirm: false,
    };
  }

  if (status.maxAttempts !== null && status.isFinalAttempt) {
    return {
      title: "No more attempts remaining",
      message: `You are on your final attempt (${status.attemptsUsed} of ${status.maxAttempts}) for this case. No more attempts are possible after this one.`,
      warning: `Restarting is disabled because you have reached the maximum of ${status.maxAttempts} ${status.maxAttempts === 1 ? "attempt" : "attempts"} for this case.`,
      confirmLabel: null,
      cancelLabel: "Continue current attempt",
      canConfirm: false,
    };
  }

  if (status.maxAttempts !== null && status.isNextAttemptFinal) {
    const nextAttemptNumber = Math.min(status.attemptsUsed + 1, status.maxAttempts);
    return {
      title: "Restart case?",
      message: "Are you sure you want to restart the case? The current progress will be lost.",
      warning: `This will start your final attempt (${nextAttemptNumber} of ${status.maxAttempts}). No more attempts are possible after this one.`,
      confirmLabel: "Yes, restart case",
      cancelLabel: "Cancel",
      canConfirm: true,
    };
  }

  if (status.maxAttempts !== null && status.attemptsRemaining !== null) {
    const nextAttemptNumber = status.attemptsUsed + 1;
    const leftAfter = Math.max(0, status.attemptsRemaining - 1);
    return {
      title: "Restart case?",
      message: "Are you sure you want to restart the case? The current progress will be lost.",
      warning: `This will start attempt ${nextAttemptNumber} of ${status.maxAttempts} (${leftAfter} ${leftAfter === 1 ? "attempt" : "attempts"} will remain after this one).`,
      confirmLabel: "Yes, restart case",
      cancelLabel: "Cancel",
      canConfirm: true,
    };
  }

  return {
    title: "Restart case?",
    message: "Are you sure you want to restart the case? The current progress will be lost.",
    warning: null,
    confirmLabel: "Yes, restart case",
    cancelLabel: "Cancel",
    canConfirm: true,
  };
}
