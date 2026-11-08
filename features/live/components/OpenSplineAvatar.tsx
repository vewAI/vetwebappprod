"use client";

import React, { useEffect, useState, useRef } from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";
import type { PersonaInstruction } from "../types";
import { Avatar as OpenSplineRenderer, type SessionDescriptor } from "@openspline/react";
import { Video, Image as ImageIcon, Sparkles, AlertCircle } from "lucide-react";
import { getAccessToken } from "@/lib/auth-headers";

type OpenSplineAvatarProps = {
  persona: PersonaInstruction | null;
  isSpeaking: boolean;
  caseId?: string;
  className?: string;
  size?: "sm" | "md" | "lg" | "expanded";
  showToggle?: boolean;
};

export function OpenSplineAvatar({
  persona,
  isSpeaking,
  caseId,
  className,
  size = "md",
  showToggle = true,
}: OpenSplineAvatarProps) {
  const [mounted, setMounted] = useState(false);
  const [useVideoAvatar, setUseVideoAvatar] = useState(false);
  const [session, setSession] = useState<SessionDescriptor | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<
    "idle" | "connecting" | "ready" | "fallback" | "error"
  >("idle");
  const [statusMessage, setStatusMessage] = useState<string>("");

  useEffect(() => {
    setMounted(true);
    // Remember user preference if previously chosen
    const saved = localStorage.getItem("vewai_avatar_video_mode");
    if (saved === "true") {
      setUseVideoAvatar(true);
    }
  }, []);

  // Fetch OpenSpline session when video mode is active and persona is known
  useEffect(() => {
    if (!mounted || !useVideoAvatar || !persona) {
      setSession(null);
      setConnectionStatus("idle");
      return;
    }

    let cancelled = false;
    setConnectionStatus("connecting");
    setStatusMessage("Connecting to OpenSpline avatar stream...");

    async function initSession() {
      try {
        const token = await getAccessToken().catch(() => null);
        const res = await fetch("/api/live/avatar/session", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            caseId,
            personaRoleKey: persona?.roleKey,
            portraitUrl: persona?.portraitUrl,
          }),
        });

        if (!res.ok) {
          throw new Error(`Session request returned ${res.status}`);
        }

        const data = await res.json();
        if (cancelled) return;

        if (data.enabled && data.session) {
          setSession(data.session);
          setConnectionStatus("ready");
          setStatusMessage("OpenSpline Live Connected");
        } else {
          setConnectionStatus("fallback");
          setStatusMessage(data.message || "OpenSpline worker offline — using 2D fallback");
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("[OpenSplineAvatar] Connection fallback:", msg);
        setConnectionStatus("fallback");
        setStatusMessage("OpenSpline unavailable — using 2D fallback");
      }
    }

    void initSession();

    return () => {
      cancelled = true;
    };
  }, [mounted, useVideoAvatar, persona, caseId]);

  const toggleAvatarMode = () => {
    const next = !useVideoAvatar;
    setUseVideoAvatar(next);
    if (typeof window !== "undefined") {
      localStorage.setItem("vewai_avatar_video_mode", next ? "true" : "false");
    }
  };

  const dimensions =
    size === "sm"
      ? "h-12 w-12"
      : size === "lg"
      ? "h-24 w-24 sm:h-28 sm:w-28"
      : size === "expanded"
      ? "h-48 w-48 sm:h-64 sm:w-64"
      : "h-16 w-16 sm:h-[4.5rem] sm:w-[4.5rem]";

  return (
    <div className="relative inline-flex flex-col items-center">
      {/* Avatar Container */}
      <div
        className={cn(
          "relative overflow-hidden rounded-full border-[3px] transition-all duration-500",
          dimensions,
          isSpeaking
            ? "border-emerald-500 shadow-[0_0_24px_rgba(16,185,129,0.55)] scale-105"
            : "border-emerald-600/40 shadow-md",
          className
        )}
      >
        {/* Render OpenSpline Video Stream if connected */}
        {mounted && useVideoAvatar && session && connectionStatus === "ready" ? (
          <div className="h-full w-full bg-slate-900">
            <OpenSplineRenderer
              session={session}
              className="h-full w-full object-cover"
              onStateChange={(st) => {
                if (st === "error" || st === "disconnected") {
                  setConnectionStatus("fallback");
                }
              }}
            />
          </div>
        ) : persona?.portraitUrl ? (
          /* High-Fidelity 2D Portrait Fallback */
          <Image
            src={persona.portraitUrl}
            alt={persona.displayName ?? "Persona"}
            fill
            className={cn(
              "object-cover transition-transform duration-700",
              isSpeaking ? "scale-105 brightness-105" : "scale-100"
            )}
            sizes="128px"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-muted text-xl font-semibold text-muted-foreground">
            {persona?.displayName?.charAt(0) ?? "?"}
          </div>
        )}

        {/* Live Audio Reactive Pulse Overlay */}
        {isSpeaking && (
          <div className="absolute inset-0 rounded-full border-2 border-emerald-400/40 animate-ping pointer-events-none" />
        )}
      </div>

      {/* Mode Switcher / Status Pill */}
      {showToggle && mounted && (
        <div className="mt-1 flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleAvatarMode}
            title={useVideoAvatar ? "Switch to 2D Portrait" : "Switch to OpenSpline 3D/Video Avatar"}
            className={cn(
              "flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider transition-colors shadow-2xs",
              useVideoAvatar
                ? connectionStatus === "ready"
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-200"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            )}
          >
            {useVideoAvatar ? (
              <>
                <Video className="h-2.5 w-2.5" />
                <span>{connectionStatus === "ready" ? "OpenSpline Live" : "OpenSpline (Fallback)"}</span>
              </>
            ) : (
              <>
                <ImageIcon className="h-2.5 w-2.5" />
                <span>2D Portrait</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
