import React from "react";
import { Block } from "@/components/art/Block";
import { REPORTS } from "./links";
import { Scene } from "./Scene";

/** From the outside to the inside, as in the picture from top to bottom. */
const LAYERS = [
  { name: "Sign-in and roles", text: "Sessions can be ended at any time, and repeated sign-in attempts are slowed down." },
  { name: "Blocked internal addresses", text: "A check can't reach private networks, not even through a redirect, unless the server allows it." },
  { name: "Separate database roles", text: "The part that works with AI can't read accounts, sessions or keys." },
  { name: "Secrets removed before AI", text: "Known patterns of passwords, keys and emails are taken out before anything is sent." },
];

/** Shares of a 420 x 430 stage. */
const at = (n: number) => ({ left: "14%", top: `${((255 - (LAYERS.length - 1 - n) * 82) / 430) * 100}%`, width: "72%" });

export function Security() {
  return (
    <section aria-labelledby="security" className="home-section border-t border-line">
      <div className="mx-auto grid max-w-[1240px] items-center gap-x-14 gap-y-12 px-5 py-16 md:px-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:py-24">
        <div>
          <h2 id="security" className="home-h2">
            One layer <em>behind another</em>
          </h2>
          <ol className="mt-10 divide-y divide-line border-y border-line">
            {LAYERS.map(({ name, text }) => (
              <li key={name} className="grid gap-x-8 gap-y-1 py-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                <h3 className="text-[17px] font-medium">{name}</h3>
                <p className="leading-relaxed text-muted">{text}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6">
            <a href={`${REPORTS}/SECURITY_AND_RELIABILITY_DESIGN.md`} className="link text-sm">Security design</a>
          </p>
        </div>
        <Scene label="Four stacked layers move apart.">
          <div className="relative mx-auto w-full max-w-[420px]" style={{ aspectRatio: "420 / 430" }}>
            {/* The lowest one first, so each layer covers the one below. */}
            {LAYERS.map((_, n) => LAYERS.length - 1 - n).map((n) => (
              <div key={n} className="shield absolute" style={{ ...at(n), "--n": LAYERS.length - 1 - n } as React.CSSProperties}>
                <Block height={24} className="block w-full" />
              </div>
            ))}
          </div>
        </Scene>
      </div>
    </section>
  );
}
