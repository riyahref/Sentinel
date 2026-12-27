import React from "react";
import grain from "./grain.png";

const LOOKS = {
  art: ["var(--art-2)", "var(--art-1)", "var(--art-3)"],
  failing: ["#ff9a8c", "#f0574c", "#a92a22"],
};
type Look = keyof typeof LOOKS;

/** The gradients and the grain of all blocks. A page with blocks needs this once. */
export function BlockColours() {
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      {(Object.keys(LOOKS) as Look[]).map((look) => {
        const [a, b, c] = LOOKS[look];
        return (
          <React.Fragment key={look}>
            <linearGradient id={`${look}-top`} x1="0" y1="0.2" x2="1" y2="0.8">
              <stop stopColor={a} />
              <stop offset="0.5" stopColor={b} />
              <stop offset="1" stopColor={c} />
            </linearGradient>
            <linearGradient id={`${look}-bars`}>
              <stop stopColor={c} />
              <stop offset="0.6" stopColor={b} />
              <stop offset="1" stopColor={a} />
            </linearGradient>
            <linearGradient id={`${look}-side`} x2="0.5" y2="1">
              <stop stopColor={b} stopOpacity="0.5" />
              <stop offset="0.55" stopColor={c} stopOpacity="0.12" />
              <stop offset="1" stopColor={c} stopOpacity="0" />
            </linearGradient>
          </React.Fragment>
        );
      })}
      {/* The light ends towards the floor. */}
      <linearGradient id="block-shade" x1="0.6" y1="0.15" x2="0.3" y2="1">
        <stop stopOpacity="0" />
        <stop offset="1" stopOpacity="0.88" />
      </linearGradient>
      {/* A picture, because calculating the grain held up the page. */}
      <pattern id="block-grain" patternUnits="userSpaceOnUse" width="80" height="80">
        <image href={grain.src} width="80" height="80" />
      </pattern>
    </svg>
  );
}

const RIBS = 8;
const STEP = 100 / RIBS;

interface Props {
  /** Height of the body, where the top is 200 wide and 100 deep. */
  height: number;
  look?: Look | "outline";
  className?: string;
  style?: React.CSSProperties;
}

/**
 * A service as a block. The bars on its left side are those of the 30-day strip. Each block is a picture of its own,
 * so the browser can move it without drawing it again.
 */
export function Block({ height: h, look = "art", className, style }: Props) {
  const total = 100 + h;
  const top = "M100 0L200 50L100 100L0 50Z";
  const right = `M100 100L200 50V${50 + h}L100 ${total}Z`;
  const left = `M0 50L100 100V${total}L0 ${50 + h}Z`;
  const frame = { viewBox: `-1 -1 202 ${total + 2}`, "aria-hidden": true, className, style } as const;

  if (look === "outline") {
    return (
      <svg {...frame} fill="none" stroke="var(--edge)" strokeDasharray="3 4">
        <path d={top + left + right} />
      </svg>
    );
  }
  const bars = Array.from({ length: RIBS }, (_, n) => {
    const x = n * STEP;
    const width = STEP * 0.7;
    return `M${x} ${50 + x / 2}l${width} ${width / 2}v${h}l${-width} ${-width / 2}z`;
  }).join("");
  return (
    <svg {...frame}>
      <path d={left + right} fill="#0a100e" />
      <path d={bars} fill={`url(#${look}-bars)`} />
      <path d={left} fill="url(#block-shade)" />
      <path d={right} fill={`url(#${look}-side)`} />
      <path d={top} fill={`url(#${look}-top)`} />
      <path d={top + left + right} fill="url(#block-grain)" />
      <path d={`M0 50L100 100L200 50M100 100V${total}`} fill="none" stroke="#fff" strokeOpacity="0.35" />
    </svg>
  );
}
