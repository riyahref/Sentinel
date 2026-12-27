"use client";

import React from "react";
import { useConnection } from "@/context/LiveContext";
import { useLasting } from "@/lib/hooks";

/** Whether the numbers on the page change by themselves. A blink of the connection is not shown. */
export function LiveStatus() {
  const connection = useConnection();
  const isLost = useLasting(connection !== "live", 1500);
  return (
    <span role="status" className="inline-flex items-center gap-2 whitespace-nowrap text-[13px] text-muted">
      {isLost ? (
        <>
          <span aria-hidden className="h-2 w-2 rounded-full border-2 border-warn-fill" />
          Reconnecting…
        </>
      ) : (
        connection === "live" && (
          <>
            <span aria-hidden className="animate-live h-2 w-2 rounded-full bg-ok-fill" />
            Live
          </>
        )
      )}
    </span>
  );
}

/** Above the content, because old numbers look exactly like new ones. */
export function ReconnectingNotice() {
  const isLost = useLasting(useConnection() !== "live", 5000);
  if (!isLost) return null;
  return (
    <p className="animate-appear mb-5 rounded-md bg-warn-soft px-4 py-2.5 text-sm">
      <strong className="font-semibold">The connection to Sentinel is interrupted.</strong> What you see may be out of date. It updates by itself once the connection is back.
    </p>
  );
}
