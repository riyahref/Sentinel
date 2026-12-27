"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";

export interface Tab {
  href: string;
  label: string;
  isCurrent: boolean;
}

/** Links that look like tabs, so each one has an address and the back button works. The line slides to the open one. */
export function Tabs({ label, tabs }: { label: string; tabs: Tab[] }) {
  const list = useRef<HTMLUListElement>(null);
  const [line, setLine] = useState<{ left: number; width: number } | null>(null);
  const current = tabs.findIndex(({ isCurrent }) => isCurrent);

  useLayoutEffect(() => {
    const measure = () => {
      const item = list.current?.children[current] as HTMLElement | undefined;
      if (item) setLine({ left: item.offsetLeft, width: item.offsetWidth });
    };
    measure();
    // The font arrives after the first picture and changes the widths.
    const observer = new ResizeObserver(measure);
    if (list.current) for (const item of Array.from(list.current.children)) observer.observe(item);
    return () => observer.disconnect();
  }, [current, tabs.length]);

  return (
    <nav aria-label={label} className="relative -mx-4 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <ul ref={list} className="relative flex w-max gap-6">
        {tabs.map(({ href, label, isCurrent }) => (
          <li key={href}>
            <Link href={href} scroll={false} aria-current={isCurrent ? "page" : undefined} className={`flex min-h-[44px] items-center text-sm ${isCurrent ? "font-semibold text-ink" : "font-medium text-muted hover:text-ink"}`}>
              {label}
            </Link>
          </li>
        ))}
        {line && (
          <span
            aria-hidden
            className="absolute bottom-0 left-0 h-0.5 w-px origin-left bg-ink transition-transform duration-200 ease-out"
            style={{ transform: `translateX(${line.left}px) scaleX(${line.width})` }}
          />
        )}
      </ul>
    </nav>
  );
}
