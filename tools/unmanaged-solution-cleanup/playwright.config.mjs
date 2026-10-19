import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.mjs",
  fullyParallel: true,
  workers: 2,
  timeout: 20000,
  use: {
    baseURL: "http://127.0.0.1:47831",
    browserName: "chromium",
    channel: "msedge",
    trace: "retain-on-failure"
  },
  webServer: {
    command: "node tests/server.mjs",
    url: "http://127.0.0.1:47831",
    reuseExistingServer: false
  }
});
