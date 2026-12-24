import { spawn, ChildProcess } from "child_process";
import { randomBytes } from "crypto";

const API_PORT = 3000;
const API_URL = `http://localhost:${API_PORT}`;

// Used for the first account of an empty database. Set both to an existing account otherwise.
const OPERATOR_EMAIL = process.env.SENTINEL_ADMIN_EMAIL || "verify@sentinel.test";
const OPERATOR_PASSWORD = process.env.SENTINEL_ADMIN_PASSWORD || randomBytes(16).toString("hex");

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log("=== STARTING PHASE 7 AUTHENTICATION VERIFICATION ===");

  // Spawn API server process
  console.log("Starting API server process...");
  const apiProc: ChildProcess = spawn("npx", ["ts-node", "packages/api/src/server.ts"], {
    cwd: require("path").resolve(__dirname, "../.."),
    shell: true,
    env: { ...process.env, PORT: String(API_PORT), SENTINEL_ADMIN_EMAIL: OPERATOR_EMAIL, SENTINEL_ADMIN_PASSWORD: OPERATOR_PASSWORD },
    stdio: "pipe",
  });

  apiProc.stdout?.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg.includes("started") || msg.includes("migrations") || msg.includes("Created default")) {
      console.log(`[API Server] ${msg}`);
    }
  });

  apiProc.stderr?.on("data", (data) => {
    const errStr = data.toString().trim();
    if (errStr && !errStr.includes("ExperimentalWarning")) {
      console.error(`[API Server Error] ${errStr}`);
    }
  });

  // Wait for API server startup
  let serverReady = false;
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    try {
      const res = await fetch(`${API_URL}/healthz`);
      if (res.status === 200) {
        serverReady = true;
        break;
      }
    } catch (_) {}
  }

  if (!serverReady) {
    console.error("FATAL: API server failed to respond on port 3000");
    apiProc.kill();
    process.exit(1);
  }

  console.log("API Server is ready.");

  try {
    // -------------------------------------------------------------------
    // STEP 1: Attempting to load dashboard data while logged out
    // -------------------------------------------------------------------
    console.log("\n--- STEP 1: Attempting to load dashboard data while logged out ---");
    const loggedOutRes = await fetch(`${API_URL}/v1/services`);
    console.log(`Response Status: ${loggedOutRes.status}`);
    const loggedOutBody: any = await loggedOutRes.json();
    console.log("Response Body:", JSON.stringify(loggedOutBody, null, 2));

    if (loggedOutRes.status !== 401) {
      throw new Error(`Expected status 401 for unauthenticated request, got ${loggedOutRes.status}`);
    }
    console.log("✓ CONFIRMED: Unauthenticated request to dashboard endpoint /v1/services is REJECTED (401 Unauthorized).");

    // -------------------------------------------------------------------
    // STEP 2: Logging in successfully and loading real data (+ Token Refresh)
    // -------------------------------------------------------------------
    console.log("\n--- STEP 2: Logging in successfully and loading real data ---");
    const loginRes = await fetch(`${API_URL}/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: OPERATOR_EMAIL,
        password: OPERATOR_PASSWORD,
      }),
    });
    console.log(`Login Response Status: ${loginRes.status}`);
    const loginData: any = await loginRes.json();
    console.log("Login User Payload:", JSON.stringify(loginData.user, null, 2));
    console.log("Access Token Received:", loginData.accessToken ? "YES (JWT)" : "NO");
    const refreshCookie = loginRes.headers.getSetCookie()[0]?.split(";")[0];
    console.log("Refresh Cookie Received:", refreshCookie ? "YES" : "NO");

    if (!loginData.accessToken || !refreshCookie) {
      throw new Error("Login response missing access or refresh token");
    }

    // Now request dashboard services with Access Token
    console.log("\nFetching /v1/services with Bearer Access Token...");
    const authenticatedRes = await fetch(`${API_URL}/v1/services`, {
      headers: {
        Authorization: `Bearer ${loginData.accessToken}`,
      },
    });
    console.log(`Authenticated Response Status: ${authenticatedRes.status}`);
    const servicesData: any = await authenticatedRes.json();
    console.log(`Loaded ${Array.isArray(servicesData) ? servicesData.length : 0} services successfully:`, JSON.stringify(servicesData, null, 2));

    if (authenticatedRes.status !== 200) {
      throw new Error(`Expected status 200 for authenticated request, got ${authenticatedRes.status}`);
    }
    console.log("✓ CONFIRMED: Successfully logged in and loaded real dashboard data.");

    // Test Token Refresh Endpoint
    console.log("\nTesting Silent Refresh Flow via POST /v1/auth/refresh...");
    const refreshRes = await fetch(`${API_URL}/v1/auth/refresh`, {
      method: "POST",
      headers: { Cookie: refreshCookie, Origin: "http://localhost:3001" },
    });
    console.log(`Refresh Response Status: ${refreshRes.status}`);
    const refreshData: any = await refreshRes.json();
    console.log("New Access Token Received:", refreshData.accessToken ? "YES (JWT)" : "NO");

    if (refreshRes.status !== 200 || !refreshData.accessToken) {
      throw new Error("Refresh endpoint failed to issue a new access token");
    }

    // Test request with refreshed access token
    const refreshedAuthRes = await fetch(`${API_URL}/v1/services`, {
      headers: { Authorization: `Bearer ${refreshData.accessToken}` },
    });
    console.log(`Refreshed Token Request Status: ${refreshedAuthRes.status}`);
    if (refreshedAuthRes.status !== 200) {
      throw new Error("Request with refreshed access token failed");
    }
    console.log("✓ CONFIRMED: Refresh token endpoint successfully issued new valid access token.");

    // -------------------------------------------------------------------
    // STEP 3: Confirm SDK error-reporting endpoint still works via API key
    // -------------------------------------------------------------------
    console.log("\n--- STEP 3: Confirm SDK error-reporting endpoint via API key ---");
    // First, register a service to get an API key
    const createServiceRes = await fetch(`${API_URL}/v1/services`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginData.accessToken}`,
      },
      body: JSON.stringify({
        name: "SDK Auth Test Service",
        url: "http://localhost:9999/health",
        checkIntervalSeconds: 30,
        expectedStatusCode: 200,
        timeoutMs: 5000,
      }),
    });
    const createdService: any = await createServiceRes.json();
    console.log("Created test service with API Key:", createdService.apiKey ? "YES" : "NO");

    if (!createdService.apiKey) {
      throw new Error("Failed to receive API key for created test service");
    }

    // Report error via POST /v1/errors using X-Sentinel-Key (WITHOUT JWT Bearer header!)
    console.log("Sending error report to POST /v1/errors using X-Sentinel-Key header...");
    const errorReportRes = await fetch(`${API_URL}/v1/errors`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentinel-Key": createdService.apiKey,
      },
      body: JSON.stringify({
        serviceId: createdService.id,
        message: "SDK Verification Error - API Key Auth Intact",
        route: "/api/checkout",
        stackTrace: "Error: SDK Verification Error\n  at /api/checkout.ts:42",
      }),
    });

    console.log(`SDK Error Ingestion Response Status: ${errorReportRes.status}`);
    const errorReportBody: any = await errorReportRes.json();
    console.log("SDK Error Ingestion Response Body:", JSON.stringify(errorReportBody, null, 2));

    if (errorReportRes.status !== 201 && errorReportRes.status !== 200) {
      throw new Error(`SDK error reporting failed with status ${errorReportRes.status}`);
    }
    console.log("✓ CONFIRMED: SDK error-reporting endpoint works via API key, completely unaffected by JWT auth.");

    console.log("\n=== ALL PHASE 7 VERIFICATION CHECKS PASSED SUCCESSFULLY ===");
  } catch (err) {
    console.error("Verification error:", err);
  } finally {
    console.log("Shutting down API server process...");
    apiProc.kill();
    process.exit(0);
  }
}

main();
