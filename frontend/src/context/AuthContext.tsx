"use client";
// src/context/AuthContext.tsx

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ApiError, auth, tokens, AUTH_EXPIRED_EVENT } from "@/lib/api";
import type { TourEntry, TourKey, User } from "@/lib/api";
import { trackEvent } from "@/lib/posthog";
import { forgetGmailSession } from "@/lib/gmail";
import { signupToken } from "@/lib/signupToken";
import {
  addPendingTour,
  clearPendingTour,
  mergeTourState,
  readPendingTours,
} from "@/lib/tours/cache";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    username: string,
    password: string,
    password2: string
  ) => Promise<{ email: string }>;
  verifyEmail: (email: string, code: string) => Promise<void>;
  /** Resolves to the server's answer code, e.g. "ALREADY_VERIFIED". */
  resendOtp: (email: string) => Promise<string | undefined>;
  forgotPassword: (email: string) => Promise<void>;
  resetPassword: (
    email: string,
    code: string,
    newPassword: string,
    newPassword2: string
  ) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  loginWithGoogleAdmin: (idToken: string) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  /** Save product-tour progress: updates the local snapshot at once, then the server. */
  recordTour: (tour: TourKey, entry: Omit<TourEntry, "at">) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readUserFromStorage(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("ix_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // IMPORTANT: always start as null/true on both server and client so the
  // very first client render matches the server-rendered HTML exactly.
  // We only read localStorage AFTER mount (inside useEffect), which runs
  // client-side only, after hydration has already reconciled successfully.
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUser(readUserFromStorage());
    setLoading(false);
  }, []);

  // Fired by lib/api.ts when a token refresh fails (refresh token expired,
  // invalid, or blacklisted after rotation). Without this, tokens are wiped
  // but `user`/`ix_user` stay stale, so the UI keeps looking logged in while
  // every request silently fails — this clears local auth state so
  // ProtectedRoute redirects to /login instead.
  useEffect(() => {
    const handleAuthExpired = () => {
      forgetGmailSession();
      localStorage.removeItem("ix_user");
      setUser(null);
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
  }, []);

  const userRef = useRef<User | null>(null);
  userRef.current = user;

  // Every snapshot (login, /me, tour write) goes through here, so a tour write
  // that hasn't reached the server yet always wins over the server's copy.
  const persistUser = useCallback((u: User) => {
    if (userRef.current && userRef.current.id !== u.id) forgetGmailSession();
    const withTours = { ...u, tour_state: mergeTourState(u.tour_state, readPendingTours(u.id)) };
    setUser(withTours);
    localStorage.setItem("ix_user", JSON.stringify(withTours));
  }, []);

  const sendTour = useCallback(async (userId: number, tour: TourKey, entry: TourEntry) => {
    try {
      const { tour_state } = await auth.saveTour(tour, {
        status: entry.status,
        version: entry.version,
        step: entry.step,
      });
      clearPendingTour(userId, tour, entry);
      const current = userRef.current;
      if (current && current.id === userId) persistUser({ ...current, tour_state });
    } catch {
      // Left in the pending cache; retried on the next page load.
    }
  }, [persistUser]);

  const recordTour = useCallback((tour: TourKey, entry: Omit<TourEntry, "at">) => {
    const current = userRef.current;
    if (!current) return;
    const full: TourEntry = { ...entry, at: new Date().toISOString() };
    addPendingTour(current.id, tour, full);
    persistUser(current);
    void sendTour(current.id, tour, full);
  }, [persistUser, sendTour]);

  // Retry tour writes that failed last time (e.g. the tab closed or the API was down).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const pending = readPendingTours(userId);
    (Object.keys(pending) as TourKey[]).forEach((tour) => {
      const entry = pending[tour];
      if (entry) void sendTour(userId, tour, entry);
    });
  }, [userId, sendTour]);

  const login = useCallback(async (email: string, password: string) => {
    let data;
    try {
      data = await auth.login(email, password);
    } catch (err) {
      // Unverified account: a code was emailed; keep its token for the verify page.
      const body = err instanceof ApiError ? (err.body as { signup_token?: string; email?: string } | undefined) : undefined;
      if (body?.signup_token) signupToken.set(body.email || email, body.signup_token);
      throw err;
    }
    tokens.set(data.access, data.refresh);
    persistUser(data.user);
    trackEvent("login_completed", { method: "email" });
  }, [persistUser]);

  const register = useCallback(
    async (
      email: string,
      username: string,
      password: string,
      password2: string
    ) => {
      // No tokens yet — the account isn't usable until the OTP is verified.
      const data = await auth.register(email, username, password, password2);
      signupToken.set(data.email, data.signup_token);
      trackEvent("signup_started", { method: "email" });
      return { email: data.email };
    },
    []
  );

  const verifyEmail = useCallback(async (email: string, code: string) => {
    const data = await auth.verifyEmail(email, code, signupToken.get(email));
    signupToken.clear(email);
    tokens.set(data.access, data.refresh);
    persistUser(data.user);
    trackEvent("signup_completed", { method: "email" });
  }, [persistUser]);

  const resendOtp = useCallback(async (email: string) => {
    const res = await auth.resendOtp(email, signupToken.get(email));
    return res.code;
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    await auth.forgotPassword(email);
  }, []);

  const resetPassword = useCallback(
    async (
      email: string,
      code: string,
      newPassword: string,
      newPassword2: string
    ) => {
      const data = await auth.resetPassword(email, code, newPassword, newPassword2);
      tokens.set(data.access, data.refresh);
      persistUser(data.user);
    },
    [persistUser]
  );

  const loginWithGoogle = useCallback(async (idToken: string) => {
    const data = await auth.google(idToken);
    tokens.set(data.access, data.refresh);
    persistUser(data.user);
    trackEvent(data.is_new_user ? "signup_completed" : "login_completed", { method: "google" });
  }, [persistUser]);

  const loginWithGoogleAdmin = useCallback(async (idToken: string) => {
    const data = await auth.googleAdmin(idToken);
    tokens.set(data.access, data.refresh);
    persistUser(data.user);
  }, [persistUser]);

  const logout = useCallback(() => {
    forgetGmailSession();
    tokens.clear();
    localStorage.removeItem("ix_user");
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const fresh = await auth.me();
    persistUser(fresh);
  }, [persistUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        register,
        verifyEmail,
        resendOtp,
        forgotPassword,
        resetPassword,
        loginWithGoogle,
        loginWithGoogleAdmin,
        logout,
        refreshUser,
        recordTour,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}