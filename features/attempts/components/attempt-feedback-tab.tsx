"use client";

import type {
  Attempt,
  AttemptFeedback,
} from "@/features/attempts/models/attempt";
import type { Stage } from "@/features/stages/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { hasGeneratedAttemptFeedback } from "@/features/attempts/utils/attemptLimit";
import { Loader2, Sparkles, RefreshCw } from "lucide-react";

type AttemptFeedbackTabProps = {
  attempt: Attempt;
  feedback: AttemptFeedback[];
  stages: Stage[];
  canGenerateFeedback?: boolean;
  canRegenerateFeedback?: boolean;
  isGeneratingFeedback?: boolean;
  feedbackGenerationError?: string | null;
  feedbackBlockedReason?: string | null;
  onGenerateFeedback?: () => void;
};

const formatDate = (dateString?: string) => {
  if (!dateString) return "N/A";
  return new Date(dateString).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export function AttemptFeedbackTab({
  attempt,
  feedback,
  stages,
  canGenerateFeedback = false,
  canRegenerateFeedback = false,
  isGeneratingFeedback = false,
  feedbackGenerationError = null,
  feedbackBlockedReason = null,
  onGenerateFeedback,
}: AttemptFeedbackTabProps) {
  const hasRealOverallFeedback = hasGeneratedAttemptFeedback({
    overallFeedback: attempt.overallFeedback,
  });
  const hasStageFeedback = feedback.length > 0;

  return (
    <div className="mt-2 space-y-6">
      {/* Overall assessment (primary feedback for Live sessions) */}
      {hasRealOverallFeedback ? (
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold">Overall Assessment</h2>
            {canRegenerateFeedback && onGenerateFeedback && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onGenerateFeedback}
                disabled={isGeneratingFeedback}
                data-testid="attempt-regenerate-feedback-btn"
              >
                {isGeneratingFeedback ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Regenerating…
                  </>
                ) : (
                  <>
                    <RefreshCw className="mr-2 h-4 w-4" />
                    Regenerate Feedback
                  </>
                )}
              </Button>
            )}
          </div>
          {feedbackGenerationError && (
            <p
              role="alert"
              className="mb-3 rounded-md border border-red-500/40 bg-red-50 px-3.5 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200"
            >
              {feedbackGenerationError}
            </p>
          )}
          <div className="border rounded-lg p-6 bg-card">
            <div className="prose prose-sm dark:prose-invert max-w-none">
              <div
                dangerouslySetInnerHTML={{
                  __html: attempt.overallFeedback ?? "",
                }}
              />
            </div>
          </div>
        </div>
      ) : isGeneratingFeedback ? (
        <div
          className="border rounded-lg p-8 text-center bg-muted/30"
          data-testid="attempt-generating-feedback-status"
        >
          <div className="flex flex-col items-center justify-center gap-4">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <div>
              <h3 className="text-lg font-medium mb-2">
                Generating Overall Assessment...
              </h3>
              <p className="text-muted-foreground">
                The AI is analyzing your saved conversation across all stages.
                This may take a moment.
              </p>
            </div>
          </div>
        </div>
      ) : canGenerateFeedback && onGenerateFeedback ? (
        <div
          className="border rounded-lg p-8 text-center bg-muted/30 space-y-4"
          data-testid="attempt-generate-feedback-card"
        >
          <div>
            <h3 className="text-lg font-medium mb-2">
              Feedback Not Generated Yet
            </h3>
            <p className="text-muted-foreground max-w-xl mx-auto">
              Your conversation is saved. You can generate your AI feedback from
              this transcript now.
            </p>
            {attempt.completionStatus === "in_progress" && (
              <p className="mt-2 text-xs text-muted-foreground">
                Generating feedback will mark this attempt as completed and count
                as your feedback for this case.
              </p>
            )}
          </div>
          {feedbackGenerationError && (
            <p
              role="alert"
              className="mx-auto max-w-xl rounded-md border border-red-500/40 bg-red-50 px-3.5 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200"
            >
              {feedbackGenerationError}
            </p>
          )}
          <Button
            type="button"
            onClick={onGenerateFeedback}
            className="bg-emerald-600 text-white hover:bg-emerald-700"
            data-testid="attempt-generate-feedback-btn"
          >
            <Sparkles className="mr-2 h-4 w-4" />
            Generate Feedback
          </Button>
        </div>
      ) : feedbackBlockedReason ? (
        <div className="border rounded-lg p-8 text-center bg-muted/30">
          <h3 className="text-lg font-medium mb-2">Feedback Unavailable</h3>
          <p className="text-muted-foreground">{feedbackBlockedReason}</p>
        </div>
      ) : !hasStageFeedback ? (
        <div className="border rounded-lg p-8 text-center bg-muted/30">
          <h3 className="text-lg font-medium mb-2">No Feedback Available</h3>
          <p className="text-muted-foreground">
            {attempt.completionStatus === "completed"
              ? "No feedback was generated for this attempt."
              : "Feedback will be available once you record a conversation and complete this attempt."}
          </p>
        </div>
      ) : null}

      {/* Per-stage feedback (only shown when legacy per-stage entries exist) */}
      {hasStageFeedback && (
        <div>
          <h2 className="text-2xl font-bold mb-4">Stage Feedback</h2>
          {feedback.map((item) => {
            const stage = stages[item.stageIndex];
            const stageName = stage?.title || `Stage ${item.stageIndex + 1}`;

            return (
              <div key={item.id} className="border rounded-lg p-6 mb-6 bg-card">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-xl font-semibold">
                    {stageName} Feedback
                  </h3>
                  <Badge variant="outline" className="text-xs">
                    {formatDate(item.createdAt)}
                  </Badge>
                </div>
                <div className="prose prose-sm dark:prose-invert max-w-none">
                  <div
                    dangerouslySetInnerHTML={{
                      __html: item.feedbackContent,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Professor Feedback */}
      {attempt.professorFeedback && (
        <div className="mt-8">
          <h2 className="text-2xl font-bold mb-4 text-purple-700">
            Professor Feedback
          </h2>
          <div className="border rounded-lg p-6 bg-purple-50 border-purple-200">
            <div className="prose prose-sm dark:prose-invert max-w-none text-purple-900">
              {attempt.professorFeedback}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
