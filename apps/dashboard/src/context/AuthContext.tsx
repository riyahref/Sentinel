"use client";

import React, { createContext, useContext, useState, useCallback, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { setAuthTokenGetter, setRefreshTokenGetter, loginApi, refreshApi, setOnUnauthorizedCallback } from "../lib/api";

interface User {
  id: string;
  email: string;
}

interface AuthContextType {
  user: User | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, pass: string) => Promise<void>;
  logout: () => void;
  refreshAccessToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const router = useRouter();
  const pathname = usePathname();

  // Register token getters with API helper
  useEffect(() => {
    setAuthTokenGetter(() => accessToken);
    setRefreshTokenGetter(() => refreshToken);
  }, [accessToken, refreshToken]);

  const logout = useCallback(() => {
    setUser(null);
    setAccessToken(null);
    setRefreshToken(null);
    if (pathname !== "/login") {
      router.push("/login");
    }
  }, [pathname, router]);

  useEffect(() => {
    setOnUnauthorizedCallback(() => {
      logout();
    });
  }, [logout]);

  const login = async (email: string, pass: string) => {
    setIsLoading(true);
    try {
      const data = await loginApi(email, pass);
      setAccessToken(data.accessToken);
      setRefreshToken(data.refreshToken);
      setUser(data.user);
      router.push("/");
    } finally {
      setIsLoading(false);
    }
  };

  const refreshAccessToken = useCallback(async (): Promise<string | null> => {
    if (!refreshToken) {
      logout();
      return null;
    }
    try {
      const data = await refreshApi(refreshToken);
      setAccessToken(data.accessToken);
      return data.accessToken;
    } catch (err) {
      logout();
      return null;
    }
  }, [refreshToken, logout]);

  // Route protection
  useEffect(() => {
    if (!accessToken && pathname !== "/login") {
      router.push("/login");
    }
  }, [accessToken, pathname, router]);

  return (
    <AuthContext.Provider
      value={{
        user,
        accessToken,
        isAuthenticated: !!accessToken,
        isLoading,
        login,
        logout,
        refreshAccessToken,
      }}
    >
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
