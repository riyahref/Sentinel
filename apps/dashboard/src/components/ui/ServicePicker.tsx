"use client";

import React, { useEffect, useState } from "react";
import { Service, fetchServices } from "@/lib/api";
import { messageOf } from "@/lib/format";

/** A list of all services with a box for each, and a search once there are many. */
export function ServicePicker({ chosen, onChange, without, most }: { chosen: string[]; onChange: (ids: string[]) => void; without?: string; most: number }) {
  const [services, setServices] = useState<Service[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  // Those come first. The order stays while someone chooses, so no row moves away from the pointer.
  const [chosenBefore] = useState(() => new Set(chosen));
  useEffect(() => {
    fetchServices().then(
      (all) => setServices(all.filter(({ id }) => id !== without).sort((a, b) => Number(chosenBefore.has(b.id)) - Number(chosenBefore.has(a.id)) || a.name.localeCompare(b.name))),
      (problem) => setError(messageOf(problem))
    );
  }, [without, chosenBefore]);

  if (error) return <p role="alert" className="text-sm text-bad">{error}</p>;
  if (!services) return <p role="status" className="text-sm text-muted">Loading the services…</p>;
  if (services.length === 0) return <p className="text-sm text-muted">There is no other service yet.</p>;
  const shown = services.filter(({ name }) => name.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <div>
      {services.length > 8 && <input type="search" aria-label="Find a service" placeholder="Find a service" value={text} onChange={(event) => setText(event.target.value)} className="field mb-2" />}
      <ul className="max-h-60 overflow-y-auto rounded-md border border-line">
        {shown.map(({ id, name }) => {
          const isChosen = chosen.includes(id);
          return (
            <li key={id}>
              <label className="flex min-h-[38px] cursor-pointer items-center gap-3 px-3 text-sm hover:bg-sunken">
                <input type="checkbox" checked={isChosen} disabled={!isChosen && chosen.length >= most} onChange={() => onChange(isChosen ? chosen.filter((other) => other !== id) : [...chosen, id])} className="h-4 w-4 accent-[var(--accent)]" />
                {name}
              </label>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[13px] text-muted">{chosen.length === 0 ? "None chosen" : `${chosen.length} chosen`}{chosen.length >= most && `, which is the most possible`}</p>
    </div>
  );
}
