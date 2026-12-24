import { io, Socket } from "socket.io-client";

/** Connects to the page's own origin. nginx, or Next.js without it, passes /socket.io on to the API. */
export function connectLiveUpdates(): Socket {
  return io();
}
