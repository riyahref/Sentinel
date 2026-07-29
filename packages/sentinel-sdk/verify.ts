import express from "express";
import { createSentinelMiddleware } from "./src";
import { Pool } from "pg";

const sentinelApiKey = "sen_3cea040a8196a5d339ee8c21a01db3daa2b5884a6fb75291";

const app = express();
app.use(express.json());

// Create and mount the SDK middleware
const sdkMiddleware = createSentinelMiddleware({
  sentinelUrl: "http://localhost:3000",
  apiKey: sentinelApiKey,
});

app.get("/trigger-error", (req, res, next) => {
  next(new Error("Test error triggered by SDK verification script!"));
});

// App level error handler
app.use(sdkMiddleware);

// Final generic error response
app.use((err: any, req: any, res: any, next: any) => {
  res.status(500).json({ error: err.message });
});

async function run() {
  const server = app.listen(4000, async () => {
    console.log("Throwaway app listening on port 4000");

    try {
      console.log("\n--- STEP 2: Triggering test error via throwaway app ---");
      // Fetch /trigger-error
      const response = await fetch("http://localhost:4000/trigger-error");
      const data = await response.json();
      console.log("Response from throwaway-app /trigger-error:", data);

      // Wait for fire-and-forget reporting to execute
      console.log("Waiting 1.5 seconds for Sentinel API to ingest the fire-and-forget report...");
      await new Promise((resolve) => setTimeout(resolve, 1500));

      // Query Database to verify it's stored
      const pool = new Pool({ connectionString: "postgres://postgres:Riya%40123@localhost:5432/sentinel" });
      const dbResult = await pool.query("SELECT * FROM error_events ORDER BY occurred_at DESC LIMIT 1");
      console.log("Latest error event in database:\n", JSON.stringify(dbResult.rows[0], null, 2));
      await pool.end();

      console.log("\n--- STEP 3: Trying reporting with wrong/invalid API key ---");
      // Verify bad key gets 401
      const badKeyResponse = await fetch("http://localhost:3000/v1/errors", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sentinel-Key": "invalid_wrong_key",
        },
        body: JSON.stringify({
          occurredAt: new Date().toISOString(),
          route: "/dummy",
          message: "Bad key test error",
          stackTrace: "test",
        }),
      });

      console.log("POST /v1/errors with bad key response status:", badKeyResponse.status);
      const badKeyBody = await badKeyResponse.json();
      console.log("POST /v1/errors with bad key response body:\n", JSON.stringify(badKeyBody, null, 2));

    } catch (e: any) {
      console.error("Verification failed:", e);
    } finally {
      server.close(() => {
        console.log("Verification server closed.");
        process.exit(0);
      });
    }
  });
}

run();
