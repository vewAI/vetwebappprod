"use client";

import React, { createContext, useContext, useEffect, useState, useRef, ReactNode } from "react";
import { User, Session } from "@supabase/supabase-js";
import { useRouter, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { clearInvalidRefreshTokenState, isRefreshTokenAuthError } from "@/lib/supabase-auth-error-utils";

// Define the shape of our auth context
type AuthContextType = {
  user: User | null;
  session: Session | null;
  loading: boolean;
  role: string | null;
  isAdmin: boolean;
  profileLoading: boolean;
  forcePasswordChange: boolean;
  yearGroupId: string | null;
  yearGroupName: string | null;
  institutionId: string | null;
  institutionName: string | null;
  refreshProfile: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

// Create the context with default values
const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  role: null,
  isAdmin: false,
  profileLoading: false,
  forcePasswordChange: false,
  yearGroupId: null,
  yearGroupName: null,
  institutionId: null,
  institutionName: null,
  refreshProfile: async () => {},
  signIn: async () => {},
  signOut: async () => {},
});

// AuthProvider component that wraps the app and makes auth object available to any child component that calls useAuth()
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [forcePasswordChange, setForcePasswordChange] = useState(false);
  const [yearGroupId, setYearGroupId] = useState<string | null>(null);
  const [yearGroupName, setYearGroupName] = useState<string | null>(null);
  const [institutionId, setInstitutionId] = useState<string | null>(null);
  const [institutionName, setInstitutionName] = useState<string | null>(null);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [loadedProfileUserId, setLoadedProfileUserId] = useState<string | null>(null);
  const isInitializedRef = useRef(false);
  const lastUserIdRef = useRef<string | null>(null);
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  useEffect(() => {
    let active = true;
    const getInitialSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!active) return;

        if (error) {
          const errObj: any = error ?? {};
          const looksLikeRefreshFailure = isRefreshTokenAuthError(errObj);

          // In production avoid noisy stack traces — still clear state and redirect.
          if (looksLikeRefreshFailure) {
            if (process.env.NODE_ENV !== "production") {
              console.warn("Clearing local auth state due to invalid refresh token", errObj);
            }

            await clearInvalidRefreshTokenState(supabase);

            // Redirect to login so the developer can sign in again (skip public pages)
            const currentPath = pathnameRef.current;
            const isPublicPage = currentPath === "/" || currentPath === "/login" || currentPath === "/auth/callback";
            if (!isPublicPage) {
              try {
                routerRef.current.push("/login");
              } catch (__) {}
            }
          } else {
            // Non-refresh related auth errors are useful to log for debugging
            if (process.env.NODE_ENV !== "production") {
              console.error("Error getting session:", errObj);
            }
          }
        } else {
          setSession(data.session);
        }
      } catch (error) {
        console.error("Unexpected error during getSession:", error);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    getInitialSession();

    // Set up a listener for auth state changes
    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      if (!active) return;
      setSession(newSession);
      setLoading(false);

      const currentPath = pathnameRef.current;
      const isPublicPage = currentPath === "/" || currentPath === "/login" || currentPath === "/auth/callback";

      // Only handle redirects during initial auth events or explicit sign-in/out actions
      if (!isInitializedRef.current) {
        isInitializedRef.current = true;
        // Initial auth check - redirect only if on a protected route
        if (!newSession && event === "INITIAL_SESSION" && !isPublicPage) {
          routerRef.current.push("/login");
        }
      } else {
        // Handle explicit auth state changes
        if (event === "SIGNED_IN") {
          // Avoid forcing a redirect when the user is already on an authenticated page
          // such as /admin or /case-entry. Only redirect after explicit sign-in flows.
          if (currentPath === "/login" || currentPath === "/auth/callback") {
            routerRef.current.push("/dashboard");
          }
        } else if (event === "SIGNED_OUT") {
          if (currentPath !== "/") {
            routerRef.current.push("/login");
          }
        }
      }
    });

    // Clean up the listener when the component unmounts
    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  // Fetch profile (role) whenever session changes
  useEffect(() => {
    let cancelled = false;
    const fetchProfile = async () => {
      const currentUserId = session?.user?.id;
      const isSameUser = Boolean(currentUserId && currentUserId === lastUserIdRef.current);

      // If we don't have a user id or an access token, skip fetching
      if (!currentUserId || !session?.access_token) {
        setRole(null);
        setForcePasswordChange(false);
        setYearGroupId(null);
        setYearGroupName(null);
        setInstitutionId(null);
        setInstitutionName(null);
        setLoadedProfileUserId(null);
        setProfileLoading(false);
        lastUserIdRef.current = null;
        return;
      }

      // Only show loading state if user changed or we don't have a role yet
      if (!isSameUser || !role) {
        setProfileLoading(true);
      }

      try {
        // Use server-side API to fetch profile (server will use service role key).
        const res = await fetch("/api/profile", {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            Accept: "application/json",
          },
        });
        if (cancelled) return;

        if (!res.ok) {
          await res.text().catch(() => "");
          if (cancelled) return;
          setRole(null);
          setYearGroupId(null);
          setYearGroupName(null);
          setInstitutionId(null);
          setInstitutionName(null);
          setLoadedProfileUserId(currentUserId);
          setProfileLoading(false);
          return;
        }

        const json = await res.json();
        if (cancelled) return;
        const profile = json?.profile ?? null;
        setRole(profile?.role ?? null);
        setForcePasswordChange(profile?.force_password_change ?? false);
        setYearGroupId(profile?.yearGroupId ?? profile?.year_group_id ?? null);
        setYearGroupName(profile?.yearGroupName ?? null);
        setInstitutionId(profile?.institutionId ?? profile?.institution_id ?? null);
        setInstitutionName(profile?.institutionName ?? null);

        if (profile?.force_password_change) {
          routerRef.current.push("/change-password");
        }

        lastUserIdRef.current = currentUserId;
        setLoadedProfileUserId(currentUserId);
        setProfileLoading(false);
      } catch (err) {
        if (cancelled) return;
        console.error("Unexpected error fetching profile via /api/profile:", err);
        // If the profile endpoint is temporarily unreachable (network error),
        // fall back to any role present in the session JWT metadata so that
        // users (e.g. professors) don't lose access unnecessarily.
        // Do not fall back to user_metadata: the account owner can edit it.
        const fallbackRole = session?.user?.app_metadata?.role ?? null;
        setRole(fallbackRole ?? null);
        setForcePasswordChange(false);
        setYearGroupId(null);
        setYearGroupName(null);
        setInstitutionId(null);
        setInstitutionName(null);
        setLoadedProfileUserId(currentUserId);
        setProfileLoading(false);
      }
    };

    // Call fetchProfile and guard against any unhandled promise rejection
    // (e.g. network failure "Failed to fetch") by attaching an explicit
    // catch handler. The function itself already handles expected errors,
    // but this ensures any unexpected rejection is logged and doesn't
    // surface as an uncaught TypeError in the console.
    fetchProfile().catch((err) => {
      if (cancelled) return;
      console.error("fetchProfile unexpected rejection:", err);
      setRole(null);
      setYearGroupId(null);
      setYearGroupName(null);
      setInstitutionId(null);
      setInstitutionName(null);
      setLoadedProfileUserId(session?.user?.id ?? null);
      setProfileLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [session]);

  const refreshProfile = async () => {
    const currentUserId = session?.user?.id;
    if (!currentUserId || !session?.access_token) return;
    const res = await fetch("/api/profile", {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) return;
    const json = await res.json();
    const profile = json?.profile ?? null;
    setRole(profile?.role ?? null);
    setForcePasswordChange(profile?.force_password_change ?? false);
    setYearGroupId(profile?.yearGroupId ?? profile?.year_group_id ?? null);
    setYearGroupName(profile?.yearGroupName ?? null);
    setInstitutionId(profile?.institutionId ?? profile?.institution_id ?? null);
    setInstitutionName(profile?.institutionName ?? null);
  };

  // Sign in function that can be called from any component using useAuth()
  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      console.error("Error signing in:", error);
      throw error;
    }
  };

  // Sign out function that can be called from any component using useAuth()
  const signOut = async () => {
    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("Error signing out:", error);
      throw error;
    }

    // Manually redirect to login page after successful logout
    router.push("/login");
  };

  // Treat the profile as loading synchronously as soon as a session arrives
  // whose user hasn't finished a profile fetch yet, preventing ProtectedRoute
  // from seeing a transient `isAdmin === false` frame on page refresh and
  // kicking signed-in admins to `/dashboard`.
  const activeSessionUserId = session?.user?.id ?? null;
  const effectiveProfileLoading =
    profileLoading ||
    Boolean(activeSessionUserId && session?.access_token && loadedProfileUserId !== activeSessionUserId);

  // Provide the auth context value to children
  return (
    <AuthContext.Provider
      value={{
        user: session?.user ?? null,
        session,
        loading,
        role,
        isAdmin: role === "admin",
        profileLoading: effectiveProfileLoading,
        forcePasswordChange,
        yearGroupId,
        yearGroupName,
        institutionId,
        institutionName,
        refreshProfile,
        signIn,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// Hook that can be used to access the auth context in any component
export function useAuth() {
  const context = useContext(AuthContext);

  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }

  return context;
}
