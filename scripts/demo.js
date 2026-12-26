"use strict";

/**
 * A complete Sentinel with invented data, to look at and to try things out.
 *
 *   npm run demo             starts it, always from the beginning
 *   npm run demo:remove      removes its containers, networks, data and images, and nothing else
 *
 * It needs Docker, and no key or setting. DEMO_PORT chooses another port than 4310.
 */

const { spawnSync } = require("child_process");
const net = require("net");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PORT = process.env.DEMO_PORT || "4310";
/** Not a secret: the demo holds invented data and answers on this computer only. */
const PASSWORD = "look-around-the-demo";

function compose(args, stdio = "inherit") {
  const result = spawnSync("docker", ["compose", "-p", "sentinel-demo", "-f", path.join(ROOT, "compose.demo.yml"), ...args], {
    cwd: ROOT,
    stdio,
    encoding: "utf8",
    env: { ...process.env, DEMO_PORT: PORT, DEMO_PASSWORD: PASSWORD, COMPOSE_PROFILES: "", COMPOSE_FILE: "" },
  });
  if (result.error) throw new Error(`Docker could not be started: ${result.error.message}`);
  return result;
}

const isFree = (port) =>
  new Promise((resolve) => {
    const server = net.createServer().once("error", () => resolve(false));
    server.listen(Number(port), "127.0.0.1", () => server.close(() => resolve(true)));
  });

async function up() {
  if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) throw new Error("Docker isn't running. Start it and try again.");
  console.log("Building the images. The first time takes a few minutes.");
  if (compose(["build", "--quiet"]).status !== 0) throw new Error("Building the images failed.");
  // From the beginning, because the history ends at the moment of the start.
  compose(["down", "-v", "--remove-orphans"], "ignore");
  if (!(await isFree(PORT))) throw new Error(`Port ${PORT} is in use. Choose another one with DEMO_PORT.`);
  console.log("Starting, and making up 30 days of history.");
  if (compose(["up", "-d", "--no-build", "--wait", "--wait-timeout", "240", "--quiet-pull"], "pipe").status !== 0) {
    compose(["logs", "--tail", "20", "api", "seed", "investigate"]);
    throw new Error("The demo did not start.");
  }
  console.log(`
The demo is ready:  http://localhost:${PORT}

  Admin   admin@demo.example    ${PASSWORD}
  Viewer  viewer@demo.example   ${PASSWORD}

Remove it with:  npm run demo:remove`);
}

function remove() {
  if (compose(["down", "-v", "--remove-orphans", "--rmi", "local"]).status !== 0) throw new Error("Removing the demo failed.");
  const images = spawnSync("docker", ["image", "ls", "-q", "--filter", "reference=sentinel-demo/*"], { encoding: "utf8" }).stdout.split(/\s+/).filter(Boolean);
  if (images.length > 0) spawnSync("docker", ["image", "rm", ...new Set(images)], { stdio: "ignore" });
  console.log("The demo is removed.");
}

const command = process.argv[2];
Promise.resolve()
  .then(() => {
    if (command === "up") return up();
    if (command === "remove") return remove();
    throw new Error("Usage: node scripts/demo.js up|remove");
  })
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
