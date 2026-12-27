import React from "react";
import { Block } from "@/components/art/Block";
import { StatusIcon } from "@/components/ui/Status";
import { Scene } from "./Scene";

/** All places are shares of a 640 x 600 picture. `x` and `y` are the middle of a block on the floor. */
const W = 640;
const H = 600;
const place = (x: number, y: number, height: number) => ({ left: `${((x - 101) / W) * 100}%`, top: `${((y - 51 - height) / H) * 100}%`, width: `${(202 / W) * 100}%` });

const State = ({ ok }: { ok: boolean }) => (
  <span className={`flex items-center gap-1.5 ${ok ? "text-ok" : "text-bad"}`}>
    <StatusIcon tone={ok ? "ok" : "bad"} className="h-3.5 w-3.5" />
    {ok ? "Working" : "Down"}
  </span>
);

function Label({ name, x, y, fails = false }: { name: string; x: number; y: number; fails?: boolean }) {
  return (
    <div className="absolute text-[13px] leading-[1.35]" style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }}>
      <span className="block font-medium">{name}</span>
      <span className={fails ? "hero-well block" : "block"}>
        <State ok />
      </span>
      {fails && (
        <span className="hero-ill absolute bottom-0 left-0">
          <State ok={false} />
        </span>
      )}
    </div>
  );
}

const FLOOR = Array.from({ length: 13 }, (_, n) => {
  const at = n * 75 - 450;
  return `M${at} 300L${at + 900} 750M${at + 100} 750L${at + 1000} 300M${at} -150L${at + 900} 300M${at + 100} 300L${at + 1000} -150`;
}).join("");

/** One service fails, a signal reaches the alert, and the service recovers. */
export function HeroArt() {
  return (
    <Scene label="Three services as blocks. Checkout fails and turns red, an alert is sent, and Checkout recovers." replay>
      <div className="hero-scene relative w-full" style={{ aspectRatio: `${W} / ${H}` }}>
        <svg viewBox={`0 0 ${W} ${H}`} className="hero-floor absolute inset-0 h-full w-full" fill="none">
          <path d={FLOOR} stroke="var(--line)" />
          <path d="M300 355L570 220V188" stroke="var(--edge)" strokeWidth="1.5" />
        </svg>
        <div className="hero-signal absolute inset-0">
          <span className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-bad-fill" style={{ left: `${(400 / W) * 100}%`, top: `${(305 / H) * 100}%` }} />
        </div>
        <Block height={215} className="absolute" style={place(145, 278, 215)} />
        <div className="hero-body absolute" style={place(300, 355, 150)}>
          <Block height={150} className="block w-full" />
          <Block height={150} look="failing" className="hero-ill absolute inset-0 w-full" />
        </div>
        <Block height={90} className="absolute" style={place(455, 432, 90)} />
        <Label name="Accounts" x={18} y={345} />
        <Label name="Checkout" x={172} y={422} fails />
        <Label name="Search" x={327} y={499} />
        <div className="absolute right-0 w-[232px] max-w-[52%] rounded border border-edge bg-surface text-[13px] leading-[1.35]" style={{ bottom: `${100 - (188 / H) * 100}%` }}>
          <p className="border-b border-line px-3 py-1.5 text-muted">Alerts, example</p>
          <p className="hero-quiet absolute left-3 top-[38px] text-muted">Nothing to report</p>
          <p className="hero-alert flex gap-2 px-3 pt-2">
            <StatusIcon tone="bad" className="mt-px h-3.5 w-3.5" />
            <span>
              <span className="block font-medium">Checkout is down</span>
              <span className="hidden text-muted sm:inline">3 failed checks in a row</span>
            </span>
          </p>
          <p className="hero-recovery flex gap-2 px-3 pb-2.5 pt-1.5">
            <StatusIcon tone="ok" className="mt-px h-3.5 w-3.5" />
            <span className="font-medium">Checkout is back</span>
          </p>
        </div>
      </div>
    </Scene>
  );
}
