"use client";

import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Deploy, Incident, ServiceMetrics } from "@/lib/api";
import { LOCALE, formatExact, formatMoment, formatMs, plural } from "@/lib/format";
import { whatHappened } from "@/lib/rules";

const PLOT = 220;
/** Above the plot, for the flags of the deploys. */
const TOP = 26;
/** Below it, a lane with the failed checks. */
const LANE = 14;
const LANE_GAP = 8;
const AXIS = 26;
const LEFT = 52;
const RIGHT = 6;
const HEIGHT = TOP + PLOT + LANE_GAP + LANE + AXIS;

type Point = ServiceMetrics["series"][number];

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** 12.5 ms or 1.25 s would be rounded on the axis, and then be wrong. */
const isReadable = (step: number) => Number.isInteger(step) && (step < 1000 || step % 100 === 0);

/** Four round steps that reach above the highest value. */
function scaleFor(highest: number): number[] {
  const rough = Math.max(highest * 1.08, 20) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 1.25, 1.5, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough && isReadable(n))!;
  return [0, 1, 2, 3, 4].map((n) => n * step);
}

/** Steps without checks end a line, so nobody takes a gap for a measurement. */
function drawLine(points: Point[], x: (n: number) => number, y: (ms: number) => number) {
  let line = "";
  let area = "";
  const dots: Array<[number, number]> = [];
  for (let n = 0; n < points.length; n++) {
    if (points[n].p95 === null) continue;
    const start = n;
    let run = "";
    for (; n < points.length && points[n].p95 !== null; n++) run += `${run ? "L" : "M"}${x(n).toFixed(1)} ${y(points[n].p95!).toFixed(1)}`;
    const end = n - 1;
    if (end === start) dots.push([x(start), y(points[start].p95!)]);
    line += run;
    area += `${run}L${x(end).toFixed(1)} ${TOP + PLOT}L${x(start).toFixed(1)} ${TOP + PLOT}Z`;
  }
  return { line, area, dots };
}

const clock = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" });

/** At round local times: every few hours of a day, or at midnight. */
function timeTicks(from: number, to: number, range: ServiceMetrics["range"], room: number): Array<{ at: number; text: string }> {
  const most = Math.max(2, Math.floor(room / 74));
  const isDay = range === "24h";
  const every = isDay ? [2, 3, 4, 6, 8, 12].find((hours) => 24 / hours <= most) ?? 12 : [1, 2, 3, 5, 7, 10].find((days) => (range === "7d" ? 7 : 30) / days <= most) ?? 15;
  const tick = new Date(from);
  tick.setHours(isDay ? Math.ceil((tick.getHours() + 1) / every) * every : 24, 0, 0, 0);
  const ticks = [];
  while (tick.getTime() < to) {
    ticks.push({ at: tick.getTime(), text: isDay ? clock.format(tick) : day.format(tick) });
    if (isDay) tick.setHours(tick.getHours() + every);
    else tick.setDate(tick.getDate() + every);
  }
  return ticks;
}

interface Props {
  metrics: ServiceMetrics;
  incidents: Incident[];
  deploys: Deploy[];
}

/**
 * Response times with what happened around them: incidents as shaded times, deploys as flags, failed checks in a lane
 * of their own. The pointer, a finger or the arrow keys read out each step. The same numbers are in a table below.
 */
