import http from "http";
import { INCIDENT_CHANGED_CHANNEL, INVESTIGATION_CHANGED_CHANNEL, STATUS_CHANGED_CHANNEL } from "@sentinel/shared";
import { Server, Socket } from "socket.io";
import { logger } from "./config/logger";
import { allowedOrigins, isAllowedOrigin } from "./config/origins";
import { redis } from "./config/redis";
import { getCurrentUser, verifyAccessToken } from "./services/authService";

export interface LiveUpdates {
  close(): Promise<void>;
}

/** Accepts a socket with a valid access token and ends it when that token expires. The dashboard then returns with a new one. */
async function authenticate(socket: Socket, next: (error?: Error) => void): Promise<void> {
  try {
    const { userId, expiresAt } = verifyAccessToken(String(socket.handshake.auth.token ?? ""));
    await getCurrentUser(userId);
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now()));
    socket.on("disconnect", () => clearTimeout(timer));
    // The client may have left during the lookup, and then no event clears the timer.
    if (!socket.conn || socket.conn.readyState !== "open") {
      clearTimeout(timer);
    }
    next();
  } catch {
    next(new Error("UNAUTHORIZED"));
  }
}

/**
 * Passes on what is published in Redis to every signed-in dashboard, so its status badges and
 * incidents change without a reload.
 */
export async function startLiveUpdates(server: http.Server): Promise<LiveUpdates> {
  const io = new Server(server, {
    cors: { origin: [...allowedOrigins], credentials: true },
    // CORS doesn't cover WebSockets, so the origin is checked here for both transports. Programs send none.
    allowRequest: (req, done) => done(null, !req.headers.origin || isAllowedOrigin(req.headers.origin)),
    // Clients only ever send their token.
    maxHttpBufferSize: 10_000,
  });
  io.use((socket, next) => void authenticate(socket, next));

  const subscriber = redis.duplicate();
  subscriber.on("message", (channel, message) => {
    try {
      io.emit(channel, JSON.parse(message));
    } catch (error) {
      logger.error({ err: error }, "Ignored an update that isn't valid JSON");
    }
  });
  await subscriber.subscribe(STATUS_CHANGED_CHANNEL, INCIDENT_CHANGED_CHANNEL, INVESTIGATION_CHANGED_CHANNEL);

  return {
    async close() {
      subscriber.disconnect();
      await io.close();
    },
  };
}
