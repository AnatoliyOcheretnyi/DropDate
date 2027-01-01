import { defineConfig, devices } from "@playwright/test";

const port = process.env.PLAYWRIGHT_PORT || "3000";
// Lets offline.spec answer the service worker's own requests too.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS ??= "1";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // Software WebGL shares the runner CPU with the browser and app server.
  workers: process.env.CI ? 1 : undefined,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "html",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "on-first-retry",
    // A worker would take requests away from page.route; offline.spec allows it.
    serviceWorkers: "block",
  },
  webServer: {
    // Release workflows build first: exercise that artifact instead of spending
    // the interaction timeout compiling heavy routes on the shared CI runner.
    command: `yarn ${process.env.CI ? "start" : "dev"} --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // e2e stubs data in the browser only, so server-side requests must fail at
    // once instead of reaching whatever listens on 8080.
    env: { BACKEND_URL: "http://127.0.0.1:9" },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
