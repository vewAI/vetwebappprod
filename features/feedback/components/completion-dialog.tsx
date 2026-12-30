"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Loader2, Award, X, Home, RefreshCw, Download, FileText, MessageSquareText } from "lucide-react"
import { useRouter } from "next/navigation"
import { buildAuthHeaders } from "@/lib/auth-headers"
import { ChatMessage } from "@/features/chat/components/chat-message"
import { studentCaseHref } from "@/features/case-selection/caseViewHref"
import {
  computeAttemptLimitStatus,
  formatRemainingAttemptsBadge,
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
}: CompletionDialogProps) {
  const router = useRouter()
  const [isDownloading, setIsDownloading] = useState(false)
  const [showTranscript, setShowTranscript] = useState(false)
  const attemptStatus = computeAttemptLimitStatus({
    attemptsUsed,
    maxAttempts,
    hasCompletedWithFeedback,
  })
  const remainingAttemptsLabel = formatRemainingAttemptsBadge(attemptStatus.attemptsRemaining)

  const handleReturnHome = () => {
    router.push('/')
  }

  const handleRestartCase = () => {
    router.push(studentCaseHref(caseId))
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
              onClick={handleReturnHome}
              variant="outline"
              className="flex items-center gap-2"
            >
              <Home className="h-4 w-4" />
              Return to Cases
            </Button>
            <div className="flex items-center gap-2">
              <Button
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
                className="flex items-center gap-2 bg-gray-100 dark:bg-gray-700"
              >
                {isDownloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Download Feedback
              </Button>
              <Button
                onClick={handleRestartCase}
                disabled={!attemptStatus.canRestart}
                title={
                  !attemptStatus.canRestart && attemptStatus.maxAttempts !== null
                    ? attemptStatus.hasCompletedWithFeedback
                      ? "Feedback has already been generated for this case — no more attempts remaining"
                      : `Maximum of ${attemptStatus.maxAttempts} attempts reached for this case`
                    : undefined
                }
                className="flex items-center gap-2 bg-gradient-to-l from-blue-500 to-purple-500 text-white hover:from-blue-600 hover:to-purple-600 border-none disabled:opacity-50"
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
    </div>
  )
}
