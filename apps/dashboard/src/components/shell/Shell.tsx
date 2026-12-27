"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { useAuth } from "@/context/AuthContext";
import { LiveProvider } from "@/context/LiveContext";
import { ReconnectingNotice } from "./LiveStatus";
import { Sidebar, TopBar } from "./Navigation";
import { QuickSearch } from "./QuickSearch";

/** Everything around a screen. Without a session only the sign-in page is shown. */
export function Shell({ children }: { children: React.ReactNode }) {
  const { user, isUnreachable } = useAuth();
  const onLoginPage = usePathname() === "/login";
  if (onLoginPage) return <main className="min-h-dvh px-4">{children}</main>;
  if (!user) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-8 md:px-8">
        {isUnreachable ? (
          <ErrorNotice title="Sentinel doesn't answer." message="This page tries again every few seconds. If it stays like this, check whether the Sentinel server is running." />
        ) : (
          <Loading label="Loading">
            <Skeleton className="h-8 w-64 max-w-full" />
          </Loading>
        )}
      </main>
    );
  }
  return (
    <LiveProvider key={user.id}>
      <SignedIn>{children}</SignedIn>
    </LiveProvider>
  );
}

function SignedIn({ children }: { children: React.ReactNode }) {
  const [isSearching, setIsSearching] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      // Another dialog is open, and what was typed there must not get lost.
      if (!document.querySelector("dialog[open]")) setIsSearching(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const search = () => setIsSearching(true);
  return (
    <div className="lg:flex">
      <a href="#content" className="sr-only z-30 rounded-md bg-ink px-4 py-2 text-sm font-semibold text-canvas focus:not-sr-only focus:fixed focus:left-4 focus:top-3">
        Skip to the content
      </a>
      <Sidebar onSearch={search} />
      <TopBar onSearch={search} />
      <main id="content" tabIndex={-1} className="min-w-0 flex-1 px-4 pb-16 pt-6 outline-none md:px-6 lg:px-10 lg:pt-9">
        <div className="mx-auto max-w-[1080px]">
          <ReconnectingNotice />
          {children}
        </div>
      </main>
      {isSearching && <QuickSearch onClose={() => setIsSearching(false)} />}
    </div>
  );
}
