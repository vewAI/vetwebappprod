/**
 * Remember where a signed-out user was going (e.g. /join-attempt?code=ABC234
 * from a QR scan) so the app can return there after login. localStorage, not
 * sessionStorage, because magic-link sign-in finishes in a new tab.
 */
const STORAGE_KEY = "vewai:pending-redirect";
const MAX_AGE_MS = 30 * 60 * 1000;

/** Paths that may be resumed after login. Kept narrow on purpose. */
const RESUMABLE_PATHS = ["/join-attempt"];

export function isResumablePath(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return false;
  const pathname = path.split(/[?#]/)[0];
  return RESUMABLE_PATHS.includes(pathname);
}

export function rememberPendingRedirect(path: string, now = Date.now()): void {
  if (!isResumablePath(path)) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ path, at: now }));
  } catch {
    // Storage unavailable (private mode): the user can re-scan the code.
  }
}

/** Return and forget the remembered path, if it is recent and still safe. */
export function consumePendingRedirect(now = Date.now()): string | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    window.localStorage.removeItem(STORAGE_KEY);
    const parsed = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof parsed.path !== "string" || typeof parsed.at !== "number") return null;
    if (now - parsed.at > MAX_AGE_MS) return null;
    return isResumablePath(parsed.path) ? parsed.path : null;
  } catch {
    return null;
  }
}
