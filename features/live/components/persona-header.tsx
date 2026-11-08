"use client";

import { cn } from "@/lib/utils";
import type { PersonaInstruction } from "../types";
import { AudioWaveform } from "./audio-waveform";
import { OpenSplineAvatar } from "./OpenSplineAvatar";

type PersonaHeaderProps = {
  persona: PersonaInstruction | null;
  stageTitle: string;
  isSpeaking: boolean;
  waveformMode?: "speaking" | "listening" | "idle";
  caseId?: string;
  /** Real-time audio level source so the waveform reflects actual sound. */
  getLevel?: () => number;
};

// Horizontal header: avatar + identity on the left, stage and voice activity
// on the right — keeps the vertical space for the conversation transcript.
export function PersonaHeader({
  persona,
  stageTitle,
  isSpeaking,
  waveformMode = "idle",
  caseId,
  getLevel,
}: PersonaHeaderProps) {
  const roleLabel =
    persona?.roleKey === "owner"
      ? "Pet Owner"
      : persona?.roleKey === "veterinary-nurse"
        ? "Veterinary Nurse"
        : persona?.roleKey === "lab-technician"
          ? "Lab Technician"
          : "";

  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-4 border-b px-4 py-3 sm:gap-5 sm:px-6",
        isSpeaking
          ? "border-primary/40 bg-primary/10"
          : "border-border bg-primary/5"
      )}
    >
      {/* Live OpenSpline Video / 2D Reactive Avatar */}
      <OpenSplineAvatar
        persona={persona}
        isSpeaking={isSpeaking}
        caseId={caseId}
        size="md"
        showToggle={true}
      />

      {/* Identity */}
      <div className="min-w-0">
        <h2 className="truncate text-xl font-bold leading-tight tracking-tight sm:text-2xl">
          {persona?.displayName ?? "Connecting..."}
        </h2>
        <p className="truncate text-sm text-primary/90">{roleLabel}</p>
      </div>

      {/* Stage + voice activity on the right */}
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <div className="rounded-full border border-yellow-400/60 bg-yellow-400/10 px-4 py-1.5 text-sm font-semibold tracking-wide text-yellow-400">
          {stageTitle}
        </div>
        {waveformMode !== "idle" && (
          <div className="h-8 w-24">
            <AudioWaveform
              isActive={true}
              mode={waveformMode}
              getLevel={getLevel}
              className="h-8 w-24"
            />
          </div>
        )}
      </div>
    </div>
  );
}
