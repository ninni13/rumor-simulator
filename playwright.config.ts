import { defineConfig } from "@playwright/test";

const externalUrl = process.env.PLAYWRIGHT_BASE_URL;
const url = externalUrl ?? "http://127.0.0.1:3100";
export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: url, channel: process.env.PLAYWRIGHT_CHANNEL },
  webServer: externalUrl ? undefined : {
    command: "npm run dev -- --webpack --hostname 127.0.0.1 --port 3100",
    url,
    timeout: 90_000,
  },
});
