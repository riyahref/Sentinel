import http from "http";
import { Server, Socket } from "socket.io";
import { logger } from "./config/logger";
import { allowedOrigins, isAllowedOrigin } from "./config/origins";
import { redis } from "./config/redis";
import { getCurrentUser, verifyAccessToken } from "./services/authService";

const CHANNEL = "service:status_changed";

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
 * Passes on what the worker publishes in Redis to every signed-in dashboard, so its status badges
 * change without a reload.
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
  subscriber.on("message", (_channel, message) => {
    try {
      io.emit(CHANNEL, JSON.parse(message));
    } catch (error) {
      logger.error({ err: error }, "Ignored a status change that isn't valid JSON");
    }
  });
  await subscriber.subscribe(CHANNEL);

  return {
    async close() {
      subscriber.disconnect();
      await io.close();
    },
  };
}
