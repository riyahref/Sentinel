"use client";

import React, { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

/** This share of the art has to be on the screen. */
const ENOUGH = 0.35;

/**
 * Plays the movement of the art inside it once, while it is on the screen. The styles in home.css describe the finished
 * picture and how it came about, so without scripts or with reduced motion the finished picture is what one sees.
 */
export function Scene({ label, replay = false, className = "", children }: { label: string; replay?: boolean; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [round, setRound] = useState(0);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Art further down costs nothing until its edge comes into view.
        if (entry.isIntersecting) setIsReady(true);
        setIsVisible(entry.intersectionRatio >= ENOUGH);
      },
      { threshold: [0, ENOUGH] }
    );
    const begin = () => void (ref.current && observer.observe(ref.current));
    // The page comes first. The finished picture is there meanwhile.
    const whenIdle = () => ("requestIdleCallback" in window ? window.requestIdleCallback(begin, { timeout: 2000 }) : setTimeout(begin, 300));
    if (document.readyState === "complete") whenIdle();
    else window.addEventListener("load", whenIdle, { once: true });
    return () => {
      window.removeEventListener("load", whenIdle);
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={ref} className={`relative ${className}`} data-scene={isReady ? (isVisible ? "playing" : "paused") : undefined}>
      <div key={round} role="img" aria-label={label}>
        <div aria-hidden>{children}</div>
      </div>
      {replay && (
        <button type="button" onClick={() => setRound(round + 1)} className="replay absolute bottom-0 right-0 inline-flex min-h-[36px] items-center gap-2 rounded px-3 text-[13px] text-muted hover:text-ink">
          <RotateCcw aria-hidden className="h-3.5 w-3.5" />
          Replay
        </button>
      )}
    </div>
  );
}
