import {defineConfig, devices} from "@playwright/test";

const baseURL = "http://localhost:5173";
const apiUrl = process.env.UAT_API_URL ?? "http://localhost:8080";

const viteEnvironment: Record<string, string> = {VITE_CONNECTION_MODE: "direct"};
if (process.env.UAT_API_URL) viteEnvironment.VITE_API_URL = process.env.UAT_API_URL;
if (process.env.UAT_STOMP_URL) viteEnvironment.VITE_STOMP_URL = process.env.UAT_STOMP_URL;
if (process.env.UAT_STOMP_USER) viteEnvironment.VITE_STOMP_USER = process.env.UAT_STOMP_USER;
if (process.env.UAT_STOMP_PASSWORD) viteEnvironment.VITE_STOMP_PASSWORD = process.env.UAT_STOMP_PASSWORD;

export default defineConfig({
    testDir: "./tests/uat",
    fullyParallel: false,
    workers: 1,
    timeout: 90_000,
    reporter: "list",
    use: {
        ...devices["Desktop Chrome"],
        baseURL,
        trace: "retain-on-failure",
    },
    webServer: {
        command: "npm run dev -- --host localhost --port 5173 --strictPort",
        url: baseURL,
        reuseExistingServer: false,
        timeout: 30_000,
        env: viteEnvironment,
    },
});
