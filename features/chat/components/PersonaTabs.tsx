"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { GuidanceArrow } from "@/features/live/components/guidance-arrow";

export type LivePersonaKey = string;

export type PersonaTabDef = {
  key: LivePersonaKey;
  label: string;
  disabled?: boolean;
  disabledReason?: string;
  isSpeaking?: boolean;
};

export type PersonaTabsProps = {
  activePersona: string;
  onChange: (k: string) => void;
  /** Optional extended tabs for Live (includes LAB and any additional case personas). Falls back to OWNER/NURSE only. */
  extendedTabs?: PersonaTabDef[];
  className?: string;
  cueNurse?: boolean;
  /** General persona cue role key (e.g. "veterinary-nurse", "owner", "veterinarian"). */
  cuedPersona?: string | null;
};

function getPersonaTabCueAnnouncement(tab: PersonaTabDef): string {
  if (tab.key === "veterinary-nurse") {
    return "Select the Nurse tab to collect results.";
  }
  if (tab.key === "owner") {
    return "Select the Owner tab.";
  }
  return `Select the ${tab.label} tab.`;
}

export const PersonaTabs: React.FC<PersonaTabsProps> = ({
  activePersona,
  onChange,
  extendedTabs,
  cueNurse,
  cuedPersona,
  className,
}) => {
  const tabs: PersonaTabDef[] = extendedTabs ?? [
    { key: "owner", label: "OWNER" },
    { key: "veterinary-nurse", label: "NURSE" },
  ];

  const effectiveCuedKey = cuedPersona ?? (cueNurse ? "veterinary-nurse" : null);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const currentIdx = tabs.findIndex((t) => t.key === activePersona);
      if (e.key === "ArrowRight" && currentIdx < tabs.length - 1) {
        const next = tabs[currentIdx + 1];
        if (!next.disabled) {
          onChange(next.key);
        }
      }
      if (e.key === "ArrowLeft" && currentIdx > 0) {
        const prev = tabs[currentIdx - 1];
        if (!prev.disabled) {
          onChange(prev.key);
        }
      }
    }
  };

  return (
    <div
      id="persona-tabs"
      role="tablist"
      aria-label="Persona tabs"
      className={cn("flex flex-wrap items-center gap-2 mb-4", className)}
      onKeyDown={handleKeyDown}
      tabIndex={0}
    >
      {tabs.map((tab) => {
        const isActive = activePersona === tab.key;
        const isDisabled = tab.disabled && !isActive;
        const showCue = Boolean(effectiveCuedKey) && tab.key === effectiveCuedKey && !isActive && !isDisabled;

        return (
          <button
            key={tab.key}
            role="tab"
            aria-controls="chat-messages"
            aria-selected={isActive}
            data-testid={`persona-${tab.key}`}
            tabIndex={0}
            disabled={isDisabled}
            title={isDisabled ? tab.disabledReason : undefined}
            className={cn(
              "relative inline-flex items-center px-3 py-1 rounded-md transition-all",
              showCue &&
                "ring-2 ring-red-600 ring-offset-2 bg-red-50 text-red-900 font-semibold dark:bg-red-950/60 dark:text-red-100",
              isActive && "bg-blue-600 text-white",
              !isActive && !isDisabled && !showCue && "bg-muted hover:bg-muted/80 cursor-pointer",
              !isActive && !isDisabled && showCue && "hover:bg-red-100 dark:hover:bg-red-950/80 cursor-pointer",
              isDisabled && "bg-muted/50 text-muted-foreground cursor-not-allowed opacity-60"
            )}
            onClick={() => {
              if (!isDisabled) {
                onChange(tab.key);
              }
            }}
          >
            {showCue && (
              <span
                role="status"
                data-testid={`persona-tab-guidance-arrow-${tab.key}`}
                className="mr-2 inline-flex items-center align-middle"
              >
                <GuidanceArrow
                  direction="right"
                  tone="red"
                  className="motion-safe:animate-pulse"
                />
                <span className="sr-only">{getPersonaTabCueAnnouncement(tab)}</span>
              </span>
            )}
            {tab.label}
            {/* Speaking indicator dot */}
            {tab.isSpeaking && !isActive && (
              <span className="absolute -top-1 -right-1 flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-3 w-3 bg-green-500" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export default PersonaTabs;
