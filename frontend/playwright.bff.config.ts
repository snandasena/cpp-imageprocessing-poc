import {defineConfig, devices} from "@playwright/test";

process.env.VITE_CONNECTION_MODE = "bff";

const baseURL = "http://127.0.0.1:4174";

export default defineConfig({
    testDir: "./tests/e2e",
    fullyParallel: true,
    reporter: "list",
    use: {
        ...devices["Desktop Chrome"],
        baseURL,
        trace: "retain-on-failure",
    },
    webServer: {
        command: "npm run dev -- --host 127.0.0.1 --port 4174 --strictPort",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
        env: {
            VITE_CONNECTION_MODE: "bff",
        },
    },
});