export function ResponseChart({ metrics, incidents, deploys }: Props) {
  const [box, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const { series, range } = metrics;
  const start = Date.parse(series[0].t);
  const step = series.length > 1 ? Date.parse(series[1].t) - start : 300_000;
  const end = start + series.length * step;
  const inner = Math.max(0, width - LEFT - RIGHT);
  const slot = inner / series.length;

  const highest = useMemo(() => Math.max(0, ...series.map(({ p95 }) => p95 ?? 0)), [series]);
  const scale = useMemo(() => scaleFor(highest), [highest]);
  const xOf = (time: number) => LEFT + ((Math.min(end, Math.max(start, time)) - start) / (end - start)) * inner;
  const drawing = useMemo(
    () => drawLine(series, (n) => LEFT + (n + 0.5) * slot, (ms) => TOP + PLOT - (ms / scale[4]) * PLOT),
    [series, scale, slot]
  );
  const failures = useMemo(() => {
    const barWidth = Math.max(2, slot - (slot > 4 ? 1 : 0));
    return series.map(({ total, ok }, n) => (total > ok ? `M${(LEFT + (n + 0.5) * slot - barWidth / 2).toFixed(1)} ${TOP + PLOT + LANE_GAP}h${barWidth.toFixed(1)}v${LANE}h-${barWidth.toFixed(1)}z` : "")).join("");
  }, [series, slot]);

  const shownIncidents = incidents.filter(({ opened_at, resolved_at }) => Date.parse(opened_at) < end && (!resolved_at || Date.parse(resolved_at) > start));
  const shownDeploys = deploys.filter(({ deployed_at }) => Date.parse(deployed_at) >= start && Date.parse(deployed_at) < end);

  if (highest === 0 && series.every(({ total }) => total === 0)) {
    return <p className="flex h-40 items-center justify-center rounded-lg border border-dashed border-line px-4 text-sm text-muted">No checks ran in this time.</p>;
  }

  const describe = (n: number) => {
    const { t, total, ok, p95 } = series[n];
    const from = Date.parse(t);
    return {
      time: formatMoment(t),
      response: p95 === null ? "No checks" : `${metrics.latency.estimated ? "~" : ""}${formatMs(p95)}`,
      checks: total === 0 ? "" : ok === total ? `All ${plural(total, "check")} succeeded` : `${(total - ok).toLocaleString(LOCALE)} of ${plural(total, "check")} failed`,
      deploys: shownDeploys.filter(({ deployed_at }) => Math.floor((Date.parse(deployed_at) - from) / step) === 0),
      incidents: shownIncidents.filter(({ opened_at, resolved_at }) => Date.parse(opened_at) < from + step && (!resolved_at || Date.parse(resolved_at) > from)),
    };
  };
  const last = series.length - 1;
  const onKeyDown = (event: React.KeyboardEvent) => {
    const now = active ?? last;
    const next = { ArrowLeft: now - 1, ArrowRight: now + 1, PageUp: now - 12, PageDown: now + 12, Home: 0, End: last }[event.key];
    if (event.key === "Escape") setActive(null);
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  };
  const point = (event: React.PointerEvent<HTMLElement>) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    setActive(Math.min(last, Math.max(0, Math.floor((event.clientX - left - LEFT) / slot))));
  };
  const shown = describe(Math.min(last, active ?? last));
  const activeX = active === null ? 0 : LEFT + (Math.min(last, active) + 0.5) * slot;

  return (
    <div>
      <div
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label="Response time"
        aria-valuemin={1}
        aria-valuemax={series.length}
        aria-valuenow={(active ?? last) + 1}
        aria-valuetext={[shown.time, shown.response, shown.checks].filter(Boolean).join(", ")}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        onPointerDown={point}
        onPointerMove={point}
        onPointerLeave={(event) => event.pointerType === "mouse" && setActive(null)}
        className="relative cursor-default touch-pan-y"
        style={{ height: HEIGHT }}
      >
        {width > 0 && (
          <svg aria-hidden width={width} height={HEIGHT} className="block text-[12px]">
            <defs>
              <linearGradient id={`${id}fill`} x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="var(--art-3)" stopOpacity="0.24" />
                <stop offset="1" stopColor="var(--art-3)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {shownIncidents.map(({ id: key, opened_at, resolved_at }) => {
              const x = xOf(Date.parse(opened_at));
              return <rect key={key} x={x} y={TOP} width={Math.max(2, xOf(resolved_at ? Date.parse(resolved_at) : end) - x)} height={PLOT} fill="var(--bad-soft)" />;
            })}
            {scale.map((ms) => {
              const y = TOP + PLOT - (ms / scale[4]) * PLOT;
              return (
                <g key={ms}>
                  <line x1={LEFT} x2={width - RIGHT} y1={y} y2={y} stroke={ms === 0 ? "var(--edge)" : "var(--line)"} />
                  <text x={LEFT - 8} y={y + 4} textAnchor="end" fill="var(--muted)">{formatMs(ms)}</text>
                </g>
              );
            })}
            {timeTicks(start, end, range, inner).map(({ at, text }) => {
              const x = xOf(at);
              return x > width - 24 || x < LEFT + 12 ? null : <text key={at} x={x} y={HEIGHT - 6} textAnchor="middle" fill="var(--muted)">{text}</text>;
            })}
            <g key={range} className="animate-appear">
              <path d={drawing.area} fill={`url(#${id}fill)`} />
              <path d={drawing.line} fill="none" stroke="var(--art-3)" strokeWidth={1.75} strokeLinejoin="round" />
              {drawing.dots.map(([x, y]) => <circle key={x} cx={x} cy={y} r={2.5} fill="var(--art-3)" />)}
            </g>
            <line x1={LEFT} x2={width - RIGHT} y1={TOP + PLOT + LANE_GAP + LANE} y2={TOP + PLOT + LANE_GAP + LANE} stroke="var(--line)" />
            <path d={failures} fill="var(--bad-fill)" />
            {shownDeploys.map(({ id: key, deployed_at }) => {
              const x = xOf(Date.parse(deployed_at));
              return (
                <g key={key}>
                  <line x1={x} x2={x} y1={10} y2={TOP + PLOT} stroke="var(--art-2)" strokeDasharray="2 3" />
                  <path d={`M${x} 4l6 6l-6 6l-6 -6z`} fill="var(--art-2)" />
                </g>
              );
            })}
            {active !== null && (
              <g>
                <line x1={activeX} x2={activeX} y1={TOP} y2={TOP + PLOT + LANE_GAP + LANE} stroke="var(--ink)" strokeOpacity="0.6" />
                {series[active]?.p95 != null && <circle cx={activeX} cy={TOP + PLOT - (series[active].p95! / scale[4]) * PLOT} r={4} fill="var(--art-3)" stroke="var(--surface)" strokeWidth={2} />}
              </g>
            )}
          </svg>
        )}
        {active !== null && width > 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute top-0 z-10 w-max max-w-[260px] rounded-md border border-edge bg-sunken px-3 py-2 text-[13px] leading-5"
            style={activeX > width / 2 ? { right: width - activeX + 12 } : { left: activeX + 12 }}
          >
            <p className="text-muted first-letter:uppercase">{shown.time}</p>
            <p className="font-semibold">{shown.response}</p>
            {shown.checks && <p className={shown.checks.startsWith("All") ? "text-muted" : "text-bad"}>{shown.checks}</p>}
            {shown.deploys.map(({ id: key, version }) => <p key={key} className="truncate">Deploy {version}</p>)}
            {shown.incidents.map(({ id: key, summary }) => <p key={key} className="text-bad">Incident: {whatHappened(summary)}</p>)}
          </div>
        )}
      </div>
      <Legend hasIncidents={shownIncidents.length > 0} hasDeploys={shownDeploys.length > 0} hasFailures={failures !== ""} />
      <StepTable metrics={metrics} />
    </div>
  );
}

