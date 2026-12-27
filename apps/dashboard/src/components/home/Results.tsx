import React from "react";
import { REPORTS } from "./links";
import { Scene } from "./Scene";

const WORKERS = [
  { workers: "1 worker", rate: 117 },
  { workers: "2 workers", rate: 177 },
  { workers: "4 workers", rate: 275 },
];
const LIST = [
  { name: "Before", ms: 2833 },
  { name: "Now", ms: 229 },
];
const CRASHES = 102;

const Source = ({ href, children }: { href: string; children: string }) => (
  <a href={href} className="link text-sm">
    {children}
  </a>
);

/** Every number is in the linked reports, with the conditions it was measured under. */
export function Results() {
  return (
    <section aria-labelledby="results" className="home-section border-t border-line">
      <div className="mx-auto max-w-[1240px] px-5 py-20 md:px-10 lg:py-28">
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
          <h2 id="results" className="home-h2 max-w-[14ch]">
            Numbers you can <em>check yourself</em>
          </h2>
          <p className="border-l border-edge pl-4 text-muted">Measured on one laptop, not in production.</p>
        </div>

        <div className="mt-14 grid gap-x-16 gap-y-16 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <figure className="min-w-0">
            <figcaption className="text-lg">Checks stored per second</figcaption>
            <Scene label="Bar chart. 1 worker: 117 checks a second. 2 workers: 177. 4 workers: 275." className="mt-6">
              <div className="flex h-[340px] items-end gap-3 border-b border-edge sm:h-[420px] sm:gap-5">
                {WORKERS.map(({ workers, rate }, n) => (
                  <div key={workers} className="flex h-full flex-1 flex-col justify-end">
                    <p className="mb-2 text-[40px] font-light leading-none tracking-tight sm:text-[56px]">{rate}</p>
                    <div className="bar-up bar-art" style={{ height: `${(rate / 275) * 80}%`, "--n": n } as React.CSSProperties} />
                  </div>
                ))}
              </div>
              <div className="mt-3 flex gap-3 text-sm text-muted sm:gap-5">
                {WORKERS.map(({ workers }) => (
                  <span key={workers} className="flex-1">
                    {workers}
                  </span>
                ))}
              </div>
            </Scene>
            <p className="mt-5">
              <Source href={`${REPORTS}/PHASE_2_COMPLETION_REPORT.md#4-load-npm-run-testload`}>Report: load</Source>
            </p>
          </figure>

          <div className="space-y-14">
            <figure>
              <figcaption className="text-lg">Loading the service list, with 8.64 million checks stored</figcaption>
              <Scene label="Bar chart. Before: 2,833 milliseconds. Now: 229 milliseconds." className="mt-5">
                <div className="space-y-4">
                  {LIST.map(({ name, ms }, n) => (
                    <div key={name}>
                      <p className="flex items-baseline justify-between">
                        <span className="text-sm text-muted">{name}</span>
                        <span className="text-2xl font-light">{ms.toLocaleString("en")} ms</span>
                      </p>
                      <div className="mt-1.5 h-5 border-l border-edge">
                        <div className={`bar-right h-full ${n === 0 ? "bg-edge" : "bar-art"}`} style={{ width: `${(ms / 2833) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </Scene>
              <p className="mt-4 text-sm text-muted">95% of the requests were faster than this. The goal was 200 ms, so there is still a little to do.</p>
              <p className="mt-2">
                <Source href={`${REPORTS}/PHASE_2_COMPLETION_REPORT.md#3-reads-npm-run-testreads`}>Report: reads</Source>
              </p>
            </figure>

            <figure>
              <figcaption className="text-lg">
                {CRASHES} forced worker crashes, <span className="whitespace-nowrap">0 checks lost or doubled</span>
              </figcaption>
              <svg aria-hidden viewBox="0 0 169 59" className="mt-5 w-full">
                <linearGradient id="crashes" gradientUnits="userSpaceOnUse" x1="0" y1="59" x2="169" y2="0">
                  <stop offset="0" stopColor="var(--art-3)" />
                  <stop offset="0.55" stopColor="var(--art-1)" />
                  <stop offset="1" stopColor="var(--art-2)" />
                </linearGradient>
                <path fill="url(#crashes)" d={Array.from({ length: CRASHES }, (_, n) => `M${(n % 17) * 10} ${Math.floor(n / 17) * 10}h7v7h-7z`).join("")} />
              </svg>
              <p className="mt-4 text-sm text-muted">Each square is one crash, at a random moment.</p>
              <p className="mt-2">
                <Source href={`${REPORTS}/PHASE_2_COMPLETION_REPORT.md`}>Report: crashes</Source>
              </p>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
