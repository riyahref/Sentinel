import React from "react";
import { CopyButton } from "@/components/ui/CopyButton";
import { GITHUB } from "./links";

const COMMAND = "npm run demo";

export function Closing() {
  return (
    <section aria-labelledby="try" className="home-section border-t border-line">
      <div className="mx-auto max-w-[1240px] px-5 py-20 md:px-10 lg:py-32">
        <h2 id="try" className="home-h1 max-w-[12ch]">
          Try it on <em>your computer</em>
        </h2>
        <p className="mt-7 max-w-[52ch] text-lg leading-relaxed text-muted">
          The demo starts Sentinel in Docker with an invented shop: 12 services, a month of history and one outage. It needs no sign-up and no key.
        </p>
        <div className="mt-9 flex flex-wrap items-center gap-3">
          <div className="flex min-h-[46px] items-center gap-4 rounded-md border border-edge bg-surface pl-4 pr-2">
            <code className="font-mono text-[15px]">{COMMAND}</code>
            <CopyButton text={COMMAND} />
          </div>
          <a href={GITHUB} className="btn btn-primary min-h-[46px] px-6 text-[15px]">
            Get the code
          </a>
        </div>
      </div>
    </section>
  );
}
