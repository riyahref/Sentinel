"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Modal } from "@/components/Dialog";
import { StatusIcon } from "@/components/ui/Status";
import { Service, fetchServices } from "@/lib/api";
import { messageOf } from "@/lib/format";
import { describeService } from "@/lib/serviceStatus";
import { PAGES } from "./pages";

const MOST_SHOWN = 8;

/** Ctrl+K: type a part of a name, choose with the arrow keys, open with Enter. */
export function QuickSearch({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [services, setServices] = useState<Service[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let isStopped = false;
    fetchServices().then(
      (loaded) => !isStopped && setServices(loaded),
      (problem) => !isStopped && setError(messageOf(problem))
    );
    return () => {
      isStopped = true;
    };
  }, []);

  const results = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (...texts: string[]) => words.every((word) => texts.join(" ").toLowerCase().includes(word));
    const pages = PAGES.filter(({ label }) => matches(label)).map(({ href, label, Icon }) => ({
      href, label, hint: "Page", icon: <Icon aria-hidden className="h-[18px] w-[18px] shrink-0 text-muted" />,
    }));
    const found = (services ?? [])
      .filter(({ name, url }) => matches(name, url))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((service) => {
        const { tone, label } = describeService(service);
        return { href: `/services/${service.id}`, label: service.name, hint: label, icon: <StatusIcon tone={tone} /> };
      });
    return (words.length > 0 ? [...found, ...pages] : [...pages, ...found]).slice(0, MOST_SHOWN);
  }, [text, services]);

  const open = (href: string) => {
    onClose();
    router.push(href);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length > 0) setActive((active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (event.key === "Enter" && results[active]) {
      event.preventDefault();
      open(results[active].href);
    }
  };

  return (
    <Modal title="Search" onClose={onClose} className="mt-[10vh] max-w-lg">
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search aria-hidden className="h-[18px] w-[18px] shrink-0 text-muted" />
        <input
          type="text"
          role="combobox"
          aria-label="Search services and pages"
          aria-expanded={results.length > 0}
          aria-controls="search-results"
          aria-activedescendant={results[active] ? `search-result-${active}` : undefined}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="Search services and pages"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-14 w-full bg-transparent text-base outline-none placeholder:text-muted"
        />
        <button type="button" onClick={onClose} className="btn btn-small">
          Close
        </button>
      </div>
      <ul id="search-results" role="listbox" aria-label="Results" className="p-2">
        {results.map(({ href, label, hint, icon }, n) => (
          <li
            key={href}
            id={`search-result-${n}`}
            role="option"
            aria-selected={n === active}
            onPointerMove={() => setActive(n)}
            onClick={() => open(href)}
            className={`flex min-h-[42px] cursor-pointer items-center gap-3 rounded-md px-3 text-sm ${n === active ? "bg-accent-soft" : ""}`}
          >
            {icon}
            <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
            <span className="shrink-0 text-[13px] text-muted">{hint}</span>
          </li>
        ))}
      </ul>
      <p role="status" className="px-5 pb-4 text-sm text-muted empty:hidden">
        {error ? `The services can't be searched right now. ${error}` : !services ? "Loading the services…" : results.length === 0 ? `Nothing is called “${text}”.` : ""}
      </p>
    </Modal>
  );
}
