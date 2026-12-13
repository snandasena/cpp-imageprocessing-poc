import {createServer} from "vite";
import {createBffServer} from "../../bff/src/server.js";
import {readConfig} from "../../bff/src/config.js";

process.env.VITE_CONNECTION_MODE = "bff";

const config = readConfig();
const bff = createBffServer({config});
const vite = await createServer({
    server: {
        host: "0.0.0.0",
        port: Number(process.env.VITE_PORT ?? 5173),
    },
});

try {
    await new Promise((resolve, reject) => {
        bff.server.once("error", reject);
        bff.server.listen(config.port, config.host, resolve);
    });
    await vite.listen();
    console.info(`[dev:bff] Frontend: http://localhost:${vite.config.server.port ?? 5173}`);
    console.info(`[dev:bff] BFF: http://${config.host}:${config.port}`);
    console.info(`[dev:bff] C++ backend: ${config.backendUrl}`);
} catch (error) {
    console.error("[dev:bff] Unable to start development services", error);
    await vite.close();
    await bff.close();
    process.exitCode = 1;
}

let stopping = false;
async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    console.info(`[dev:bff] Received ${signal}; stopping services`);
    try {
        await vite.close();
        await bff.close();
    } catch (error) {
        console.error("[dev:bff] Shutdown failed", error);
        process.exitCode = 1;
    }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
