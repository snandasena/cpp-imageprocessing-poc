import assert from "node:assert/strict";
import http from "node:http";
import {once} from "node:events";
import test from "node:test";
import WebSocket, {WebSocketServer} from "ws";
import {createBffServer} from "../src/server.js";

async function listen(server) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
    if (!server.listening) return;
    await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
}

function fakeBrokerFactory() {
    let publish;
    return {
        factory: (_config, onEvent, onConnectionChange) => {
            publish = onEvent;
            onConnectionChange(true);
            return {
                connected: true,
                close: async () => {},
            };
        },
        publish(routingKey, event) {
            if (!publish) throw new Error("BFF event consumer was not initialized");
            publish(routingKey, event);
        },
    };
}

test("proxies REST requests and binary image WebSocket frames", async (t) => {
    const upstream = http.createServer((request, response) => {
        if (request.url === "/api/health") {
            response.writeHead(200, {"Content-Type": "application/json"});
            response.end(JSON.stringify({status: "ok"}));
            return;
        }
        const chunks = [];
        request.on("data", (chunk) => chunks.push(chunk));
        request.on("end", () => {
            response.writeHead(201, {"Content-Type": "application/octet-stream"});
            response.end(Buffer.concat(chunks));
        });
    });
    const upstreamSockets = new WebSocketServer({noServer: true});
    upstream.on("upgrade", (request, socket, head) => {
        upstreamSockets.handleUpgrade(request, socket, head, (client) => {
            upstreamSockets.emit("connection", client, request);
        });
    });
    upstreamSockets.on("connection", (socket) => socket.send(Buffer.from([0, 1, 2, 255])));

    const broker = fakeBrokerFactory();
    const upstreamUrl = await listen(upstream);
    const app = createBffServer({
        config: {backendUrl: upstreamUrl, frontendDist: "missing-frontend-build"},
        brokerFactory: broker.factory,
    });
    const bffUrl = await listen(app.server);
    t.after(async () => {
        await app.close();
        upstreamSockets.close();
        await close(upstream);
    });

    const body = Buffer.from([9, 8, 7, 0]);
    const response = await fetch(`${bffUrl}/api/images`, {method: "POST", body});
    assert.equal(response.status, 201);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), body);
    const health = await fetch(`${bffUrl}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
        status: "ok",
        backend: "connected",
        rabbitmq: "connected",
    });

    const imageSocket = new WebSocket(`${bffUrl.replace("http:", "ws:")}/ws/images/12`);
    const [frame] = await once(imageSocket, "message");
    assert.deepEqual(Buffer.from(frame), Buffer.from([0, 1, 2, 255]));
    imageSocket.close();
});

test("forwards RabbitMQ events only to subscribed browser destinations", async (t) => {
    const broker = fakeBrokerFactory();
    const app = createBffServer({
        config: {backendUrl: "http://127.0.0.1:8080", frontendDist: "missing-frontend-build"},
        brokerFactory: broker.factory,
    });
    const bffUrl = await listen(app.server);
    t.after(() => app.close());

    const socket = new WebSocket(`${bffUrl.replace("http:", "ws:")}/ws/events`);
    const firstMessage = once(socket, "message");
    await once(socket, "open");
    assert.deepEqual(JSON.parse((await firstMessage)[0].toString()), {
        type: "status",
        brokerConnected: true,
    });

    socket.send(JSON.stringify({type: "subscribe", destination: "/topic/image.catalog"}));
    socket.send(JSON.stringify({type: "subscribe", destination: "/topic/image.12"}));
    await new Promise((resolve) => setTimeout(resolve, 10));

    const catalogMessage = once(socket, "message");
    broker.publish("image.catalog", {type: "image.created", imageId: "13", version: 1});
    assert.deepEqual(JSON.parse((await catalogMessage)[0].toString()), {
        type: "event",
        destination: "/topic/image.catalog",
        event: {type: "image.created", imageId: "13", version: 1},
    });

    const imageMessage = once(socket, "message");
    broker.publish("image.12", {type: "image.changed", imageId: "12", version: 2});
    assert.deepEqual(JSON.parse((await imageMessage)[0].toString()), {
        type: "event",
        destination: "/topic/image.12",
        event: {type: "image.changed", imageId: "12", version: 2},
    });

    const noMessage = new Promise((resolve) => {
        const onMessage = () => {
            clearTimeout(timer);
            resolve(true);
        };
        const timer = setTimeout(() => {
            socket.off("message", onMessage);
            resolve(false);
        }, 20);
        socket.once("message", onMessage);
    });
    broker.publish("image.13", {type: "image.changed", imageId: "13", version: 2});
    assert.equal(await noMessage, false);
    socket.close();
});
