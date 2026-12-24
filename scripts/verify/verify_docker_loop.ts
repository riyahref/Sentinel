import { execSync } from "child_process";

const API_URL = "http://localhost:3000";
const DASHBOARD_URL = "http://localhost:3001";

const OPERATOR_EMAIL = process.env.SENTINEL_ADMIN_EMAIL;
const OPERATOR_PASSWORD = process.env.SENTINEL_ADMIN_PASSWORD;
if (!OPERATOR_EMAIL || !OPERATOR_PASSWORD) {
  throw new Error("Set SENTINEL_ADMIN_EMAIL and SENTINEL_ADMIN_PASSWORD to an account of the running stack");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log("=== STARTING DOCKER FULL-LOOP VERIFICATION ===");

  // 1. Confirm API server healthz endpoint
  console.log("Checking API healthz endpoint at http://localhost:3000/healthz...");
  const healthRes = await fetch(`${API_URL}/healthz`);
  console.log(`API Health Response: ${healthRes.status}`);
  if (healthRes.status !== 200) {
    throw new Error("API server is not healthy!");
  }

  // 2. Authenticate operator to get JWT access token
  console.log("\nLogging in to API as operator...");
  const loginRes = await fetch(`${API_URL}/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: OPERATOR_EMAIL,
      password: OPERATOR_PASSWORD,
    }),
  });
  const loginData: any = await loginRes.json();
  console.log("Login Status:", loginRes.status);
  console.log("Access Token Obtained:", loginData.accessToken ? "YES" : "NO");

  if (!loginData.accessToken) {
    throw new Error("Failed to authenticate with Dockerized API!");
  }

  const token = loginData.accessToken;

  // 3. Register a new service inside Docker environment
  console.log("\nRegistering a target service for Collector monitoring...");
  const createServiceRes = await fetch(`${API_URL}/v1/services`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      name: "Docker Internal Target Service",
      url: "http://api:3000/healthz",
      checkIntervalSeconds: 5,
      expectedStatusCode: 200,
      timeoutMs: 3000,
    }),
  });
  const service: any = await createServiceRes.json();
  console.log("Service Registered Successfully:", {
    id: service.id,
    name: service.name,
    url: service.url,
    checkIntervalSeconds: service.check_interval_seconds,
  });

  // 4. Wait for Collector container to perform checks
  console.log("\nWaiting 12 seconds for Dockerized Collector service to execute health check...");
  await sleep(12000);

  // 5. Verify checks recorded by Collector
  console.log("\nFetching recorded health checks from API...");
  const checksRes = await fetch(`${API_URL}/v1/services/${service.id}/checks`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const checks: any = await checksRes.json();
  console.log(`Recorded Checks Count: ${Array.isArray(checks) ? checks.length : 0}`);
  if (Array.isArray(checks) && checks.length > 0) {
    console.log("Latest Recorded Check:", JSON.stringify(checks[0], null, 2));
  } else {
    throw new Error("No health checks recorded by Collector!");
  }

  // 6. Verify Service Details & Dashboard Data
  console.log("\nFetching enriched service details (status & metrics)...");
  const detailsRes = await fetch(`${API_URL}/v1/services/${service.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const details: any = await detailsRes.json();
  console.log("Service Status:", details.status);
  console.log("Service Uptime:", details.uptime);

  if (details.status !== "UP") {
    throw new Error(`Expected service status UP, got ${details.status}`);
  }

  // 7. Verify Next.js Dashboard web page
  console.log("\nChecking Next.js Dashboard availability at http://localhost:3001...");
  const dashboardRes = await fetch(DASHBOARD_URL);
  console.log(`Dashboard Web Page Status: ${dashboardRes.status}`);
  if (dashboardRes.status !== 200) {
    throw new Error("Dashboard container is not responding on port 3001!");
  }

  console.log("\n✓ CONFIRMED: Full lifecycle (registration -> container collector checks -> DB/Redis -> enriched service status -> Next.js dashboard) is fully operational in Docker!");
  console.log("=== ALL DOCKER E2E CHECKS PASSED SUCCESSFULLY ===");
}

main().catch((err) => {
  console.error("Docker verification failed:", err);
  process.exit(1);
});
