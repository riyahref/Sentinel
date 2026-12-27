import { io } from "socket.io-client";
import { SessionEndedError, getFreshAccessToken, refreshSession } from "./session";

const RETRY_MS = 2000;

export interface StatusChange {
  serviceId: string;
  success: boolean;
  statusCode: number | null;
  latencyMs: number;
  errorMessage: string | null;
  checkedAt: string;
}

export interface IncidentChange {
  incidentId: string;
  serviceId: string;
  status: "open" | "resolved";
}

export interface InvestigationChange {
  investigationId: string;
  incidentId: string;
  status: string;
}

/**
 * Connects to the page's own origin. nginx, or Next.js without it, passes /socket.io on to the API.
 * Returns a function that disconnects.
 */
export function connectLiveUpdates({
  onStatusChange,
  onIncidentChange,
  onInvestigationChange,
  onReconnect,
  onConnection,
}: {
  onStatusChange?: (change: StatusChange) => void;
  onIncidentChange?: (change: IncidentChange) => void;
  onInvestigationChange?: (change: InvestigationChange) => void;
  /** Changes in between were missed, so the page should load its data again. */
  onReconnect: () => void;
  /** Tells whether the connection stands, at every change. */
  onConnection?: (isConnected: boolean) => void;
}): () => void {
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let connectedBefore = false;

  const socket = io({
    // Asked before every connection attempt. Without an answer the attempt fails and is repeated below.
    auth: (send) => {
      getFreshAccessToken().then(
        (token) => send({ token }),
        () => send({})
      );
    },
  });

  // Socket.IO gives up when the server ends or refuses a connection, which happens when the token expires.
  const reconnectWithNewToken = async () => {
    try {
      await refreshSession();
    } catch (error) {
      if (error instanceof SessionEndedError) return;
    }
    if (!stopped) retry = setTimeout(() => socket.connect(), RETRY_MS);
  };

  socket.on("connect", () => {
    onConnection?.(true);
    if (connectedBefore) onReconnect();
    connectedBefore = true;
  });
  socket.on("disconnect", (reason) => {
    if (!stopped) onConnection?.(false);
    if (reason === "io server disconnect") void reconnectWithNewToken();
  });
  socket.on("connect_error", () => {
    onConnection?.(false);
    // Inactive means refused by the server. Network failures are retried by Socket.IO itself.
    if (!socket.active) void reconnectWithNewToken();
  });
  if (onStatusChange) socket.on("service:status_changed", onStatusChange);
  if (onIncidentChange) socket.on("incident:changed", onIncidentChange);
  if (onInvestigationChange) socket.on("investigation:changed", onInvestigationChange);

  return () => {
    stopped = true;
    clearTimeout(retry);
    socket.disconnect();
  };
}
