"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { fetchCurrentUser, loginApi, logoutApi } from "../lib/api";
import { SessionEndedError, SessionUser, onSessionEnded, refreshSession, setAccessToken } from "../lib/session";

const RETRY_MS = 3000;

interface AuthContextType {
  user: SessionUser | null;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Undefined until the server has said whether the refresh cookie still belongs to a session.
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const router = useRouter();
  const pathname = usePathname();
  const onLoginPage = pathname === "/login";

  useEffect(() => {
    let retry: ReturnType<typeof setTimeout>;
    let stopped = false;
    onSessionEnded(() => setUser(null));

    const restore = async () => {
      try {
        await refreshSession();
        const current = await fetchCurrentUser();
        if (!stopped) setUser(current);
      } catch (error) {
        // An outage is no reason to sign anyone out.
        if (!stopped && !(error instanceof SessionEndedError)) retry = setTimeout(restore, RETRY_MS);
      }
    };
    void restore();
    return () => {
      stopped = true;
      clearTimeout(retry);
    };
  }, []);

  useEffect(() => {
    if (user === null && !onLoginPage) router.replace("/login");
    if (user && onLoginPage) router.replace("/");
  }, [user, onLoginPage, router]);

  const login = useCallback(async (email: string, password: string) => {
    const { accessToken, user: signedIn } = await loginApi(email, password);
    setAccessToken(accessToken);
    setUser(signedIn);
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutApi();
      setAccessToken(null);
      setUser(null);
    } catch {
      // The cookie would still be there, so a reload would sign in again.
      alert("Signing out failed. Check the connection and try again.");
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user: user ?? null, isAuthenticated: !!user, login, logout }}>
      {user || onLoginPage ? children : null}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
