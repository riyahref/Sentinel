"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Menu, Search, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { LiveStatus } from "./LiveStatus";
import { ThemeSwitch } from "./ThemeSwitch";
import { PAGES } from "./pages";

function Brand() {
  return (
    <Link href="/" className="inline-flex items-center gap-2 text-base font-bold tracking-tight">
      {/* Three days: good, good, and one that needs a look. */}
      <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
        <rect x="0" y="0" width="4" height="16" rx="1" fill="var(--ink)" />
        <rect x="6" y="0" width="4" height="16" rx="1" fill="var(--ink)" />
        <rect x="12" y="0" width="4" height="7" rx="1" fill="var(--accent-ink)" />
        <rect x="12" y="9" width="4" height="7" rx="1" fill="var(--ink)" />
      </svg>
      Sentinel
    </Link>
  );
}

function PageLinks({ onOpen }: { onOpen?: () => void }) {
  const path = usePathname() ?? "/";
  return (
    <ul className="space-y-0.5">
      {PAGES.map(({ href, label, Icon, isCurrent }) => {
        const current = isCurrent(path);
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onOpen}
              aria-current={current ? "page" : undefined}
              className={`flex min-h-[40px] items-center gap-3 rounded-md px-3 text-sm ${current ? "bg-sunken font-semibold text-ink" : "font-medium text-muted hover:bg-sunken hover:text-ink"}`}
            >
              <Icon aria-hidden className="h-[18px] w-[18px]" />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Account() {
  const { user, logout } = useAuth();
  return (
    <div className="space-y-3">
      <div className="px-3 text-[13px] leading-5">
        <p className="truncate font-medium" title={user?.email}>
          {user?.email}
        </p>
        <p className="text-muted">{user?.role === "admin" ? "Admin" : "Viewer, can look but not change"}</p>
      </div>
      <button type="button" onClick={() => void logout()} className="flex min-h-[40px] w-full items-center gap-3 rounded-md px-3 text-sm font-medium text-muted hover:bg-sunken hover:text-ink">
        <LogOut aria-hidden className="h-[18px] w-[18px]" />
        Sign out
      </button>
      <div className="px-3">
        <ThemeSwitch />
      </div>
    </div>
  );
}

export function Sidebar({ onSearch }: { onSearch: () => void }) {
  return (
    <div className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-line bg-surface px-3 py-5 lg:flex">
      <div className="flex items-center justify-between px-3">
        <Brand />
        <LiveStatus />
      </div>
      <button type="button" onClick={onSearch} className="mt-5 flex min-h-[38px] items-center gap-2 rounded-md border border-edge px-3 text-sm text-muted hover:bg-sunken">
        <Search aria-hidden className="h-4 w-4" />
        Search
        <kbd className="ml-auto font-sans text-xs">Ctrl K</kbd>
      </button>
      <nav aria-label="Main" className="mt-4 flex-1">
        <PageLinks />
      </nav>
      <Account />
    </div>
  );
}

/** Phones and tablets: a bar with a menu that opens below it. */
export function TopBar({ onSearch }: { onSearch: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const path = usePathname();
  useEffect(() => setIsOpen(false), [path]);

  const closeOnEscape = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape" || !isOpen) return;
    setIsOpen(false);
    button.current?.focus();
  };
  return (
    <div onKeyDown={closeOnEscape} className="sticky top-0 z-20 border-b border-line bg-surface lg:hidden">
      <div className="flex h-14 items-center gap-1 px-4 md:px-6">
        <Brand />
        <span className="ml-auto mr-2">
          <LiveStatus />
        </span>
        <button type="button" onClick={onSearch} aria-label="Search" className="flex h-10 w-10 items-center justify-center rounded-md hover:bg-sunken">
          <Search aria-hidden className="h-5 w-5" />
        </button>
        <button
          ref={button}
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          aria-controls="menu"
          aria-label="Menu"
          className="-mr-2 flex h-10 w-10 items-center justify-center rounded-md hover:bg-sunken"
        >
          {isOpen ? <X aria-hidden className="h-5 w-5" /> : <Menu aria-hidden className="h-5 w-5" />}
        </button>
      </div>
      {isOpen && (
        <div id="menu" className="animate-appear absolute inset-x-0 top-full max-h-[calc(100dvh-3.5rem)] space-y-4 overflow-y-auto border-b border-line bg-surface px-3 py-4 shadow-lg md:px-5">
          <nav aria-label="Main">
            <PageLinks onOpen={() => setIsOpen(false)} />
          </nav>
          <div className="border-t border-line pt-4">
            <Account />
          </div>
        </div>
      )}
    </div>
  );
}
