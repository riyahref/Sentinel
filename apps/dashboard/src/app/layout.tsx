import "./globals.css";
import React from "react";
import { AuthProvider } from "../context/AuthContext";
import { Header } from "../components/Header";

// Rendered per request, because each page carries its own nonce. See middleware.ts.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sentinel — Service Reliability & Operations Dashboard",
  description: "Real-time service monitoring, alerting, error tracking, and incident lifecycle management.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#0a0d14] text-slate-100 min-h-screen flex flex-col antialiased">
        <AuthProvider>
          <Header />
          <main className="flex-1 max-w-7xl w-full mx-auto p-6 md:p-8">
            {children}
          </main>
          <footer className="border-t border-slate-800/60 py-6 px-6 text-center text-xs text-slate-500 font-mono">
            Sentinel Monitoring Platform &copy; 2026 — Distributed Operational Telemetry
          </footer>
        </AuthProvider>
      </body>
    </html>
  );
}
