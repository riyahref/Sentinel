"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { IncidentChange, InvestigationChange, StatusChange, connectLiveUpdates } from "@/lib/liveUpdates";

export type Connection = "connecting" | "live" | "reconnecting";

export interface LiveHandlers {
  onStatusChange?: (change: StatusChange) => void;
  onIncidentChange?: (change: IncidentChange) => void;
  onInvestigationChange?: (change: InvestigationChange) => void;
  /** Changes in between were missed, so the data has to be loaded again. */
  onReconnect?: () => void;
}

const LiveContext = createContext<{ connection: Connection; subscribe: (handlers: LiveHandlers) => () => void } | null>(null);

/** One connection for the whole page while somebody is signed in. It outlives a change of screens. */
export function LiveProvider({ children }: { children: React.ReactNode }) {
  const [connection, setConnection] = useState<Connection>("connecting");
  const subscribers = useRef(new Set<LiveHandlers>());

  const subscribe = useCallback((handlers: LiveHandlers) => {
    subscribers.current.add(handlers);
    return () => void subscribers.current.delete(handlers);
  }, []);

  // A short loss may leave the connection for live updates alive, although requests failed meanwhile.
  useEffect(() => {
    const catchUp = () => subscribers.current.forEach((handlers) => handlers.onReconnect?.());
    window.addEventListener("online", catchUp);
    return () => window.removeEventListener("online", catchUp);
  }, []);

  useEffect(() => {
    const each = (tell: (handlers: LiveHandlers) => void) => subscribers.current.forEach(tell);
    return connectLiveUpdates({
      onConnection: (isConnected) => setConnection(isConnected ? "live" : "reconnecting"),
      onReconnect: () => each((handlers) => handlers.onReconnect?.()),
      onStatusChange: (change) => each((handlers) => handlers.onStatusChange?.(change)),
      onIncidentChange: (change) => each((handlers) => handlers.onIncidentChange?.(change)),
      onInvestigationChange: (change) => each((handlers) => handlers.onInvestigationChange?.(change)),
    });
  }, []);

  const value = useMemo(() => ({ connection, subscribe }), [connection, subscribe]);
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

function useLive() {
  const context = useContext(LiveContext);
  if (!context) throw new Error("Live updates need a LiveProvider");
  return context;
}

export const useConnection = (): Connection => useLive().connection;

/** Calls the handlers of the latest render, for as long as the component is shown. */
export function useLiveUpdates(handlers: LiveHandlers): void {
  const { subscribe } = useLive();
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(
    () =>
      subscribe({
        onStatusChange: (change) => latest.current.onStatusChange?.(change),
        onIncidentChange: (change) => latest.current.onIncidentChange?.(change),
        onInvestigationChange: (change) => latest.current.onInvestigationChange?.(change),
        onReconnect: () => latest.current.onReconnect?.(),
      }),
    [subscribe]
  );
}
