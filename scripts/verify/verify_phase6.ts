import http from "http";
import { spawn } from "child_process";

let targetHealthy = true;

// Dummy target HTTP server on port 5055
const targetServer = http.createServer((req, res) => {
  if (req.url === "/health") {
    if (targetHealthy) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", latency: Math.floor(Math.random() * 30) + 5 }));
    } else {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Service degraded / Internal Error" }));
    }
  } else {
    res.writeHead(404);
    res.end();
  }
});

let apiProc: any, collectorProc: any, workerProc: any, dashboardProc: any;

async function main() {
  const arg = process.argv[2];

  if (arg === "toggle-down") {
    console.log("Setting target server to DOWN (500)");
    targetHealthy = false;
    return;
  }

  if (arg === "toggle-up") {
    console.log("Setting target server to UP (200)");
    targetHealthy = true;
    return;
  }

  console.log("=== STARTING PHASE 6 VERIFICATION SERVICES (PRODUCTION DIST) ===");

  targetServer.listen(5055, () => {
    console.log("[Target Server] Listening on http://localhost:5055/health (Healthy: true)");
  });

  apiProc = spawn("node", ["packages/api/dist/server.js"], { stdio: "inherit", shell: true });
  collectorProc = spawn("node", ["packages/collector/dist/server.js"], { stdio: "inherit", shell: true });
  workerProc = spawn("node", ["packages/worker/dist/server.js"], { stdio: "inherit", shell: true });
  dashboardProc = spawn("npx", ["next", "start", "apps/dashboard", "-p", "3001"], { stdio: "inherit", shell: true });

  console.log("Waiting 6 seconds for API, Collector, Worker, and Next.js Dashboard to start...");
  await new Promise((r) => setTimeout(r, 6000));

  // Register service via API
  console.log("Registering target service via API...");
  try {
    const res = await fetch("http://localhost:3000/v1/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Order Processing Service",
        url: "http://localhost:5055/health",
        checkIntervalSeconds: 2,
        expectedStatusCode: 200,
        timeoutMs: 1000,
      }),
    });
    const service: any = await res.json();
    console.log("Registered Service:", service.id, service.name);

    // Create alert rule: 2 consecutive failures
    await fetch(`http://localhost:3000/v1/services/${service.id}/alert-rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "consecutive_failures",
        config: { count: 2 },
        enabled: true,
      }),
    });
    console.log("Alert rule created. Services ready for browser testing.");
  } catch (err) {
    console.error("Error setting up service:", err);
  }

  process.on("SIGINT", () => {
    apiProc?.kill();
    collectorProc?.kill();
    workerProc?.kill();
    dashboardProc?.kill();
    targetServer.close();
    process.exit(0);
  });
}

main();
