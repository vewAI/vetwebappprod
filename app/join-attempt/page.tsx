"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Breadcrumb } from "@/features/navigation/components/breadcrumb";
import { joinAttemptByCode, joinedAttemptHref } from "@/features/attempts/services/attemptGroupService";
import { JOIN_CODE_LENGTH, isValidJoinCode, normalizeJoinCode } from "@/features/attempts/utils/joinCode";

function JoinAttemptContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const codeParam = normalizeJoinCode(searchParams.get("code") ?? "");
  const [code, setCode] = useState(codeParam);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const normalized = normalizeJoinCode(code);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isValidJoinCode(normalized)) {
      setError(`Enter the ${JOIN_CODE_LENGTH}-character group code.`);
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const result = await joinAttemptByCode(normalized);
      router.replace(joinedAttemptHref(result));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join this attempt.");
      setJoining(false);
    }
  };

  return (
    <div className="container mx-auto px-4 pb-8">
      <Breadcrumb items={[{ label: "Home", href: "/dashboard" }, { label: "Join Group Attempt" }]} />
      <div className="mx-auto mt-6 max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-white/[0.03]">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/12 dark:text-brand-400">
            <Users className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-semibold text-primary">Join Group Attempt</h1>
            <p className="text-sm text-muted-foreground">Follow your host&apos;s case and keep the transcript and feedback in your own history.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="join-code">Group code</Label>
            <Input
              id="join-code"
              value={code}
              onChange={(event) => {
                setCode(event.target.value.toUpperCase());
                setError(null);
              }}
              placeholder="e.g. K7P2QX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={JOIN_CODE_LENGTH + 4}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "join-code-error" : "join-code-help"}
              className="h-12 text-center font-mono text-2xl tracking-[0.3em] uppercase"
            />
            {error ? (
              <p id="join-code-error" role="alert" className="text-sm text-red-600">
                {error}
              </p>
            ) : (
              <p id="join-code-help" className="text-xs text-muted-foreground">
                Ask your host to tap Group in their session, or scan their QR code.
              </p>
            )}
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={joining}>
            {joining ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Joining…
              </>
            ) : (
              "Join attempt"
            )}
          </Button>
        </form>
      </div>
    </div>
  );
}

export default function JoinAttemptPage() {
  return (
    <Suspense fallback={<div className="container mx-auto px-4 pb-8 text-center text-muted-foreground">Loading…</div>}>
      <JoinAttemptContent />
    </Suspense>
  );
}
