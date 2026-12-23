"use client";

import { GuidanceArrow } from "./guidance-arrow";

type StageAdvanceHintProps = {
  visible: boolean;
};

export function StageAdvanceHint({ visible }: StageAdvanceHintProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      data-testid="next-stage-guidance-arrow"
      className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 flex -translate-x-1/2 flex-col items-center gap-1 motion-safe:animate-bounce"
    >
      <p className="whitespace-nowrap rounded-full border border-emerald-700/60 bg-emerald-700 px-3 py-1 text-xs font-semibold text-white shadow-md dark:border-emerald-300/60 dark:bg-emerald-500 dark:text-slate-950">
        Click Next Stage
      </p>
      <GuidanceArrow direction="down" tone="emerald" />
    </div>
  );
}
