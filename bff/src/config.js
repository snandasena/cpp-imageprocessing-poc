import path from "node:path";
import {fileURLToPath} from "node:url";
import dotenv from "dotenv";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({path: path.join(packageRoot, ".env"), quiet: true});

function portFromEnvironment(name, fallback) {
    const text = process.env[name] ?? String(fallback);
    if (!/^\d+$/.test(text)) {
        throw new Error(`${name} must be a TCP port from 1 to 65535`);
    }
    const port = Number(text);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${name} must be a TCP port from 1 to 65535`);
    }
    return port;
}

function backendUrlFromEnvironment() {
    const value = process.env.BFF_BACKEND_URL ?? "http://127.0.0.1:8080";
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new Error("BFF_BACKEND_URL must be a valid HTTP or HTTPS URL");
    }
    if (!["http:", "https:"].includes(url.protocol)) {
        throw new Error("BFF_BACKEND_URL must use HTTP or HTTPS");
    }
    return url.origin;
}

export function readConfig() {
    return {
        host: process.env.BFF_HOST ?? "127.0.0.1",
        port: portFromEnvironment("BFF_PORT", 3000),
        backendUrl: backendUrlFromEnvironment(),
        frontendDist: path.resolve(packageRoot, "../frontend/dist"),
        amqp: {
            protocol: "amqp",
            hostname: process.env.AMQP_HOST ?? "localhost",
            port: portFromEnvironment("AMQP_PORT", 5672),
            username: process.env.AMQP_USER ?? "guest",
            password: process.env.AMQP_PASSWORD ?? "guest",
            vhost: process.env.AMQP_VHOST ?? "/",
        },
        exchange: process.env.AMQP_EXCHANGE ?? "amq.topic",
    };
}
