import { useCallback, useLayoutEffect, useRef, useState } from "react";

const MAX_EDITS = 20;
type Restore = () => void;

/** Only user edits call remember. Async loads and undo itself must not create history. */
export function useCaseUndo<K extends string>(restore: Record<K, Restore>) {
  const latest = useRef(restore);
  const history = useRef<Set<Restore>[]>([]);
  const pending = useRef<Set<Restore> | null>(null);
  const [canUndo, setCanUndo] = useState(false);

  useLayoutEffect(() => {
    latest.current = restore;
    pending.current = null;
  });

  const remember = useCallback((...parts: K[]) => {
    // Linking a file updates the media library and the result in one React batch.
    if (!pending.current) {
      pending.current = new Set();
      history.current.push(pending.current);
      if (history.current.length > MAX_EDITS) history.current.shift();
    }
    for (const part of parts) pending.current.add(latest.current[part]);
    setCanUndo(true);
  }, []);

  const undo = useCallback(() => {
    history.current.pop()?.forEach((restorePart) => restorePart());
    setCanUndo(history.current.length > 0);
  }, []);

  const clearHistory = useCallback(() => {
    history.current = [];
    pending.current = null;
    setCanUndo(false);
  }, []);

  return { remember, undo, canUndo, clearHistory };
}
