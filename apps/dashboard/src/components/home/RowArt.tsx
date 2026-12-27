import React from "react";
import { Block } from "@/components/art/Block";
import { Scene } from "./Scene";

const Stage = ({ children }: { children: React.ReactNode }) => (
  <div className="relative mx-auto w-full max-w-[260px] sm:max-w-[340px]" style={{ aspectRatio: "340 / 380" }}>
    {children}
  </div>
);
/** Shares of the 340 x 380 stage. */
const at = (x: number, y: number, width: number) => ({ left: `${(x / 340) * 100}%`, top: `${(y / 380) * 100}%`, width: `${(width / 340) * 100}%` });

/** The worker on the left is gone. What it had taken is on the one on the right. */
export function TakeoverArt() {
  return (
    <Scene label="One of two workers disappears, and the checks it had taken move to the other one.">
      <Stage>
        <Block height={90} look="outline" className="absolute" style={at(0, 110, 170)} />
        <div className="fade-out absolute" style={at(0, 110, 170)}>
          <Block height={90} look="failing" className="block w-full" />
        </div>
        <Block height={110} className="absolute" style={at(160, 180, 180)} />
        {[0, 1, 2].map((n) => (
          <div key={n} className="slab absolute" style={{ ...at(175, 156 - n * 34, 150), "--n": n } as React.CSSProperties}>
            <Block height={16} className="block w-full" />
          </div>
        ))}
      </Stage>
    </Scene>
  );
}

/** Nine loose errors come together on one block. */
export function GroupingArt() {
  const cubes = [0, 1, 2].flatMap((row) => [0, 1, 2].map((column) => ({ row, column })));
  return (
    <Scene label="Nine loose errors come together as one.">
      <Stage>
        <Block height={70} className="absolute" style={at(30, 170, 280)} />
        {cubes.map(({ row, column }, n) => (
          <div
            key={n}
            className="cube absolute"
            style={{ ...at(133 + (column - row) * 39, 88 + (column + row) * 19.5, 74), "--dx": `${[-150, 60, 160, -120, 20, 150, -160, -60, 120][n]}%`, "--dy": `${[-60, -120, -40, 60, -160, 110, 150, 190, 170][n]}%`, "--n": n } as React.CSSProperties}
          >
            <Block height={62} className="block w-full" />
          </div>
        ))}
      </Stage>
    </Scene>
  );
}

/** One incident, taken apart into what it rests on. */
export function EvidenceArt() {
  return (
    <Scene label="An incident opens into three layers: checks, error and deploy.">
      <Stage>
        {["Deploy", "Error", "Checks"].map((name, n) => (
          <div key={name} className="layer absolute" style={{ ...at(20, 230 - n * 92, 220), "--n": n } as React.CSSProperties}>
            <Block height={26} className="block w-full" />
            <span className="absolute left-full top-[38%] flex items-center gap-2 whitespace-nowrap pl-2 text-[13px]">
              <span className="h-px w-5 bg-edge" />
              {name}
            </span>
          </div>
        ))}
      </Stage>
    </Scene>
  );
}
