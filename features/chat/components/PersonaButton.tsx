"use client";

import React, { memo, useState } from "react";

export type PersonaButtonProps = {
  /** The role key (for data attributes) */
  roleKey: "owner" | "veterinary-nurse" | "veterinarian" | "lab-technician";
  /** Display label for the button */
  label: string;
  /** Portrait image URL (optional) */
  portraitUrl?: string;
  /** Fallback text when no portrait (e.g., "OWN", "NUR") */
  fallbackText: string;
  /** Whether this persona is currently active */
  isActive: boolean;
  /** Click handler */
  onClick: () => void;
  /** Optional test ID */
  testId?: string;
  /** Grid alignment: "end" for left items, "start" for right items */
  align?: "start" | "end";
  /** Use the smaller footprint required by the Live controls. */
  compact?: boolean;
};

/**
 * Memoized persona button with portrait.
 *
 * Prevents unnecessary re-renders when portrait URL hasn't changed.
 * Uses loading state to handle image load delays.
 */
export const PersonaButton = memo(function PersonaButton({
  roleKey,
  label,
  portraitUrl,
  fallbackText,
  isActive,
  onClick,
  testId,
  align = "end",
  compact = false,
}: PersonaButtonProps) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  // Reset load state when URL changes
  React.useEffect(() => {
    if (portraitUrl) {
      setImageLoaded(false);
      setImageError(false);
    }
  }, [portraitUrl]);

  const showImage = portraitUrl && !imageError;
  const sizeClasses = compact
    ? isActive
      ? "h-12 w-12"
      : "h-8 w-8"
    : isActive
      ? "h-20 w-20"
      : "h-10 w-10";
  const alignClass = align === "start" ? "sm:justify-self-start" : "sm:justify-self-end";

  return (
    <div className={`flex flex-col items-center gap-1 flex-shrink-0 justify-self-center ${alignClass}`}>
      {/* Portrait button */}
      <button
        type="button"
        onClick={onClick}
        aria-pressed={isActive}
        className={`rounded-full overflow-hidden border bg-muted focus:outline-none focus:ring-2 focus:ring-blue-500 transition-transform ${sizeClasses}`}
        aria-label={`Select ${label} persona`}
        data-persona={roleKey}
      >
        {showImage ? (
          <>
            {/* Show placeholder while loading */}
            {!imageLoaded && (
              <div className="h-full w-full flex items-center justify-center text-xs text-muted-foreground animate-pulse bg-muted">
                {fallbackText}
              </div>
            )}
            <img
              src={portraitUrl}
              alt={`${label} portrait`}
              className={`h-full w-full object-cover ${imageLoaded ? "" : "hidden"}`}
              loading="eager"
              onLoad={() => setImageLoaded(true)}
              onError={() => setImageError(true)}
            />
          </>
        ) : (
          <div className="h-full w-full flex items-center justify-center text-xs text-muted-foreground">{fallbackText}</div>
        )}
      </button>

      {/* Label button */}
      <button
        type="button"
        onClick={onClick}
        className={`rounded-md px-2 py-0.5 ${compact ? "text-[11px]" : "text-sm"} ${isActive ? "bg-blue-600 text-white" : "bg-muted"}`}
        aria-pressed={isActive}
        data-testid={testId}
      >
        {label}
      </button>
    </div>
  );
});

export default PersonaButton;
