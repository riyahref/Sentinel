import "@/components/home/home.css";
import React, { Suspense } from "react";
import Link from "next/link";
import { BlockColours } from "@/components/art/Block";
import { Brand } from "@/components/shell/Brand";
import { IssuesExample, ReportExample, ServicesExample } from "@/components/home/examples";
import { Closing } from "@/components/home/Closing";
import { Features } from "@/components/home/Features";
import { HeroArt } from "@/components/home/HeroArt";
import { GITHUB } from "@/components/home/links";
import { Results } from "@/components/home/Results";
import { Security } from "@/components/home/Security";
import { EvidenceArt, GroupingArt, TakeoverArt } from "@/components/home/RowArt";

export const metadata = {
  title: "Sentinel: know what broke, and why",
  description: "Sentinel checks your services, groups their errors, and opens an incident with a likely cause and the evidence for it.",
};

/** Without prefetch, because most visitors don't have an account. */
const OpenDashboard = ({ className }: { className: string }) => (
  <Link href="/overview" prefetch={false} className={className}>
    Open dashboard
  </Link>
);

function Row({ id, title, text, art, example, flip = false }: { id: string; title: React.ReactNode; text: React.ReactNode; art: React.ReactNode; example: React.ReactNode; flip?: boolean }) {
  return (
    <section aria-labelledby={id} className="home-section border-t border-line">
      <div className="mx-auto max-w-[1240px] px-5 py-16 md:px-10 lg:py-24">
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
          <h2 id={id} className="home-h2">
            {title}
          </h2>
          <div className="max-w-[52ch] text-[17px] leading-relaxed text-muted lg:self-end">{text}</div>
        </div>
        <div className={`mt-12 grid items-center gap-x-14 gap-y-10 ${flip ? "lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:[&>*:first-child]:order-2" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]"}`}>
          {art}
          {example}
        </div>
      </div>
    </section>
  );
}

/** Public: it asks the API for nothing, and everything on it is invented or in the linked reports. */
export default function HomePage() {
  return (
    <>
      <BlockColours />
      <header className="mx-auto flex h-16 max-w-[1240px] items-center gap-6 px-5 md:px-10">
        <Brand href="/" />
        <nav aria-label="Main" className="ml-auto flex items-center gap-6 text-sm">
          <a href={GITHUB} className="hidden text-muted hover:text-ink sm:block">
            GitHub
          </a>
          <OpenDashboard className="font-medium hover:text-accent" />
        </nav>
      </header>
      <main>
        <section aria-labelledby="hero" className="overflow-hidden">
          <div className="mx-auto grid max-w-[1240px] items-center gap-x-6 gap-y-14 px-5 pb-16 pt-10 md:px-10 lg:min-h-[680px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:pb-20 lg:pt-4">
            <div>
              <h1 id="hero" className="home-h1">
                Know what broke. <em className="lg:block">And why.</em>
              </h1>
              <p className="mt-7 max-w-[44ch] text-lg leading-relaxed text-muted">
                Sentinel checks your services, groups their errors, and opens an incident with a likely cause and the evidence for it.
              </p>
              <div className="mt-9 flex flex-wrap gap-3">
                <OpenDashboard className="btn btn-primary min-h-[46px] px-5 text-[15px] sm:px-6" />
                <a href={GITHUB} className="btn min-h-[46px] rounded-full bg-transparent px-4 sm:px-6 text-[15px]">
                  View on GitHub
                </a>
              </div>
            </div>
            <HeroArt />
          </div>
        </section>

        {/* A boundary for each section lets the browser react to people in between. */}
        <Suspense>
          <Row
            id="checks"
            title={<>Checks that <em>survive crashes</em></>}
            text={<p>The result of a check waits in a queue until it is stored. If a worker stops halfway, another one takes over, and nothing counts twice. Each bar is one day, and days without data stay empty.</p>}
            art={<TakeoverArt />}
            example={<ServicesExample />}
          />
        </Suspense>
        <Suspense>
          <Row
            id="errors"
            flip
            title={<>Many errors, <em>one issue</em></>}
            text={<p>Errors from the same place become one issue with a count and a stack trace. If one comes back after you resolved it, Sentinel says so.</p>}
            art={<GroupingArt />}
            example={<IssuesExample />}
          />
        </Suspense>
        <Suspense>
          <Row
            id="causes"
            title={<>Causes with <em>evidence</em></>}
            text={
              <>
                <p>About a minute after an incident opens, fixed rules name a likely cause and show what it rests on. They can be wrong, so the evidence is always there to check.</p>
                <p className="mt-3">
                  <span className="tag mr-1.5">Experimental</span> If you switch it on, an AI model looks deeper.
                </p>
              </>
            }
            art={<EvidenceArt />}
            example={<ReportExample />}
          />
        </Suspense>
        <Suspense>
          <Features />
        </Suspense>
        <Suspense>
          <Results />
        </Suspense>
        <Suspense>
          <Security />
        </Suspense>
        <Suspense>
          <Closing />
        </Suspense>
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-muted md:px-10">
          <Brand href="/" />
          <a href={GITHUB} className="hover:text-ink">
            Source code on GitHub
          </a>
        </div>
      </footer>
    </>
  );
}
