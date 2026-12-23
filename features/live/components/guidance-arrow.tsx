"use client";

import React from "react";
import { cn } from "@/lib/utils";

export type GuidanceArrowDirection = "down" | "right" | "left";
export type GuidanceArrowTone = "emerald" | "red";

type GuidanceArrowProps = {
  direction: GuidanceArrowDirection;
  tone?: GuidanceArrowTone;
  className?: string;
};

/**
 * High-visibility directional pointer arrow (~1 inch / 96px long at standard
 * desktop scale) guiding students to the exact persona button or Next Stage
 * control when it is time to click.
 */
export function GuidanceArrow({
  direction,
  tone = "emerald",
  className,
}: GuidanceArrowProps) {
  const fillClass =
    tone === "red"
      ? "text-red-600 dark:text-red-400"
      : "text-emerald-600 dark:text-emerald-400";

  if (direction === "down") {
    return (
      <svg
        viewBox="0 0 44 96"
        width={44}
        height={96}
        aria-hidden="true"
        data-guidance-direction="down"
        className={cn(
          "h-[96px] w-[44px] shrink-0 drop-shadow-[0_3px_6px_rgba(0,0,0,0.32)]",
          fillClass,
          className,
        )}
      >
        <path
          d="M22 92 L5 62 C4 60 5.5 58 7.5 58 L16 58 L16 8 C16 5.2 18.2 3 21 3 L23 3 C25.8 3 28 5.2 28 8 L28 58 L36.5 58 C38.5 58 40 60 39 62 Z"
          fill="currentColor"
          stroke="#ffffff"
          strokeWidth={2.5}
          strokeLinejoin="round"
          paintOrder="stroke"
        />
      </svg>
    );
  }

  if (direction === "left") {
    return (
      <svg
        viewBox="0 0 96 28"
        width={96}
        height={28}
        aria-hidden="true"
        data-guidance-direction="left"
        className={cn(
          "h-[28px] w-[96px] shrink-0 drop-shadow-[0_2px_4px_rgba(0,0,0,0.28)]",
          fillClass,
          className,
        )}
      >
        <path
          d="M4 14 L28 3 C30 2 32 3.5 32 5.5 L32 10 L90 10 C92.2 10 94 11.8 94 14 C94 16.2 92.2 18 90 18 L32 18 L32 22.5 C32 24.5 30 26 28 25 Z"
          fill="currentColor"
          stroke="#ffffff"
          strokeWidth={2}
          strokeLinejoin="round"
          paintOrder="stroke"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 96 28"
      width={96}
      height={28}
      aria-hidden="true"
      data-guidance-direction="right"
      className={cn(
        "h-[28px] w-[96px] shrink-0 drop-shadow-[0_2px_4px_rgba(0,0,0,0.28)]",
        fillClass,
        className,
      )}
    >
      <path
        d="M92 14 L68 3 C66 2 64 3.5 64 5.5 L64 10 L6 10 C3.8 10 2 11.8 2 14 C2 16.2 3.8 18 6 18 L64 18 L64 22.5 C64 24.5 66 26 68 25 Z"
        fill="currentColor"
        stroke="#ffffff"
        strokeWidth={2}
        strokeLinejoin="round"
        paintOrder="stroke"
      />
    </svg>
  );
}
