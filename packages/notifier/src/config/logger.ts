import pino from "pino";

export const logger = pino({
  name: "notifier",
  level: process.env.LOG_LEVEL || "info",
});
