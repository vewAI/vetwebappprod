"use client";

import { Suspense, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/features/auth/services/authService";
import { Breadcrumb } from "@/features/navigation/components/breadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";
import type { AttemptCollaborationPreview } from "@/features/attempts/models/attempt";
import {
  joinAttemptCollaboration,
  lookupCollaborationCode,
} from "@/features/attempts/services/attemptCollaborationService";

function statusLabel(status: AttemptCollaborationPreview["completionStatus"]) {
  if (status === "completed") return "Completed";
  if (status === "in_progress") return "In Progress";
  return "Abandoned";
}

function JoinSharedAttemptContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const prefill = searchParams.get("code")?.trim() ?? "";

  const [code, setCode] = useState(prefill);
  const [preview, setPreview] = useState<AttemptCollaborationPreview | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [joinLoading, setJoinLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCode(prefill);
  }, [prefill]);

  useEffect(() => {
    if (!prefill || authLoading || !user) return;
    let cancelled = false;
    (async () => {
      setError(null);
      setLookupLoading(true);
      try {
        const result = await lookupCollaborationCode(prefill);
        if (!cancelled) setPreview(result);
      } catch (e) {
        if (!cancelled) {
          setPreview(null);
          setError(e instanceof Error ? e.message : "Lookup failed");
        }
      } finally {
        if (!cancelled) setLookupLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [prefill, authLoading, user]);

  const handleLookup = async () => {
    setError(null);
    setPreview(null);
    setLookupLoading(true);
    try {
      const result = await lookupCollaborationCode(code);
      setPreview(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      setLookupLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    setError(null);
    setJoinLoading(true);
    try {
      if (preview.alreadyCollaborator) {
        router.push(`/attempts/${preview.attemptId}`);
        return;
      }
      const { attemptId } = await joinAttemptCollaboration(code);
      router.push(`/attempts/${attemptId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to join");
      setJoinLoading(false);
    }
  };

  const handleReset = () => {
    setPreview(null);
    setError(null);
    setCode("");
  };

  if (authLoading) {
    return (
      <div className="container mx-auto flex h-[50vh] items-center justify-center px-4">
        <Loader2 className="mr-2 h-6 w-6 animate-spin text-primary" />
        Loading…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="container mx-auto px-4 pb-8">
        <Breadcrumb
          items={[
            { label: "Home", href: "/dashboard" },
            { label: "My Attempts", href: "/attempts" },
            { label: "Join shared attempt" },
          ]}
        />
        <p className="mt-8 text-center text-muted-foreground">Sign in to join a shared attempt.</p>
      </div>
    );
  }

  const imageSrc =
    preview && /^https?:\/\//.test(String(preview.caseImageUrl ?? ""))
      ? String(preview.caseImageUrl)
      : "/placeholder.svg";

  return (
    <div className="container mx-auto px-4 pb-8">
      <Breadcrumb
        items={[
          { label: "Home", href: "/dashboard" },
          { label: "My Attempts", href: "/attempts" },
          { label: "Join shared attempt" },
        ]}
      />
      <header className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-primary md:text-4xl">Join shared attempt</h1>
        <p className="mt-3 text-muted-foreground">
          Enter a collaboration code from your host, confirm the attempt, then view it read-only.
        </p>
      </header>

      <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-white/[0.03]">
        {!preview ? (
          <div className="space-y-4">
            <div className="grid gap-2">
              <Label htmlFor="collab-code">Collaboration code</Label>
              <Input
                id="collab-code"
                autoComplete="off"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. 7K3M9P"
                className="font-mono tracking-widest uppercase"
              />
            </div>
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
            <Button
              type="button"
              className="w-full"
              onClick={() => void handleLookup()}
              disabled={lookupLoading || !code.trim()}
            >
              {lookupLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Look up attempt
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <p className="text-sm font-medium text-primary dark:text-white/90">
              Is this the attempt you want to join?
            </p>
            <div className="flex gap-4 rounded-xl border border-gray-100 p-4 dark:border-gray-800">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full">
                <Image src={imageSrc} alt="" width={64} height={64} className="h-16 w-16 object-cover" />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="font-medium text-gray-900 dark:text-white">{preview.caseTitle}</p>
                <p className="text-sm text-muted-foreground">{preview.title}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Badge
                    variant={
                      preview.completionStatus === "completed"
                        ? "success"
                        : preview.completionStatus === "in_progress"
                          ? "warning"
                          : "destructive"
                    }
                  >
                    {statusLabel(preview.completionStatus)}
                  </Badge>
                  <span className="text-xs text-muted-foreground">Host: {preview.hostDisplayName}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Started{" "}
                  {new Date(preview.createdAt).toLocaleString("en-US", {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
                {preview.alreadyCollaborator ? (
                  <p className="text-xs text-brand-700 dark:text-brand-400">
                    You already collaborate on this attempt.
                  </p>
                ) : null}
              </div>
            </div>
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="flex-1" onClick={handleReset} disabled={joinLoading}>
                Try another code
              </Button>
              <Button type="button" className="flex-1" onClick={() => void handleConfirm()} disabled={joinLoading}>
                {joinLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {preview.alreadyCollaborator ? "Open attempt" : "Confirm join"}
              </Button>
            </div>
          </div>
        )}
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link href="/attempts" className="text-primary hover:underline">
          Back to My Attempts
        </Link>
      </p>
    </div>
  );
}

export default function JoinSharedAttemptPage() {
  return (
    <Suspense
      fallback={
        <div className="container mx-auto flex h-[40vh] items-center justify-center px-4 text-muted-foreground">
          Loading…
        </div>
      }
    >
      <JoinSharedAttemptContent />
    </Suspense>
  );
}
