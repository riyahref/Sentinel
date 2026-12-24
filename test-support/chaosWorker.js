"use strict";

/**
 * Runs the real worker loop and kills its own process at a chosen step, without any cleanup. Used by the
 * crash tests; the worker itself has no such hooks.
 *
 *   KILL_STEP   read | insert | commit | ack | none
 *   KILL_AFTER  how many times that step is passed before the kill
 *
 * Start it with ts-node (-r ts-node/register/transpile-only) and packages/worker as the working directory.
 */

const path = require("path");

// The crash tests use the source. scripts/chaos-test.js uses what production runs, which also starts faster.
const src = (file) => path.resolve(__dirname, `../packages/worker/${process.env.CHAOS_COMPILED ? "dist" : "src"}`, file);
const step = process.env.KILL_STEP || "none";
let remaining = Number(process.env.KILL_AFTER || 1);

function reached(name) {
  if (name === step && --remaining <= 0) {
    process.kill(process.pid, "SIGKILL");
    // On Windows the kill isn't immediate. Nothing more may happen here until it is.
    for (;;);
  }
}

const ingestion = require(src("services/ingestionService"));
const checks = require(src("repositories/checksRepository"));
const { redis } = require(src("config/redis"));

const { ingestCheck } = ingestion;
ingestion.ingestCheck = async (check) => {
  reached("read");
  const result = await ingestCheck(check);
  reached("commit");
  return result;
};
const { insertCheck } = checks;
checks.insertCheck = async (...args) => {
  const stored = await insertCheck(...args);
  reached("insert");
  return stored;
};
const xack = redis.xack.bind(redis);
redis.xack = async (...args) => {
  const count = await xack(...args);
  reached("ack");
  return count;
};

const stop = new AbortController();
process.on("message", () => stop.abort());
const { runWorkerLoop } = require(src("services/workerService"));
const claimIdleMs = Number(process.env.CLAIM_IDLE_MS || 60_000);
runWorkerLoop(stop.signal, {
  consumer: process.env.CONSUMER || "chaos",
  blockMs: 200,
  claimIdleMs,
  claimIntervalMs: Math.max(200, claimIdleMs / 2),
}).then(() => process.exit(0));
