import WebSocket from "ws";

function destinationInfo(destination) {
    if (destination === "/topic/image.catalog") {
        return {kind: "catalog"};
    }
    const match = /^\/topic\/image\.(\d+)$/.exec(destination);
    return match ? {kind: "image", imageId: match[1]} : null;
}

export function createEventHub() {
    const clients = new Map();
    let brokerConnected = false;

    function send(socket, value) {
        if (socket.readyState !== WebSocket.OPEN) return;
        socket.send(JSON.stringify(value), (error) => {
            if (error) console.error("[bff] Failed to send event to browser", error);
        });
    }

    function handleCommand(socket, state, data) {
        let command;
        try {
            command = JSON.parse(data.toString());
        } catch (error) {
            console.warn("[bff] Ignoring invalid browser event command", error);
            send(socket, {type: "error", error: "Event command must be valid JSON."});
            return;
        }

        if (!command || !["subscribe", "unsubscribe"].includes(command.type) ||
            typeof command.destination !== "string") {
            send(socket, {type: "error", error: "Unsupported event command."});
            return;
        }

        const info = destinationInfo(command.destination);
        if (!info) {
            send(socket, {type: "error", error: "Unsupported event destination."});
            return;
        }

        const subscriptions = info.kind === "catalog" ? state.catalog : state.imageIds.has(info.imageId);
        if (command.type === "subscribe") {
            if (info.kind === "catalog") state.catalog = true;
            else state.imageIds.add(info.imageId);
        } else if (info.kind === "catalog") {
            state.catalog = false;
        } else {
            state.imageIds.delete(info.imageId);
        }
        console.info("[bff] Browser event subscription updated", {
            destination: command.destination,
            subscribed: command.type === "subscribe",
            wasSubscribed: subscriptions,
        });
    }

    function addClient(socket) {
        const state = {catalog: false, imageIds: new Set()};
        clients.set(socket, state);
        socket.on("message", (data) => handleCommand(socket, state, data));
        socket.on("close", () => clients.delete(socket));
        socket.on("error", (error) => {
            console.warn("[bff] Browser event WebSocket error", error);
            clients.delete(socket);
        });
        send(socket, {type: "status", brokerConnected});
    }

    function publish(routingKey, event) {
        const catalog = routingKey === "image.catalog";
        const imageMatch = /^image\.(\d+)$/.exec(routingKey);
        if (!catalog && !imageMatch) {
            console.warn("[bff] Ignoring event with unsupported routing key", {routingKey});
            return;
        }

        const destination = `/topic/${routingKey}`;
        for (const [socket, state] of clients) {
            const subscribed = catalog ? state.catalog : state.imageIds.has(imageMatch[1]);
            if (subscribed) send(socket, {type: "event", destination, event});
        }
    }

    function setBrokerConnected(connected) {
        if (brokerConnected === connected) return;
        brokerConnected = connected;
        for (const socket of clients.keys()) {
            send(socket, {type: "status", brokerConnected});
        }
    }

    return {addClient, publish, setBrokerConnected};
}
