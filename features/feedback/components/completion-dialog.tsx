"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Loader2, Award, X, Home, RefreshCw, Download, MessageSquareText, AlertTriangle, Sparkles } from "lucide-react"
import { useRouter } from "next/navigation"
import { buildAuthHeaders } from "@/lib/auth-headers"
import { ChatMessage } from "@/features/chat/components/chat-message"
import { studentCaseHref } from "@/features/case-selection/caseViewHref"
import {
  computeAttemptLimitStatus,
  formatRemainingAttemptsBadge,
  hasGeneratedAttemptFeedback,
} from "@/features/attempts/utils/attemptLimit"
import type { Message } from "@/features/chat/models/chat"

interface CompletionDialogProps {
  isOpen: boolean
  onClose: () => void
  feedback: string
  isLoading: boolean
  caseId: string
  messages?: Array<any>
  attemptsUsed?: number
  maxAttempts?: number | null
  hasCompletedWithFeedback?: boolean
  /** Optional handler to generate/retry feedback right from this dialog. */
  onGenerateFeedback?: () => void
}

export function CompletionDialog({
  isOpen,
  onClose,
  feedback,
  isLoading,
  caseId
  , messages = []
  , attemptsUsed
  , maxAttempts = null
  , hasCompletedWithFeedback = false
  , onGenerateFeedback
}: CompletionDialogProps) {
  const router = useRouter()
  const [isDownloading, setIsDownloading] = useState(false)
  const [showTranscript, setShowTranscript] = useState(false)
  const [showRestartConfirm, setShowRestartConfirm] = useState(false)

  const hasValidFeedback = hasGeneratedAttemptFeedback({ overallFeedback: feedback })
  const effectiveFeedbackGenerated = hasCompletedWithFeedback || (!isLoading && hasValidFeedback)
  const hasRecordedMessages = messages.some(
    (m: Message) =>
      m &&
      m.role !== "system" &&
      typeof m.content === "string" &&
      m.content.trim().length > 0 &&
      !m.content.trim().startsWith("[SYS_TRIGGER]"),
  )

  const attemptStatus = computeAttemptLimitStatus({
    attemptsUsed,
    maxAttempts,
    hasCompletedWithFeedback: effectiveFeedbackGenerated,
  })
  const remainingAttemptsLabel = formatRemainingAttemptsBadge(attemptStatus.attemptsRemaining)

  const handleReturnHome = () => {
    router.push('/')
  }

  const handleRequestRestartCase = () => {
    setShowRestartConfirm(true)
  }

  const handleConfirmRestartCase = () => {
    setShowRestartConfirm(false)
    router.push(studentCaseHref(caseId))
  }

  const handleGenerateFeedbackFirst = () => {
    setShowRestartConfirm(false)
    onGenerateFeedback?.()
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        <div className="p-6">
          <div className="flex justify-between items-center mb-4">
            <div className="flex items-center">
              <Award className="h-6 w-6 text-amber-500 mr-2" />
              <div>
                <h2 className="text-xl font-semibold">Examination Complete!</h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  Comprehensive feedback on your performance
                </p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-8 w-8 p-0"
            >
              <X className="h-4 w-4" />
              <span className="sr-only">Close</span>
            </Button>
          </div>

          {isLoading ? (
            <div className="flex flex-col justify-center items-center py-12">
              <Loader2 className="h-10 w-10 animate-spin text-primary mb-4" />
              <span className="text-center">Generating your comprehensive feedback...</span>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-2 max-w-md text-center">
                This may take a moment as we analyse your performance across all stages.
              </p>
            </div>
          ) : (
            <div className="prose prose-sm dark:prose-invert max-w-none">
              <div dangerouslySetInnerHTML={{ __html: feedback }} />
            </div>
          )}

          {messages.length > 0 && (
            <div className="mt-6 pt-4 border-t">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowTranscript((prev) => !prev)}
                className="flex items-center gap-2 text-sm"
              >
                <MessageSquareText className="h-4 w-4" />
                {showTranscript ? "Hide session transcript" : "Show session transcript"}
              </Button>
              {showTranscript && (
                <div className="mt-3 max-h-[40vh] overflow-y-auto rounded-md border p-2 space-y-1">
                  {messages
                    .filter((m: Message) => !m.content?.startsWith("[SYS_TRIGGER]"))
                    .map((m: Message) => (
                      <ChatMessage key={m.id} message={m} stages={[]} />
                    ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row justify-end gap-2 mt-6 pt-4 border-t">
            <Button
              type="button"
              onClick={handleReturnHome}
              variant="outline"
              className="flex items-center gap-2"
            >
              <Home className="h-4 w-4" />
              Return to Cases
            </Button>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!isLoading && !hasValidFeedback && onGenerateFeedback && hasRecordedMessages && (
                <Button
                  type="button"
                  onClick={onGenerateFeedback}
                  className="flex items-center gap-2 bg-emerald-600 text-white hover:bg-emerald-700"
                  data-testid="completion-generate-feedback-btn"
                >
                  <Sparkles className="h-4 w-4" />
                  Generate Feedback
                </Button>
              )}
              <Button
                type="button"
                disabled={isLoading || !feedback}
                onClick={async () => {
                  try {
                    setIsDownloading(true)
                    const resp = await fetch('/api/feedback/export', {
                      method: 'POST',
                      headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
                      body: JSON.stringify({ caseId, feedbackHtml: feedback, messages }),
                    })
                    if (!resp.ok) {
                      const txt = await resp.text().catch(() => String(resp.status))
                      throw new Error(`Export failed: ${txt}`)
                    }
                    const blob = await resp.blob()
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `feedback-${caseId}.pdf`
                    document.body.appendChild(a)
                    a.click()
                    a.remove()
                    URL.revokeObjectURL(url)
                  } catch (err) {
                    console.error('Failed to download feedback', err)
                    alert('Failed to download feedback. See console for details.')
                  } finally {
                    setIsDownloading(false)
                  }
                }}
                className="flex items-center gap-2 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {isDownloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Download Feedback
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleRequestRestartCase}
                disabled={!attemptStatus.canRestart}
                title={
                  !attemptStatus.canRestart && attemptStatus.maxAttempts !== null
                    ? attemptStatus.hasCompletedWithFeedback
                      ? "Feedback has already been generated for this case — no more attempts remaining"
                      : `Maximum of ${attemptStatus.maxAttempts} attempts reached for this case`
                    : undefined
                }
                className="flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" />
                {!attemptStatus.canRestart && attemptStatus.maxAttempts !== null
                  ? attemptStatus.hasCompletedWithFeedback
                    ? "No attempts left (feedback generated)"
                    : `No attempts left (${attemptStatus.attemptsUsed}/${attemptStatus.maxAttempts})`
                  : remainingAttemptsLabel
                    ? `Restart This Case (${remainingAttemptsLabel})`
                    : "Restart This Case"}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {showRestartConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="completion-restart-confirm-title"
          data-testid="completion-restart-confirm"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-md rounded-lg border bg-background p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div className="space-y-1.5">
                <h3 id="completion-restart-confirm-title" className="text-base font-semibold text-foreground">
                  Are you sure you want to restart the case?
                </h3>
                {isLoading ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Your conversation is saved in My Attempts, and your feedback is still being generated. Do you want to wait for your feedback first?
                  </p>
                ) : !hasValidFeedback ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {hasRecordedMessages
                      ? "Your conversation is saved in My Attempts, but you haven't generated feedback yet. Do you want to generate the feedback first?"
                      : "No conversation messages were recorded in this session, so feedback has not been generated. Are you sure you want to restart?"}
                  </p>
                ) : (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Your conversation and feedback are saved in My Attempts. Restarting will open the case page to start a new attempt.
                  </p>
                )}
              </div>
            </div>

            {(isLoading || (!hasValidFeedback && hasRecordedMessages)) && (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-950 dark:border-emerald-400/40 dark:bg-emerald-950/40 dark:text-emerald-100">
                Your conversation is safely saved. Even if you leave now, you can still generate or view your feedback later under <strong>My Attempts</strong>.
              </div>
            )}

            {attemptStatus.maxAttempts !== null && attemptStatus.isNextAttemptFinal && (
              <div className="rounded-md border border-amber-500/50 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 dark:border-amber-400/50 dark:bg-amber-950/40 dark:text-amber-100">
                This will start your final attempt ({Math.min(attemptStatus.attemptsUsed + 1, attemptStatus.maxAttempts)} of {attemptStatus.maxAttempts}). No more attempts are possible after this one.
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {isLoading ? (
                <>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleConfirmRestartCase}
                    data-testid="confirm-completion-restart-btn"
                  >
                    No, restart case
                  </Button>
                  <Button
                    type="button"
                    onClick={() => setShowRestartConfirm(false)}
                    className="bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    Yes, wait for feedback
                  </Button>
                </>
              ) : !hasValidFeedback && hasRecordedMessages && onGenerateFeedback ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowRestartConfirm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleConfirmRestartCase}
                    data-testid="confirm-completion-restart-btn"
                  >
                    No, restart case
                  </Button>
                  <Button
                    type="button"
                    onClick={handleGenerateFeedbackFirst}
                    className="bg-emerald-600 text-white hover:bg-emerald-700"
                    data-testid="confirm-generate-feedback-first-btn"
                  >
                    Yes, generate feedback first
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowRestartConfirm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleConfirmRestartCase}
                    data-testid="confirm-completion-restart-btn"
                  >
                    Yes, restart case
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
