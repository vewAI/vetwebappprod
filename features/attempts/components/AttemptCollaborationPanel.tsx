"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, Copy, RefreshCw, Users, X } from "lucide-react";
import type { AttemptCollaborator } from "../models/attempt";
import {
  closeAttemptCollaboration,
  listAttemptCollaborators,
  openAttemptCollaboration,
  regenerateAttemptCollaborationCode,
  removeAllAttemptCollaborators,
  removeAttemptCollaborator,
} from "../services/attemptCollaborationService";

const PREVIEW_LIMIT = 3;

type Props = {
  attemptId: string;
  initialOpen?: boolean;
  initialCode?: string | null;
  onStateChange?: (state: { collaborationOpen: boolean; collaborationCode: string | null }) => void;
};

function CollaboratorRow({
  collaborator,
  onRemove,
}: {
  collaborator: AttemptCollaborator;
  onRemove: (userId: string) => void;
}) {
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-gray-800 dark:text-white/90">
          {collaborator.fullName?.trim() || collaborator.email || collaborator.userId}
        </p>
        {collaborator.email && collaborator.fullName ? (
          <p className="truncate text-xs text-muted-foreground">{collaborator.email}</p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Remove collaborator"
        onClick={() => onRemove(collaborator.userId)}
      >
        <X className="h-4 w-4" />
      </Button>
    </li>
  );
}

export function AttemptCollaborationPanel({
  attemptId,
  initialOpen = false,
  initialCode = null,
  onStateChange,
}: Props) {
  const [open, setOpen] = useState(initialOpen);
  const [code, setCode] = useState<string | null>(initialCode);
  const [collaborators, setCollaborators] = useState<AttemptCollaborator[]>([]);
  const [loading, setLoading] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [allCollaboratorsOpen, setAllCollaboratorsOpen] = useState(false);
  const [pendingCollaboratorCount, setPendingCollaboratorCount] = useState(0);

  const shareUrl = useMemo(() => {
    if (!code || typeof window === "undefined") return "";
    return `${window.location.origin}/attempts/join?code=${encodeURIComponent(code)}`;
  }, [code]);

  const previewCollaborators = useMemo(
    () => collaborators.slice(0, PREVIEW_LIMIT),
    [collaborators],
  );
  const hasMoreCollaborators = collaborators.length > PREVIEW_LIMIT;

  const refreshCollaborators = useCallback(async () => {
    setListLoading(true);
    try {
      const rows = await listAttemptCollaborators(attemptId);
      setCollaborators(rows);
    } catch (e) {
      console.error(e);
    } finally {
      setListLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void refreshCollaborators();
  }, [refreshCollaborators]);

  useEffect(() => {
    setOpen(initialOpen);
    setCode(initialCode);
  }, [initialOpen, initialCode]);

  const emitChange = (nextOpen: boolean, nextCode: string | null) => {
    onStateChange?.({ collaborationOpen: nextOpen, collaborationCode: nextCode });
  };

  const handleOpen = async () => {
    setError(null);
    setLoading(true);
    try {
      const result = await openAttemptCollaboration(attemptId);
      setOpen(true);
      setCode(result.collaborationCode);
      emitChange(true, result.collaborationCode);
      await refreshCollaborators();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to open collaboration");
    } finally {
      setLoading(false);
    }
  };

  const handleCloseClick = async () => {
    setError(null);
    setLoading(true);
    try {
      const result = await closeAttemptCollaboration(attemptId);
      setOpen(false);
      emitChange(false, code);
      const count = Number(result.collaboratorCount ?? collaborators.length);
      setPendingCollaboratorCount(count);
      if (count > 0) {
        setClosePromptOpen(true);
      }
      await refreshCollaborators();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to close collaboration");
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveAll = async () => {
    setError(null);
    setLoading(true);
    try {
      await removeAllAttemptCollaborators(attemptId);
      setCollaborators([]);
      setClosePromptOpen(false);
      setAllCollaboratorsOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to remove collaborators");
    } finally {
      setLoading(false);
    }
  };

  const handleRegenerate = async () => {
    setError(null);
    setLoading(true);
    try {
      const result = await regenerateAttemptCollaborationCode(attemptId);
      setCode(result.collaborationCode);
      emitChange(true, result.collaborationCode);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to regenerate code");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Could not copy code");
    }
  };

  const handleRemoveOne = async (userId: string) => {
    setError(null);
    try {
      await removeAttemptCollaborator(attemptId, userId);
      setCollaborators((prev) => {
        const next = prev.filter((c) => c.userId !== userId);
        if (next.length === 0) setAllCollaboratorsOpen(false);
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to remove collaborator");
    }
  };

  return (
    <div className="rounded-2xl border border-gray-200 bg-white px-5 py-5 sm:px-6 dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-medium text-primary dark:text-white/90">Classroom collaboration</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Share a short code or QR so others can view this attempt read-only.
          </p>
        </div>
        {open ? (
          <Badge variant="success">Open</Badge>
        ) : (
          <Badge variant="secondary">Closed</Badge>
        )}
      </div>

      {error ? (
        <p className="mb-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <div className="space-y-5">
        {!open ? (
          <Button type="button" onClick={() => void handleOpen()} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Open for collaboration
          </Button>
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex shrink-0 justify-center rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-700">
              {shareUrl ? <QRCodeSVG value={shareUrl} size={148} level="M" includeMargin /> : null}
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Share code</p>
                <p className="mt-1 font-mono text-3xl font-semibold tracking-widest text-primary dark:text-white">
                  {code}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
                  <Copy className="h-4 w-4" />
                  {copied ? "Copied" : "Copy code"}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => void handleRegenerate()} disabled={loading}>
                  <RefreshCw className="h-4 w-4" />
                  New code
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => void handleCloseClick()} disabled={loading}>
                  Close sharing
                </Button>
              </div>
              <p className="break-all text-xs text-muted-foreground">Join link: {shareUrl}</p>
            </div>
          </div>
        )}

        {open || collaborators.length > 0 || listLoading ? (
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-2 text-sm font-medium text-primary dark:text-white/90">
                <Users className="h-4 w-4" />
                Collaborators ({collaborators.length})
              </h4>
              {collaborators.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={() => {
                    if (window.confirm("Remove all collaborators from this attempt?")) {
                      void handleRemoveAll();
                    }
                  }}
                  disabled={loading}
                >
                  Remove all
                </Button>
              ) : null}
            </div>
            {!open && collaborators.length > 0 ? (
              <p className="mb-2 text-xs text-muted-foreground">
                Sharing is closed — new joins are blocked. Existing collaborators can still view until removed.
              </p>
            ) : null}
            {listLoading ? (
              <p className="text-sm text-muted-foreground">Loading collaborators…</p>
            ) : collaborators.length === 0 ? (
              <p className="text-sm text-muted-foreground">No one has joined yet.</p>
            ) : (
              <>
                <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                  {previewCollaborators.map((c) => (
                    <CollaboratorRow key={c.userId} collaborator={c} onRemove={(id) => void handleRemoveOne(id)} />
                  ))}
                </ul>
                {hasMoreCollaborators ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => setAllCollaboratorsOpen(true)}
                  >
                    View all ({collaborators.length})
                  </Button>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>

      <Dialog open={allCollaboratorsOpen} onOpenChange={setAllCollaboratorsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Collaborators ({collaborators.length})</DialogTitle>
            <DialogDescription>People with read-only access to this attempt.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[50vh] divide-y divide-gray-100 overflow-y-auto dark:divide-gray-800">
            {collaborators.map((c) => (
              <CollaboratorRow key={c.userId} collaborator={c} onRemove={(id) => void handleRemoveOne(id)} />
            ))}
          </ul>
          <DialogFooter className="gap-2 sm:gap-0">
            {collaborators.length > 0 ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  if (window.confirm("Remove all collaborators from this attempt?")) {
                    void handleRemoveAll();
                  }
                }}
                disabled={loading}
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Remove all
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setAllCollaboratorsOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={closePromptOpen} onOpenChange={setClosePromptOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove collaborators?</DialogTitle>
            <DialogDescription>
              Sharing is closed. Do you also want to remove all {pendingCollaboratorCount} existing
              collaborator{pendingCollaboratorCount === 1 ? "" : "s"}?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setClosePromptOpen(false)} disabled={loading}>
              Keep collaborators
            </Button>
            <Button type="button" variant="destructive" onClick={() => void handleRemoveAll()} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Remove all
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
