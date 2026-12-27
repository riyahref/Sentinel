import { defineConfig } from "@playwright/test";

const { E2E_BASE_URL } = process.env;
if (!E2E_BASE_URL) {
  throw new Error("Run these tests with npm run test:stack, which starts the stack they need");
}

export default defineConfig({
  testDir: __dirname,
  outputDir: "../test-results",
  // One after another: the tests share an account, whose logins are limited.
  workers: 1,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: E2E_BASE_URL,
    // scripts/stack-test.js verifies the self-signed certificate itself.
    ignoreHTTPSErrors: true,
    launchOptions: { args: [`--host-resolver-rules=MAP ${new URL(E2E_BASE_URL).hostname} 127.0.0.1`] },
    trace: "retain-on-failure",
  },
});
