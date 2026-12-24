"use client";

import React from "react";
import Link from "next/link";
import { useAuth } from "../context/AuthContext";
import { Activity, AlertOctagon, Shield, LogOut, User } from "lucide-react";

export function Header() {
  const { user, isAuthenticated, logout } = useAuth();

  return (
    <header className="sticky top-0 z-50 glass-panel border-b border-slate-800/60 px-6 py-4">
      <div className="max-w-7xl mx-auto flex items-center justify-between">
        <Link href="/" className="flex items-center gap-3 group">
          <div className="p-2 rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-400 group-hover:scale-105 transition-transform">
            <Shield className="w-6 h-6 text-blue-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-xl tracking-tight text-white">SENTINEL</span>
              <span className="text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                Live Engine
              </span>
            </div>
            <p className="text-xs text-slate-400 font-medium">Reliability & Operations Control</p>
          </div>
        </Link>

        <div className="flex items-center gap-6 text-sm font-medium">
          {isAuthenticated && (
            <>
              <Link href="/" className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors">
                <Activity className="w-4 h-4 text-blue-400" />
                Services
              </Link>
              <Link href="/incidents" className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors">
                <AlertOctagon className="w-4 h-4 text-amber-400" />
                Incidents
              </Link>
            </>
          )}

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            Socket.io Connected
          </div>

          {isAuthenticated && (
            <>
              <div className="h-4 w-px bg-slate-800" />
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 bg-slate-800/60 px-3 py-1.5 rounded-lg border border-slate-700/50">
                  <User className="w-3.5 h-3.5 text-blue-400" />
                  <span>{user?.email || "Operator"}</span>
                </div>
                <button
                  onClick={logout}
                  title="Sign Out"
                  className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
