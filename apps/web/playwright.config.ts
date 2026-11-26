import { defineConfig } from "@playwright/test";

/**
 * The onboarding browser run (e2e/onboarding.spec.ts) against a dev server started with the test wallet:
 *   NEXT_PUBLIC_E2E=1 NEXT_PUBLIC_E2E_PRIVATE_KEY=0x… INDEXER_URL=… next dev -p 3001
 *   E2E_BASE_URL=http://localhost:3001 pnpm exec playwright test
 * Testnet only (Base Sepolia + Lasna). Screenshots go to E2E_SHOTS (default ./e2e/shots).
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 15 * 60_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3001",
    viewport: { width: 1280, height: 900 },
    trace: "off",
    actionTimeout: 60_000,
    // The full Chromium build in headless mode (no separate headless-shell download needed).
    channel: "chromium",
  },
});
