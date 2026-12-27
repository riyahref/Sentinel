"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useToast } from "@/components/ui/Toast";
import { fetchCurrentUser, loginApi, logoutApi } from "../lib/api";
import { SessionEndedError, SessionUser, onSessionEnded, refreshSession, replaceSession } from "../lib/session";

const RETRY_MS = 3000;

interface AuthContextType {
  user: SessionUser | null;
  /** The server doesn't answer, so it isn't known yet whether somebody is signed in. */
  isUnreachable: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Undefined until the server has said whether the refresh cookie still belongs to a session.
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  /** Signing in or out settles who the user is, so a restore that is still running has nothing to add. */
  const settled = useRef(false);
  const [isUnreachable, setIsUnreachable] = useState(false);
  const showToast = useToast();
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
        if (!stopped && !settled.current) {
          setIsUnreachable(false);
          setUser(current);
        }
      } catch (error) {
        // An outage is no reason to sign anyone out.
        if (stopped || settled.current || error instanceof SessionEndedError) return;
        setIsUnreachable(true);
        retry = setTimeout(restore, RETRY_MS);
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
    if (user && onLoginPage) router.replace("/overview");
  }, [user, onLoginPage, router]);

  const login = useCallback(async (email: string, password: string) => {
    const { accessToken, user: signedIn } = await loginApi(email, password);
    settled.current = true;
    replaceSession(accessToken);
    setUser(signedIn);
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutApi();
      settled.current = true;
      replaceSession(null);
      setUser(null);
    } catch {
      // The cookie would still be there, so a reload would sign in again.
      showToast("Signing out failed. Check your connection and try again.", "bad");
    }
  }, [showToast]);

  return (
    <AuthContext.Provider value={{ user: user ?? null, isUnreachable, login, logout }}>
      {children}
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
