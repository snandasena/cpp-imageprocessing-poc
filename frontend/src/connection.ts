const configuredMode = import.meta.env.VITE_CONNECTION_MODE ?? "direct";
if (configuredMode !== "direct" && configuredMode !== "bff") {
    throw new Error('VITE_CONNECTION_MODE must be either "direct" or "bff".');
}

export const isBffMode = configuredMode === "bff";
export const apiBase = isBffMode
    ? ""
    : import.meta.env.VITE_API_URL ?? "http://localhost:8080";
export const stompUrl = import.meta.env.VITE_STOMP_URL ?? "ws://localhost:15674/ws";
export const stompUser = import.meta.env.VITE_STOMP_USER ?? "guest";
export const stompPassword = import.meta.env.VITE_STOMP_PASSWORD ?? "guest";

export function imageStreamUrl(imageId: string) {
    const base = isBffMode ? window.location.origin : apiBase;
    const url = new URL(`/ws/images/${encodeURIComponent(imageId)}`, base);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString();
}

export function eventStreamUrl() {
    if (!isBffMode) return stompUrl;
    const url = new URL("/ws/events", window.location.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString();
}