function Legend({ hasIncidents, hasDeploys, hasFailures }: { hasIncidents: boolean; hasDeploys: boolean; hasFailures: boolean }) {
  const mark = (shape: React.ReactNode) => <svg aria-hidden width="14" height="12" className="shrink-0">{shape}</svg>;
  return (
    <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
      <li className="flex items-center gap-2">{mark(<path d="M0 6h14" stroke="var(--art-3)" strokeWidth="2" />)}Response time, p95</li>
      {hasFailures && <li className="flex items-center gap-2">{mark(<path d="M2 0h3v12h-3zM8 0h3v12h-3z" fill="var(--bad-fill)" />)}Failed checks</li>}
      {hasIncidents && <li className="flex items-center gap-2">{mark(<rect x="0.5" y="0.5" width="13" height="11" fill="var(--bad-soft)" stroke="var(--bad-fill)" strokeOpacity="0.4" />)}Incident</li>}
      {hasDeploys && <li className="flex items-center gap-2">{mark(<path d="M7 0l6 6l-6 6l-6 -6z" fill="var(--art-2)" />)}Deploy</li>}
    </ul>
  );
}

/** Drawn only when it is opened, because it can have hundreds of rows. */
function StepTable({ metrics }: { metrics: ServiceMetrics }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <details className="mt-3 text-sm" onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary className="w-max cursor-pointer text-muted hover:text-ink">Show as a table</summary>
      {isOpen && (
        <div tabIndex={0} role="region" aria-label="Response times as a table" className="mt-2 max-h-72 overflow-y-auto rounded-md border border-line">
          <table className="w-full text-left text-[13px]">
            <thead className="sticky top-0 bg-sunken text-muted">
              <tr>
                <th className="px-3 py-1.5 font-medium">From</th>
                <th className="px-3 py-1.5 text-right font-medium">p95</th>
                <th className="px-3 py-1.5 text-right font-medium">Checks</th>
                <th className="px-3 py-1.5 text-right font-medium">Failed</th>
              </tr>
            </thead>
            <tbody>
              {[...metrics.series].reverse().map(({ t, total, ok, p95 }) => (
                <tr key={t} className="border-t border-line">
                  <td className="px-3 py-1.5">{formatExact(t)}</td>
                  <td className="px-3 py-1.5 text-right">{p95 === null ? "–" : formatMs(p95)}</td>
                  <td className="px-3 py-1.5 text-right">{total.toLocaleString(LOCALE)}</td>
                  <td className="px-3 py-1.5 text-right">{(total - ok).toLocaleString(LOCALE)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
