import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {fileURLToPath} from "node:url";
import httpProxy from "http-proxy";
import {WebSocketServer} from "ws";
import {readConfig} from "./config.js";
import {createEventHub} from "./event-hub.js";
import {startRabbitConsumer} from "./rabbit-consumer.js";

const mimeTypes = new Map([
    [".css", "text/css; charset=utf-8"],
    [".html", "text/html; charset=utf-8"],
    [".ico", "image/x-icon"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".png", "image/png"],
    [".svg", "image/svg+xml"],
    [".txt", "text/plain; charset=utf-8"],
    [".webp", "image/webp"],
    [".yaml", "text/yaml; charset=utf-8"],
]);

function jsonResponse(response, status, value) {
    response.writeHead(status, {"Content-Type": "application/json; charset=utf-8"});
    response.end(JSON.stringify(value));
}

function serveFrontend(request, response, frontendDist) {
    if (request.method !== "GET" && request.method !== "HEAD") {
        jsonResponse(response, 404, {error: "Route not found"});
        return;
    }

    let pathname;
    try {
        pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    } catch (error) {
        console.warn("[bff] Rejected malformed frontend path", error);
        jsonResponse(response, 400, {error: "Invalid request path"});
        return;
    }

    const root = path.resolve(frontendDist);
    const requested = path.resolve(root, `.${pathname}`);
    const insideRoot = requested === root || requested.startsWith(`${root}${path.sep}`);
    const filePath = insideRoot && fs.existsSync(requested) && fs.statSync(requested).isFile()
        ? requested
        : path.join(root, "index.html");

    if (!fs.existsSync(filePath)) {
        jsonResponse(response, 503, {error: "Frontend build is missing; build frontend in BFF mode first"});
        return;
    }

    const contentType = mimeTypes.get(path.extname(filePath).toLowerCase()) ?? "application/octet-stream";
    response.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": filePath.endsWith("index.html") ? "no-cache" : "public, max-age=3600",
    });
    if (request.method === "HEAD") {
        response.end();
        return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on("error", (error) => {
        console.error("[bff] Failed to serve frontend asset", {filePath, error});
        if (!response.headersSent) jsonResponse(response, 500, {error: "Unable to serve frontend asset"});
        else response.destroy(error);
    });
    stream.pipe(response);
}

async function backendIsHealthy(backendUrl) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2_000);
    try {
        const response = await fetch(new URL("/api/health", backendUrl), {signal: controller.signal});
        return response.ok;
    } catch (error) {
        console.warn("[bff] C++ backend health check failed", error);
        return false;
    } finally {
        clearTimeout(timeout);
    }
}

export function createBffServer({config = readConfig(), brokerFactory = startRabbitConsumer} = {}) {
    const eventHub = createEventHub();
    const eventsSocketServer = new WebSocketServer({noServer: true});
    const proxy = httpProxy.createProxyServer({
        changeOrigin: true,
        proxyTimeout: 30_000,
        timeout: 30_000,
    });

    proxy.on("error", (error, request, response) => {
        console.error("[bff] Upstream proxy request failed", {
            path: request?.url,
            error,
        });
        if (response && "writeHead" in response && !response.headersSent) {
            jsonResponse(response, 502, {error: "The image service is unavailable"});
        } else if (response && "destroy" in response) {
            response.destroy(error);
        }
    });

    const server = http.createServer((request, response) => {
        let pathname;
        try {
            pathname = new URL(request.url, "http://localhost").pathname;
        } catch (error) {
            console.warn("[bff] Rejected malformed request URL", error);
            jsonResponse(response, 400, {error: "Invalid request URL"});
            return;
        }

        if (pathname === "/healthz") {
            void backendIsHealthy(config.backendUrl).then((backendConnected) => {
                const brokerConnected = brokerConsumer.connected;
                const ready = backendConnected && brokerConnected;
                jsonResponse(response, ready ? 200 : 503, {
                    status: ready ? "ok" : "degraded",
                    backend: backendConnected ? "connected" : "disconnected",
                    rabbitmq: brokerConnected ? "connected" : "disconnected",
                });
            });
            return;
        }

        if (pathname === "/api" || pathname.startsWith("/api/")) {
            proxy.web(request, response, {target: config.backendUrl});
            return;
        }
        serveFrontend(request, response, config.frontendDist);
    });

    server.on("upgrade", (request, socket, head) => {
        let pathname;
        try {
            pathname = new URL(request.url, "http://localhost").pathname;
        } catch (error) {
            console.warn("[bff] Rejected malformed WebSocket URL", error);
            socket.destroy();
            return;
        }

        if (pathname === "/ws/events") {
            eventsSocketServer.handleUpgrade(request, socket, head, (client) => {
                eventsSocketServer.emit("connection", client, request);
                eventHub.addClient(client);
            });
            return;
        }
        if (/^\/ws\/images\/\d+$/.test(pathname)) {
            proxy.ws(request, socket, head, {target: config.backendUrl});
            return;
        }
        socket.destroy();
    });

    const brokerConsumer = brokerFactory(config, eventHub.publish, (connected) => {
        eventHub.setBrokerConnected(connected);
    });

    async function close() {
        for (const client of eventsSocketServer.clients) client.close(1001, "BFF shutting down");
        await brokerConsumer.close();
        await new Promise((resolve) => eventsSocketServer.close(resolve));
        await new Promise((resolve, reject) => {
            if (!server.listening) {
                resolve();
                return;
            }
            server.close((error) => error ? reject(error) : resolve());
        });
    }

    return {server, brokerConsumer, close};
}

async function main() {
    const config = readConfig();
    const app = createBffServer({config});
    try {
        await new Promise((resolve, reject) => {
            const onError = (error) => {
                app.server.off("listening", onListening);
                reject(error);
            };
            const onListening = () => {
                app.server.off("error", onError);
                resolve();
            };
            app.server.once("error", onError);
            app.server.once("listening", onListening);
            app.server.listen(config.port, config.host);
        });
    } catch (error) {
        await app.close();
        throw error;
    }
    console.info(`[bff] Listening on http://${config.host}:${config.port}`);
    console.info(`[bff] Proxying image service at ${config.backendUrl}`);

    let closing = false;
    async function shutdown(signal) {
        if (closing) return;
        closing = true;
        console.info(`[bff] Received ${signal}; shutting down`);
        try {
            await app.close();
        } catch (error) {
            console.error("[bff] Shutdown failed", error);
            process.exitCode = 1;
        }
    }
    process.once("SIGINT", () => void shutdown("SIGINT"));
    process.once("SIGTERM", () => void shutdown("SIGTERM"));
    app.server.on("error", (error) => {
        console.error("[bff] HTTP server failed", error);
        process.exitCode = 1;
        void shutdown("HTTP server error");
    });
}

const isMain = process.argv[1] &&
    path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
    main().catch((error) => {
        console.error("[bff] Startup failed", error);
        process.exitCode = 1;
    });
}
