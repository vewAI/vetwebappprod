"use client";

import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

type StageAdvanceHintProps = {
  visible: boolean;
};

export function StageAdvanceHint({ visible }: StageAdvanceHintProps) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!visible) {
      setShow(false);
      return;
    }

    // Show the hint
    setShow(true);

    // Auto-dismiss after 5 seconds
    const timer = setTimeout(() => {
      setShow(false);
    }, 5000);

    return () => clearTimeout(timer);
  }, [visible]);

  if (!show) return null;

  return (
    <div className="absolute -top-16 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 animate-bounce pointer-events-none">
      {/* Arrow pointing down to the button */}
      <div className="flex flex-col items-center">
        <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-200 whitespace-nowrap bg-emerald-50 dark:bg-emerald-950/90 px-2.5 py-1 rounded-full border border-emerald-700/40 dark:border-emerald-400/50 shadow-sm">
          Click here to advance stage
        </p>
        <ArrowUp className="h-5 w-5 text-emerald-700 dark:text-emerald-300 animate-pulse" />
      </div>
    </div>
  );
}
