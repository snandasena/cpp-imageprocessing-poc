import {Client} from "@stomp/stompjs";
import {useCallback, useEffect, useRef, useState} from "react";
import {apiBase, eventStreamUrl, imageStreamUrl, isBffMode, stompPassword, stompUrl, stompUser} from "./connection";

type ImageInfo = { id: string; version: number; width: number; height: number };
type ImageEvent = { type: string; imageId: string; version: number; width?: number; height?: number };
type EventEnvelope = { type: string; destination?: string; brokerConnected?: boolean; event?: ImageEvent; error?: string };

async function responseError(response: Response): Promise<Error> {
    const body = await response.json().catch(() => ({}));
    return new Error(body.error ?? `Request failed (${response.status})`);
}

export default function App() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const imageRef = useRef<ImageInfo | null>(null);
    const drawingRef = useRef<{ x: number; y: number } | null>(null);
    const [image, setImage] = useState<ImageInfo | null>(null);
    const [images, setImages] = useState<ImageInfo[]>([]);
    const [version, setVersion] = useState(0);
    const [status, setStatus] = useState("Choose a PNG or JPEG image to begin.");
    const [brokerConnected, setBrokerConnected] = useState(false);
    const [streamConnected, setStreamConnected] = useState(false);
    const [color, setColor] = useState("#e63946");
    const [brightness, setBrightness] = useState(20);

    const refreshImage = useCallback(async (id: string) => {
        console.info("[image-editor] Fetching image snapshot", {imageId: id});
        try {
            const response = await fetch(`${apiBase}/api/images/${id}`);
            if (!response.ok) throw await responseError(response);
            const blob = await response.blob();
            const nextVersion = Number(response.headers.get("X-Image-Version") ?? 0);
            const width = Number(response.headers.get("X-Image-Width") ?? 0);
            const height = Number(response.headers.get("X-Image-Height") ?? 0);
            const bitmap = await createImageBitmap(blob);
            const canvas = canvasRef.current;
            const current = imageRef.current;
            if (!canvas || !current || current.id !== id) {
                bitmap.close();
                return;
            }
            if (nextVersion < current.version) {
                console.debug("[image-editor] Ignoring stale HTTP snapshot", {
                    imageId: id,
                    snapshotVersion: nextVersion,
                    currentVersion: current.version,
                });
                bitmap.close();
                return;
            }
            canvas.width = width || bitmap.width;
            canvas.height = height || bitmap.height;
            const context = canvas.getContext("2d");
            context?.drawImage(bitmap, 0, 0);
            bitmap.close();
            setVersion(nextVersion);
            if (current && current.id === id) {
                const updated = {...current, version: nextVersion, width: canvas.width, height: canvas.height};
                imageRef.current = updated;
                setImage(updated);
                setImages((previous) => previous.map((entry) => entry.id === id ? updated : entry));
            }
            console.info("[image-editor] Image snapshot loaded", {
                imageId: id,
                version: nextVersion,
                width: canvas.width,
                height: canvas.height,
            });
        } catch (error) {
            console.error("[image-editor] Image snapshot refresh failed", {imageId: id, error});
            throw error;
        }
    }, []);

    const refreshImages = useCallback(async (selectLatest = false) => {
        console.info("[image-editor] Fetching uploaded images");
        const response = await fetch(`${apiBase}/api/images`);
        if (!response.ok) throw await responseError(response);
        const entries = await response.json() as ImageInfo[];
        setImages(entries);
        if (selectLatest && entries.length > 0) {
            const latest = entries[0];
            imageRef.current = latest;
            setImage(latest);
            setVersion(latest.version);
            setStatus(`Selected most recent image ${latest.id}.`);
        }
        console.info("[image-editor] Uploaded images loaded", {count: entries.length});
        return entries;
    }, []);

    const handleCatalogEvent = useCallback((event: ImageEvent) => {
        if (event.type !== "image.created") return;
        console.info("[image-editor] Image catalog event received", {
            imageId: event.imageId,
            version: event.version,
        });
        void refreshImages().catch((error: Error) => setStatus(error.message));
    }, [refreshImages]);

    const handleImageEvent = useCallback((event: ImageEvent) => {
        console.info("[image-editor] Image event received", {
            type: event.type,
            imageId: event.imageId,
            version: event.version,
        });
        const current = imageRef.current;
        if (!current || event.imageId !== current.id || event.version <= current.version) {
            console.debug("[image-editor] Ignoring unrelated or stale image event", {
                currentImageId: current?.id,
                currentVersion: current?.version,
                eventImageId: event.imageId,
                eventVersion: event.version,
            });
            return;
        }
        if (event.version !== current.version + 1) {
            console.warn("[image-editor] Image event version gap; fetching current snapshot", {
                currentVersion: current.version,
                eventVersion: event.version,
            });
            setStatus("Missed an image update; loading the current version.");
            void refreshImage(event.imageId).catch((error: Error) => setStatus(error.message));
            return;
        }
        const updated = {...current, version: event.version};
        imageRef.current = updated;
        setImage(updated);
        setVersion(event.version);
        setImages((previous) => previous.map((entry) =>
            entry.id === event.imageId ? {...entry, version: event.version} : entry,
        ));
        console.info("[image-editor] Synchronized image version from event", {
            imageId: event.imageId,
            version: event.version,
        });
    }, [refreshImage]);

    useEffect(() => {
        void refreshImages(true).catch((error: Error) => {
            console.error("[image-editor] Failed to load uploaded images", error);
            setStatus(error.message);
        });
    }, [refreshImages]);

    useEffect(() => {
        imageRef.current = image;
    }, [image]);

    useEffect(() => {
        if (isBffMode) {
            let disposed = false;
            let reconnectTimer: number | undefined;
            let socket: WebSocket | null = null;

            function connect() {
                console.info("[image-editor] Connecting to BFF event stream");
                socket = new WebSocket(eventStreamUrl());
                socket.onopen = () => {
                    if (disposed || !socket || socket.readyState !== WebSocket.OPEN) return;
                    socket.send(JSON.stringify({
                        type: "subscribe",
                        destination: "/topic/image.catalog",
                    }));
                    if (image) {
                        socket.send(JSON.stringify({
                            type: "subscribe",
                            destination: `/topic/image.${image.id}`,
                        }));
                    }
                };
                socket.onmessage = (message) => {
                    if (disposed) return;
                    let envelope: EventEnvelope;
                    try {
                        envelope = JSON.parse(String(message.data)) as EventEnvelope;
                    } catch (error) {
                        console.error("[image-editor] Unable to parse BFF event message", error);
                        setStatus("Received an invalid event message from the BFF.");
                        return;
                    }
                    if (envelope.type === "status") {
                        setBrokerConnected(envelope.brokerConnected === true);
                        return;
                    }
                    if (envelope.type === "error") {
                        console.error("[image-editor] BFF event stream error", {error: envelope.error});
                        setStatus(envelope.error ?? "The BFF event stream reported an error.");
                        return;
                    }
                    if (envelope.type !== "event" || !envelope.event) {
                        console.warn("[image-editor] Ignoring unsupported BFF event message", envelope);
                        return;
                    }
                    if (envelope.destination === "/topic/image.catalog") {
                        handleCatalogEvent(envelope.event);
                    } else {
                        handleImageEvent(envelope.event);
                    }
                };
                socket.onerror = (error) => {
                    console.error("[image-editor] BFF event stream error", error);
                };
                socket.onclose = (event) => {
                    if (disposed) return;
                    setBrokerConnected(false);
                    console.warn("[image-editor] BFF event stream closed; reconnecting", {
                        code: event.code,
                        reason: event.reason,
                    });
                    reconnectTimer = window.setTimeout(connect, 3000);
                };
            }

            connect();
            return () => {
                disposed = true;
                if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
                if (socket && (socket.readyState === WebSocket.CONNECTING ||
                    socket.readyState === WebSocket.OPEN)) {
                    socket.close(1000, "Event stream closed");
                }
                setBrokerConnected(false);
            };
        }

        const client = new Client({
            brokerURL: stompUrl,
            connectHeaders: {login: stompUser, passcode: stompPassword},
            reconnectDelay: 3000,
            onConnect: () => {
                console.info("[image-editor] STOMP connected");
                setBrokerConnected(true);
                client.subscribe("/topic/image.catalog", (frame) => {
                    let event: ImageEvent;
                    try {
                        event = JSON.parse(frame.body) as ImageEvent;
                    } catch {
                        console.error("[image-editor] Unable to parse STOMP image catalog event");
                        setStatus("Received an invalid image catalog event from the broker.");
                        return;
                    }
                    handleCatalogEvent(event);
                });
                if (image) subscribeToImage(client, image.id);
            },
            onDisconnect: () => {
                console.info("[image-editor] STOMP disconnected");
                setBrokerConnected(false);
            },
            onWebSocketClose: (event) => {
                console.warn("[image-editor] STOMP WebSocket closed", {
                    code: event.code,
                    reason: event.reason,
                });
                setBrokerConnected(false);
            },
            onStompError: (frame) => {
                console.error("[image-editor] STOMP broker error", {message: frame.headers.message});
                setStatus("The event broker reported a STOMP error.");
            },
        });

        function subscribeToImage(stomp: Client, id: string) {
            const destination = `/topic/image.${id}`;
            console.info("[image-editor] Subscribing to image events", {imageId: id, destination});
            stomp.subscribe(destination, (frame) => {
                let event: ImageEvent;
                try {
                    event = JSON.parse(frame.body) as ImageEvent;
                } catch {
                    console.error("[image-editor] Unable to parse STOMP image event");
                    setStatus("Received an invalid image event from the broker.");
                    return;
                }
                handleImageEvent(event);
            });
        }

        console.info("[image-editor] Connecting to STOMP broker");
        client.activate();
        return () => {
            console.info("[image-editor] Closing STOMP client");
            void client.deactivate();
        };
    }, [handleCatalogEvent, handleImageEvent, image?.id]);

    useEffect(() => {
        if (!image) return;

        let disposed = false;
        let reconnectTimer: number | undefined;
        let socket: WebSocket | null = null;
        let lastFrameVersion = 0;
        const imageId = image.id;

        function connect() {
            console.info("[image-editor] Connecting to JPEG image stream", {imageId});
            socket = new WebSocket(imageStreamUrl(imageId));
            socket.binaryType = "arraybuffer";
            socket.onopen = () => {
                if (disposed) return;
                console.info("[image-editor] JPEG image stream connected", {imageId});
                setStreamConnected(true);
            };
            socket.onmessage = async (message) => {
                if (disposed) return;
                try {
                    if (!(message.data instanceof ArrayBuffer) || message.data.byteLength <= 8) {
                        throw new Error("Received an invalid JPEG image frame");
                    }
                    const frame = message.data;
                    const frameVersion = Number(new DataView(frame).getBigUint64(0, false));
                    if (!Number.isSafeInteger(frameVersion)) {
                        throw new Error("Received an image frame with an unsupported version");
                    }

                    const current = imageRef.current;
                    if (!current || current.id !== imageId || frameVersion <= lastFrameVersion ||
                        frameVersion < current.version) {
                        console.debug("[image-editor] Ignoring stale JPEG frame", {imageId, frameVersion});
                        return;
                    }

                    const bitmap = await createImageBitmap(
                        new Blob([frame.slice(8)], {type: "image/jpeg"}),
                    );
                    const latest = imageRef.current;
                    const canvas = canvasRef.current;
                    if (disposed || !latest || latest.id !== imageId || !canvas ||
                        frameVersion <= lastFrameVersion || frameVersion < latest.version) {
                        bitmap.close();
                        return;
                    }

                    canvas.width = bitmap.width;
                    canvas.height = bitmap.height;
                    const context = canvas.getContext("2d");
                    context?.drawImage(bitmap, 0, 0);
                    bitmap.close();

                    lastFrameVersion = frameVersion;
                    const updated = {
                        ...latest,
                        version: Math.max(latest.version, frameVersion),
                        width: canvas.width,
                        height: canvas.height,
                    };
                    imageRef.current = updated;
                    setVersion(updated.version);
                    setImage(updated);
                    setImages((previous) => previous.map((entry) => entry.id === imageId ? updated : entry));
                    console.info("[image-editor] JPEG frame rendered", {
                        imageId,
                        version: frameVersion,
                        width: canvas.width,
                        height: canvas.height,
                        bytes: frame.byteLength - 8,
                    });
                } catch (error) {
                    console.error("[image-editor] Failed to render JPEG stream frame", {imageId, error});
                    setStatus(error instanceof Error ? error.message : "Unable to render image frame.");
                }
            };
            socket.onerror = (error) => {
                console.error("[image-editor] JPEG image stream error", {imageId, error});
            };
            socket.onclose = (event) => {
                if (disposed) return;
                setStreamConnected(false);
                console.warn("[image-editor] JPEG image stream closed; reconnecting", {
                    imageId,
                    code: event.code,
                    reason: event.reason,
                });
                reconnectTimer = window.setTimeout(connect, 3000);
            };
        }

        setStreamConnected(false);
        connect();
        return () => {
            disposed = true;
            if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
            if (socket && (socket.readyState === WebSocket.CONNECTING ||
                socket.readyState === WebSocket.OPEN)) {
                socket.close(1000, "Image stream closed");
            }
        };
    }, [image?.id]);

    async function upload(file?: File) {
        if (!file) return;
        if (!["image/png", "image/jpeg"].includes(file.type)) {
            console.warn("[image-editor] Rejected unsupported image type", {mimeType: file.type});
            setStatus("Please choose a PNG or JPEG image.");
            return;
        }
        console.info("[image-editor] Uploading image", {
            fileName: file.name,
            mimeType: file.type,
            bytes: file.size,
        });
        setStatus("Uploading image…");
        try {
            const response = await fetch(`${apiBase}/api/images`, {
                method: "POST",
                headers: {"Content-Type": file.type},
                body: await file.arrayBuffer(),
            });
            if (!response.ok) throw await responseError(response);
            const result = await response.json() as ImageInfo;
            const canvas = canvasRef.current;
            if (canvas) {
                canvas.width = result.width;
                canvas.height = result.height;
            }
            setImages((previous) => [result, ...previous.filter((entry) => entry.id !== result.id)]);
            setImage(result);
            imageRef.current = result;
            setVersion(result.version);
            console.info("[image-editor] Image upload complete", {
                imageId: result.id,
                version: result.version,
                width: result.width,
                height: result.height,
            });
            setStatus(`Image ${result.id} is ready.`);
        } catch (error) {
            console.error("[image-editor] Image upload failed", error);
            setStatus(error instanceof Error ? error.message : "Image upload failed.");
        }
    }

    function selectImage(id: string) {
        const selected = images.find((entry) => entry.id === id);
        if (!selected) return;
        drawingRef.current = null;
        const canvas = canvasRef.current;
        if (canvas) {
            canvas.width = selected.width;
            canvas.height = selected.height;
        }
        imageRef.current = selected;
        setImage(selected);
        setVersion(selected.version);
        setStatus(`Selected image ${selected.id}; loading its latest rendered version.`);
        console.info("[image-editor] Selected previously uploaded image", {imageId: selected.id});
    }

    async function applyOperation(operation: Record<string, unknown>) {
        const current = imageRef.current;
        if (!current) {
            console.warn("[image-editor] Ignoring image operation because no image is loaded", {
                operationType: operation.type,
            });
            return;
        }
        console.info("[image-editor] Sending image operation", {
            imageId: current.id,
            operationType: operation.type,
        });
        try {
            const response = await fetch(`${apiBase}/api/images/${current.id}/operations`, {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify(operation),
            });
            if (!response.ok) throw await responseError(response);
            const result = await response.json() as { version: number };
            console.info("[image-editor] Image operation accepted", {
                imageId: current.id,
                operationType: operation.type,
                version: result.version,
            });
            const latest = imageRef.current;
            if (latest && latest.id === current.id) {
                const updated = {...latest, version: Math.max(latest.version, result.version)};
                imageRef.current = updated;
                setVersion(updated.version);
                setImage(updated);
                setImages((previous) => previous.map((entry) => entry.id === current.id ? updated : entry));
            }
            setStatus(`Saved version ${result.version}.`);
        } catch (error) {
            console.error("[image-editor] Image operation failed", {
                imageId: current.id,
                operationType: operation.type,
                error,
            });
            setStatus(error instanceof Error ? error.message : "Image operation failed.");
        }
    }

    function canvasPoint(event: React.PointerEvent<HTMLCanvasElement>) {
        const canvas = event.currentTarget;
        const bounds = canvas.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(canvas.width - 1, Math.round((event.clientX - bounds.left) * canvas.width / bounds.width))),
            y: Math.max(0, Math.min(canvas.height - 1, Math.round((event.clientY - bounds.top) * canvas.height / bounds.height))),
        };
    }

    function finishLine(event: React.PointerEvent<HTMLCanvasElement>) {
        const start = drawingRef.current;
        drawingRef.current = null;
        if (!start) return;
        const end = canvasPoint(event);
        void applyOperation({type: "line", x1: start.x, y1: start.y, x2: end.x, y2: end.y, color, thickness: 3});
    }

    return (
        <main className="app-shell">
            <header className="topbar">
                <div>
                    <p className="eyebrow">CANVAS / LIVE</p>
                    <h1>Image editor</h1>
                </div>
                <div className="connection-status">
                    <div className={`connection ${streamConnected ? "online" : ""}`}>
                        <span/>{streamConnected ? "JPEG image stream connected" : "Connecting to image stream"}
                    </div>
                    <div className={`connection ${brokerConnected ? "online" : ""}`}>
                        <span/>{brokerConnected ? (isBffMode ? "BFF event stream connected" : "Event broker connected") :
                            (isBffMode ? "Connecting to BFF event stream" : "Connecting to event broker")}
                    </div>
                </div>
            </header>
            <section className="workspace">
                <aside className="controls">
                    <label className="upload-button">
                        Open image
                        <input type="file" accept="image/png,image/jpeg" onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            void upload(file);
                        }}/>
                    </label>
                    {images.length > 0 && (
                        <label className="image-selector">
                            Uploaded images
                            <select aria-label="Uploaded images" value={image?.id ?? ""}
                                    onChange={(event) => selectImage(event.target.value)}>
                                {images.map((entry) => (
                                    <option key={entry.id} value={entry.id}>
                                        Image {entry.id} · {entry.width} × {entry.height}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <div className="control-group">
                        <h2>Draw line</h2>
                        <p>Drag on the image to draw.</p>
                        <label className="color-control">Line color <input type="color" value={color}
                                                                           onChange={(event) => setColor(event.target.value)}/></label>
                    </div>
                    <div className="control-group">
                        <h2>Adjust image</h2>
                        <button disabled={!image} onClick={() => void applyOperation({type: "grayscale"})}>Convert to
                            grayscale
                        </button>
                        <label className="range-control">
                            Brightness <span>{brightness > 0 ? "+" : ""}{brightness}</span>
                            <input type="range" min="-100" max="100" value={brightness}
                                   onChange={(event) => setBrightness(Number(event.target.value))}/>
                        </label>
                        <button className="secondary" disabled={!image}
                                onClick={() => void applyOperation({type: "brightness", delta: brightness})}>Apply
                            brightness
                        </button>
                    </div>
                    <div className="sidebar-footer">
                        <nav className="api-reference-links" aria-label="API documentation">
                            <a href="/api-reference.html" target="_blank" rel="noopener noreferrer">Interactive API docs</a>
                            <a href="/openapi.yaml" target="_blank" rel="noopener noreferrer">OpenAPI spec</a>
                            <a href="/asyncapi-reference.html" target="_blank" rel="noopener noreferrer">Streaming API docs</a>
                            <a href="/asyncapi.yaml" target="_blank" rel="noopener noreferrer">AsyncAPI spec</a>
                        </nav>
                        <p className="status" role="status">{status}</p>
                    </div>
                </aside>
                <section className="canvas-area">
                    <div className="canvas-toolbar">
                        <span>{image ? `Image ${image.id}` : "No image loaded"}</span>
                        <span>{image ? `Version ${version} · ${image.width} × ${image.height}` : "PNG or JPEG"}</span>
                    </div>
                    <div className="canvas-stage">
                        {image ? (
                            <canvas
                                ref={canvasRef}
                                onPointerDown={(event) => {
                                    drawingRef.current = canvasPoint(event);
                                    event.currentTarget.setPointerCapture(event.pointerId);
                                }}
                                onPointerUp={finishLine}
                                aria-label="Image canvas. Drag to draw a line."
                            />
                        ) : <div className="empty-state"><span className="image-icon">▧</span><strong>Your canvas is
                            ready</strong><span>Open a PNG or JPEG to start editing</span></div>}
                    </div>
                </section>
            </section>
        </main>
    );
}
