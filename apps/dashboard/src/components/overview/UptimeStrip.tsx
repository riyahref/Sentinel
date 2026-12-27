"use client";

import React, { memo, useMemo, useState } from "react";
import { DailyCounts } from "@/lib/api";
import { LOCALE, formatShare } from "@/lib/format";

const HEIGHT = 26;
const DAY_MS = 86_400_000;
/** From this share of failed checks on, a day counts as bad and not only as disturbed. */
const BAD_SHARE = 0.05;

/** One for all, because making one takes longer than everything else in a row. */
const DAY_FORMAT = new Intl.DateTimeFormat(LOCALE, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const dayOf = (from: string, index: number) => new Date(Date.parse(from) + index * DAY_MS);
const dayName = (from: string, index: number, count: number) => {
  const name = DAY_FORMAT.format(dayOf(from, index));
  return index === count - 1 ? `${name}, today so far` : name;
};

function describeDay(total: number, ok: number): { uptime: string; checks: string } {
  if (total === 0) return { uptime: "No data", checks: "No checks ran on this day" };
  const failed = total - ok;
  return {
    uptime: `${formatShare(ok, total)} uptime`,
    checks: failed === 0 ? `All ${total.toLocaleString(LOCALE)} checks succeeded` : `${failed.toLocaleString(LOCALE)} of ${total.toLocaleString(LOCALE)} checks failed`,
  };
}

/** The part of a bar that stands for failures. A root, because otherwise one bad hour in a day could not be seen. */
const failedHeight = (share: number) => Math.min(HEIGHT, Math.round(2 + (HEIGHT - 2) * Math.sqrt(share)));

/** The bars of one state as one shape, so a strip has 4 elements instead of 60. */
function drawBars({ total, ok }: DailyCounts, pitch: number) {
  const width = pitch - 2;
  const paths = { ok: "", warn: "", bad: "", none: "" };
  total.forEach((checks, n) => {
    const x = n * pitch;
    if (checks === 0) {
      // A low outline: neither the height nor the filling of a day with checks.
      paths.none += `M${x + 0.5} ${HEIGHT - 6.5}h${width - 1}v6h${1 - width}z`;
      return;
    }
    const share = (checks - ok[n]) / checks;
    const failed = share === 0 ? 0 : failedHeight(share);
    if (failed > 0) paths[share >= BAD_SHARE ? "bad" : "warn"] += `M${x} 0h${width}v${failed}h${-width}z`;
    const top = failed === 0 ? 0 : failed + 2;
    if (top < HEIGHT) paths.ok += `M${x} ${top}h${width}V${HEIGHT}h${-width}z`;
  });
  return paths;
}

/**
 * The last 30 days of a service, one bar each. The failed share hangs from the top of its bar, separated by a gap.
 * With a pointer, a finger or the arrow keys, each day tells its numbers.
 */
export const UptimeStrip = memo(function UptimeStrip({ name, from, counts, pitch }: { name: string; from: string; counts: DailyCounts; pitch: number }) {
  const [active, setActive] = useState<number | null>(null);
  const count = counts.total.length;
  const width = count * pitch - 2;
  const paths = useMemo(() => drawBars(counts, pitch), [counts, pitch]);

  const indexAt = (event: React.PointerEvent<HTMLElement>) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    return Math.min(count - 1, Math.max(0, Math.floor((event.clientX - left) / pitch)));
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    const current = active ?? count - 1;
    const next = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1, ArrowUp: current + 1, Home: 0, End: count - 1 }[event.key];
    if (event.key === "Escape") setActive(null);
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(count - 1, Math.max(0, next)));
  };

  const shown = active ?? count - 1;
  const day = describeDay(counts.total[shown], counts.ok[shown]);
  const center = shown * pitch + (pitch - 2) / 2;
  return (
    <span
      role="slider"
      tabIndex={0}
      aria-label={`Last ${count} days of ${name}`}
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={shown + 1}
      aria-valuetext={`${dayName(from, shown, count)}: ${day.uptime}. ${day.checks}`}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((current) => current ?? count - 1)}
      onBlur={() => setActive(null)}
      onPointerDown={(event) => setActive(indexAt(event))}
      onPointerMove={(event) => setActive(indexAt(event))}
      onPointerLeave={(event) => {
        // A finger leaves when it is lifted. What it chose stays until something else is touched.
        if (event.pointerType === "mouse" && document.activeElement !== event.currentTarget) setActive(null);
      }}
      className="relative z-[1] block cursor-default touch-pan-y"
      style={{ width, height: HEIGHT }}
    >
      <svg aria-hidden width={width} height={HEIGHT} className="block">
        <path d={paths.ok} fill="var(--ok-fill)" />
        <path d={paths.warn} fill="var(--warn-fill)" />
        <path d={paths.bad} fill="var(--bad-fill)" />
        <path d={paths.none} fill="none" stroke="var(--edge)" />
        {active !== null && <rect x={active * pitch - 1} y={HEIGHT - 1.5} width={pitch} height={1.5} fill="var(--ink)" />}
      </svg>
      {active !== null && (
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-full z-10 mb-2 w-max rounded-md border border-edge bg-sunken px-3 py-2 text-left text-[13px] leading-5 text-ink"
          // Near an edge of the strip the box moves inwards, so it never leaves the screen.
          style={{ left: center, transform: `translateX(${-(center / width) * 100}%)` }}
        >
          <span className="block font-semibold">{dayName(from, active, count)}</span>
          <span className="block">{day.uptime}</span>
          <span className="block text-muted">{day.checks}</span>
        </span>
      )}
    </span>
  );
});

/** What the bars mean, with the same shapes. */
export function StripLegend() {
  const bar = (paths: React.ReactNode) => (
    <svg aria-hidden width="4" height="14" viewBox="0 0 4 14" className="shrink-0">
      {paths}
    </svg>
  );
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-muted">
      <li className="flex items-center gap-2">{bar(<rect width="4" height="14" fill="var(--ok-fill)" />)}Every check succeeded</li>
      <li className="flex items-center gap-2">
        {bar(<><rect width="4" height="3" fill="var(--warn-fill)" /><rect y="5" width="4" height="9" fill="var(--ok-fill)" /></>)}
        Some checks failed
      </li>
      <li className="flex items-center gap-2">
        {bar(<><rect width="4" height="8" fill="var(--bad-fill)" /><rect y="10" width="4" height="4" fill="var(--ok-fill)" /></>)}
        5% or more failed
      </li>
      <li className="flex items-center gap-2">{bar(<rect x="0.5" y="8.5" width="3" height="5" fill="none" stroke="var(--edge)" />)}No data</li>
      <li>Each bar is one day in UTC.</li>
    </ul>
  );
}
