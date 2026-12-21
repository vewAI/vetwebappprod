// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/features/auth/services/authService";
import { ProtectedRoute } from "@/features/auth/components/protected-route";

const pushMock = vi.fn();
const replaceMock = vi.fn();
let mockPathname = "/admin";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: replaceMock }),
  usePathname: () => mockPathname,
}));

const getSessionMock = vi.fn();
const unsubscribeMock = vi.fn();
const onAuthStateChangeMock = vi.fn();

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => getSessionMock(...args),
      onAuthStateChange: (...args: unknown[]) => onAuthStateChangeMock(...args),
      signInWithPassword: vi.fn(),
      signOut: vi.fn(),
    },
  },
}));

vi.mock("@/components/ui/loading-screen", () => ({
  LoadingScreen: () => <div data-testid="loading-screen">Loading...</div>,
}));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("AuthProvider + ProtectedRoute admin refresh regression", () => {
  let container: HTMLElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockPathname = "/admin";
    pushMock.mockReset();
    replaceMock.mockReset();
    getSessionMock.mockReset();
    unsubscribeMock.mockReset();
    onAuthStateChangeMock.mockReset();
    onAuthStateChangeMock.mockReturnValue({
      data: { subscription: { unsubscribe: unsubscribeMock } },
    });
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("keeps signed-in admins on /admin while /api/profile is still pending after a page refresh", async () => {
    const profileDeferred = createDeferred<{ ok: boolean; json: () => Promise<unknown> }>();
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: "admin-token",
          user: { id: "admin-user-1", email: "admin@example.com" },
        },
      },
      error: null,
    });
    fetchMock.mockReturnValue(profileDeferred.promise);

    await act(async () => {
      root.render(
        <AuthProvider>
          <ProtectedRoute>
            <div data-testid="admin-content">Admin Panel Ready</div>
          </ProtectedRoute>
        </AuthProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Session has resolved, but /api/profile is still in flight:
    // ProtectedRoute MUST stay on the loading screen and MUST NOT kick the admin to /dashboard.
    expect(container.querySelector('[data-testid="loading-screen"]')).not.toBeNull();
    expect(pushMock).not.toHaveBeenCalledWith("/dashboard");

    await act(async () => {
      profileDeferred.resolve({
        ok: true,
        json: async () => ({ profile: { role: "admin" } }),
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(pushMock).not.toHaveBeenCalledWith("/dashboard");
    expect(container.querySelector('[data-testid="admin-content"]')?.textContent).toBe("Admin Panel Ready");
  });

  it("redirects signed-in non-admin students away from /admin once /api/profile resolves", async () => {
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: "student-token",
          user: { id: "student-user-1", email: "student@example.com" },
        },
      },
      error: null,
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ profile: { role: "student", yearGroupId: "yg-1" } }),
    });

    await act(async () => {
      root.render(
        <AuthProvider>
          <ProtectedRoute>
            <div data-testid="admin-content">Admin Panel Ready</div>
          </ProtectedRoute>
        </AuthProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(pushMock).toHaveBeenCalledWith("/dashboard");
    expect(container.querySelector('[data-testid="admin-content"]')).toBeNull();
  });

  it("does not tear down auth subscription or re-fetch session/profile when navigating between /case-viewer and /admin", async () => {
    mockPathname = "/case-viewer";
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: "admin-token",
          user: { id: "admin-user-1", email: "admin@example.com" },
        },
      },
      error: null,
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ profile: { role: "admin" } }),
    });

    const renderTree = () => (
      <AuthProvider>
        <ProtectedRoute>
          <div data-testid="route-content">{mockPathname}</div>
        </ProtectedRoute>
      </AuthProvider>
    );

    await act(async () => {
      root.render(renderTree());
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getSessionMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);

    mockPathname = "/admin";
    await act(async () => {
      root.render(renderTree());
      await Promise.resolve();
    });

    expect(getSessionMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);
    expect(unsubscribeMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });
});
