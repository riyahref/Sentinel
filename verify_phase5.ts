import http from "http";
import { execSync, spawn, ChildProcess } from "child_process";
import { Pool } from "pg";

const PG_URL = "postgres://postgres:Riya%40123@localhost:5432/sentinel";
const pool = new Pool({ connectionString: PG_URL });

let targetHealthy = true;

// 1. Start target HTTP server on port 5055
const targetServer = http.createServer((req, res) => {
  if (req.url === "/health") {
    if (targetHealthy) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
    } else {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Service degraded" }));
    }
  } else {
    res.writeHead(404);
    res.end();
  }
});

async function main() {
  console.log("=== STARTING PHASE 5 E2E VERIFICATION ===");

  targetServer.listen(5055, () => {
    console.log("[Target Server] Listening on port 5055 (Healthy: true)");
  });

  // Start processes: API, Collector, Worker, Notifier
  const apiProc = spawn("npx", ["ts-node", "packages/api/src/server.ts"], { stdio: "inherit", shell: true });
  const collectorProc = spawn("npx", ["ts-node", "packages/collector/src/server.ts"], { stdio: "inherit", shell: true });
  const workerProc = spawn("npx", ["ts-node", "packages/worker/src/server.ts"], { stdio: "inherit", shell: true });
  const notifierProc = spawn("npx", ["ts-node", "packages/notifier/src/server.ts"], { stdio: "inherit", shell: true });

  console.log("Waiting 8 seconds for services to boot...");
  await new Promise((r) => setTimeout(r, 8000));

  try {
    // Step 1: Register target service
    console.log("\n--- STEP 1: Registering Monitored Service & Alert Rule ---");
    const serviceRes = await fetch("http://localhost:3000/v1/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "E2E Test Target Service",
        url: "http://localhost:5055/health",
        checkIntervalSeconds: 2,
        expectedStatusCode: 200,
        timeoutMs: 1000,
      }),
    });
    const service: any = await serviceRes.json();
    console.log("Registered Service:", service);

    // Create alert rule: 3 consecutive failures
    const ruleRes = await fetch(`http://localhost:3000/v1/services/${service.id}/alert-rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "consecutive_failures",
        config: { count: 3 },
        enabled: true,
      }),
    });
    const rule = await ruleRes.json();
    console.log("Created Alert Rule:", rule);

    // Step 2: Trigger failure
    console.log("\n--- STEP 2: Setting Target Server state to UNHEALTHY (500 Internal Error) ---");
    targetHealthy = false;
    console.log("Waiting 9 seconds for collector checks to run and breach alert threshold (3 failures)...");
    await new Promise((r) => setTimeout(r, 9000));

    // Check DB incidents
    const incRes1 = await pool.query("SELECT * FROM incidents WHERE service_id = $1 ORDER BY opened_at DESC", [service.id]);
    console.log("\n>>> Incidents in DB after 3 failures:");
    console.log(JSON.stringify(incRes1.rows, null, 2));

    const apiIncidents1 = await (await fetch(`http://localhost:3000/v1/services/${service.id}/incidents`)).json();
    console.log(">>> Incidents returned via GET /v1/services/:id/incidents API:", apiIncidents1);

    // Step 3: Trigger recovery
    console.log("\n--- STEP 3: Restoring Target Server state to HEALTHY (200 OK) ---");
    targetHealthy = true;
    console.log("Waiting 7 seconds for collector check to report success and trigger incident recovery...");
    await new Promise((r) => setTimeout(r, 7000));

    // Check DB incidents
    const incRes2 = await pool.query("SELECT * FROM incidents WHERE service_id = $1 ORDER BY opened_at DESC", [service.id]);
    console.log("\n>>> Incidents in DB after recovery:");
    console.log(JSON.stringify(incRes2.rows, null, 2));

    // Clean up created service from DB
    await pool.query("DELETE FROM services WHERE id = $1", [service.id]);
    console.log("\nCleaned up test service from database.");

  } catch (err) {
    console.error("Verification error:", err);
  } finally {
    apiProc.kill();
    collectorProc.kill();
    workerProc.kill();
    notifierProc.kill();
    targetServer.close();
    await pool.end();
    console.log("\n=== E2E VERIFICATION FINISHED ===");
    process.exit(0);
  }
}

main();
