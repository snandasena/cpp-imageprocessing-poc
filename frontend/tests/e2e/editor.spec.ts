import {expect, test, type Page, type WebSocketRoute} from "@playwright/test";

type Operation = Record<string, unknown>;
const isBffMode = process.env.VITE_CONNECTION_MODE === "bff";

// @ts-ignore
async function createPng(page: Page): Promise<Buffer> {
    const dataUrl = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 100;
        canvas.height = 100;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas 2D context is unavailable");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png");
    });
    return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}

// @ts-ignore
async function createJpeg(page: Page): Promise<Buffer> {
    const dataUrl = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 100;
        canvas.height = 100;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas 2D context is unavailable");
        context.fillStyle = "#e63946";
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", 0.85);
    });
    return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}

// @ts-ignore
function versionedFrame(version: number, jpeg: Buffer): Buffer {
    const frame = Buffer.alloc(8 + jpeg.length);
    frame.writeBigUInt64BE(BigInt(version));
    jpeg.copy(frame, 8);
    return frame;
}

async function mockImageApi(page: Page, operationError?: string) {
    const operations: Operation[] = [];
    // @ts-ignore
    const streamClients: Array<(frame: Buffer) => void> = [];
    // @ts-ignore
    const stompSubscriptions = new Map<string, { socket: WebSocketRoute; id: string }>();
    const images: Array<{ id: string; version: number; width: number; height: number }> = [];
    const png = await createPng(page);
    const jpeg = await createJpeg(page);

    await page.routeWebSocket(isBffMode ? "**/ws/events" : "**/ws", (socket) => {
        if (isBffMode) {
            socket.send(JSON.stringify({type: "status", brokerConnected: true}));
            socket.onMessage((message) => {
                let command: {type?: string; destination?: string};
                try {
                    command = JSON.parse(message.toString()) as {type?: string; destination?: string};
                } catch {
                    return;
                }
                if (command.type === "subscribe" && command.destination) {
                    stompSubscriptions.set(command.destination, {socket, id: command.destination});
                } else if (command.type === "unsubscribe" && command.destination) {
                    stompSubscriptions.delete(command.destination);
                }
            });
            return;
        }

        socket.onMessage((message) => {
            const text = message.toString();
            const command = text.split("\n", 1)[0];
            if (command === "CONNECT" || command === "STOMP") {
                socket.send("CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0");
            } else if (command === "SUBSCRIBE") {
                const destination = text.match(/^destination:(.+)$/m)?.[1];
                const id = text.match(/^id:(.+)$/m)?.[1];
                if (destination && id) stompSubscriptions.set(destination, {socket, id});
            }
        });
    });

    await page.routeWebSocket("**/ws/images/**", (socket) => {
        streamClients.push((frame) => socket.send(frame));
        socket.send(versionedFrame(1, jpeg));
    });

    await page.route("**/api/**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());

        if (request.method() === "OPTIONS") {
            await route.fulfill({
                status: 204,
                headers: {
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                    "Access-Control-Allow-Headers": "content-type",
                },
            });
            return;
        }

        if (url.pathname === "/api/images" && request.method() === "POST") {
            const image = {
                id: `test-image-${images.length + 1}`,
                version: 1,
                width: 100,
                height: 100,
            };
            images.unshift(image);
            await route.fulfill({
                status: 201,
                contentType: "application/json",
                headers: {"Access-Control-Allow-Origin": "*"},
                body: JSON.stringify(image),
            });
            return;
        }

        if (url.pathname === "/api/images" && request.method() === "GET") {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                headers: {"Access-Control-Allow-Origin": "*"},
                body: JSON.stringify(images),
            });
            return;
        }

        if (url.pathname.startsWith("/api/images/") && request.method() === "GET") {
            const id = url.pathname.split("/")[3];
            const image = images.find((entry) => entry.id === id);
            if (!image) {
                await route.fulfill({status: 404, contentType: "application/json", body: "{}"});
                return;
            }
            await route.fulfill({
                status: 200,
                contentType: "image/png",
                headers: {
                    "Access-Control-Allow-Origin": "*",
                    "X-Image-Version": String(image.version),
                    "X-Image-Width": "100",
                    "X-Image-Height": "100",
                },
                body: png,
            });
            return;
        }

        const operationMatch = url.pathname.match(/^\/api\/images\/([^/]+)\/operations$/);
        if (operationMatch && request.method() === "POST") {
            operations.push(request.postDataJSON() as Operation);
            if (operationError) {
                await route.fulfill({
                    status: 400,
                    contentType: "application/json",
                    headers: {"Access-Control-Allow-Origin": "*"},
                    body: JSON.stringify({error: operationError}),
                });
                return;
            }
            const image = images.find((entry) => entry.id === operationMatch[1]);
            if (!image) {
                await route.fulfill({status: 404, contentType: "application/json", body: "{}"});
                return;
            }
            image.version += 1;
            for (const sendFrame of streamClients) sendFrame(versionedFrame(image.version, jpeg));
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                headers: {"Access-Control-Allow-Origin": "*"},
                body: JSON.stringify({version: image.version}),
            });
            return;
        }

        await route.fulfill({
            status: 404,
            contentType: "application/json",
            headers: {"Access-Control-Allow-Origin": "*"},
            body: "{}",
        });
    });

    function publishEvent(destination: string, event: Record<string, unknown>) {
        const subscription = stompSubscriptions.get(destination);
        if (!subscription) throw new Error(`No STOMP subscription for ${destination}`);
        if (isBffMode) {
            subscription.socket.send(JSON.stringify({type: "event", destination, event}));
            return;
        }
        const body = JSON.stringify(event);
        subscription.socket.send(
            `MESSAGE\nsubscription:${subscription.id}\nmessage-id:mock-${Date.now()}\n` +
            `destination:${destination}\ncontent-type:application/json\n\n${body}\0`,
        );
    }

    return {
        operations,
        async waitForSubscription(destination: string) {
            await expect.poll(() => stompSubscriptions.has(destination)).toBe(true);
        },
        publishEvent,
        publishImageFrame(version: number) {
            for (const sendFrame of streamClients) sendFrame(versionedFrame(version, jpeg));
        },
        addRemoteImage() {
            const image = {
                id: `test-image-${images.length + 1}`,
                version: 1,
                width: 100,
                height: 100,
            };
            images.unshift(image);
            publishEvent("/topic/image.catalog", {
                type: "image.created",
                imageId: image.id,
                version: image.version,
                width: image.width,
                height: image.height,
            });
        },
    };
}

async function uploadSampleImage(page: Page) {
    const png = await createPng(page);
    await page.getByLabel("Open image").setInputFiles({
        name: "sample.png",
        mimeType: "image/png",
        buffer: png,
    });
    await expect(page.getByRole("status")).toHaveText(/Image test-image-\d+ is ready\./);
}

test("uploads an image and sends a valid line operation when drawing", async ({page}) => {
    const {operations} = await mockImageApi(page);
    await page.goto("/");
    await uploadSampleImage(page);

    const canvas = page.locator('canvas[aria-label="Image canvas. Drag to draw a line."]');
    await expect(canvas).toBeVisible();
    await expect(page.getByText("JPEG image stream connected")).toBeVisible();
    await expect.poll(async () => {
        const pixel = await canvas.evaluate((element) => {
            if (!(element instanceof HTMLCanvasElement)) return [];
            const context = element.getContext("2d");
            return context ? Array.from(context.getImageData(50, 50, 1, 1).data) : [];
        });
        return pixel.length === 4 && pixel[0] > 150 && pixel[1] < 100 && pixel[2] < 100;
    }).toBe(true);
    const bounds = await canvas.boundingBox();
    expect(bounds).not.toBeNull();
    if (!bounds) throw new Error("Image canvas has no visible bounds");

    const canvasSize = await canvas.evaluate((element) => ({
        width: element.width,
        height: element.height,
        displayWidth: element.getBoundingClientRect().width,
        displayHeight: element.getBoundingClientRect().height,
    }));
    const imagePoint = (x: number, y: number) => ({
        x: Math.round(x * canvasSize.width / canvasSize.displayWidth),
        y: Math.round(y * canvasSize.height / canvasSize.displayHeight),
    });
    const start = imagePoint(20, 20);
    const end = imagePoint(70, 80);

    await page.mouse.move(bounds.x + 20, bounds.y + 20);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 70, bounds.y + 80);
    await page.mouse.up();

    await expect(page.getByRole("status")).toHaveText("Saved version 2.");
    expect(operations).toEqual([{
        type: "line",
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        color: "#e63946",
        thickness: 3,
    }]);
});

test("keeps previous uploads available and lets the user select one", async ({page}) => {
    const mock = await mockImageApi(page);
    await page.goto("/");
    await uploadSampleImage(page);
    await uploadSampleImage(page);

    const imageSelector = page.getByLabel("Uploaded images");
    await expect(imageSelector.locator("option")).toHaveCount(2);
    await expect(imageSelector).toHaveValue("test-image-2");

    await mock.waitForSubscription("/topic/image.catalog");
    mock.addRemoteImage();
    await expect(imageSelector.locator("option")).toHaveCount(3);

    await imageSelector.selectOption("test-image-1");
    await mock.waitForSubscription("/topic/image.test-image-1");
    await expect(page.locator(".canvas-toolbar")).toContainText("Image test-image-1");
    await expect(page.getByRole("status")).toHaveText(
        "Selected image test-image-1; loading its latest rendered version.",
    );
});

test("synchronizes external edits through the configured event transport and renders the WebSocket frame", async ({page}) => {
    const mock = await mockImageApi(page);
    await page.goto("/");
    await uploadSampleImage(page);
    await mock.waitForSubscription("/topic/image.test-image-1");

    mock.publishEvent("/topic/image.test-image-1", {
        type: "image.changed",
        imageId: "test-image-1",
        version: 2,
        operation: {type: "grayscale"},
    });
    mock.publishImageFrame(2);

    await expect(page.locator(".canvas-toolbar")).toContainText("Version 2");
    expect(mock.operations).toHaveLength(0);
});

test("sends grayscale and brightness operations", async ({page}) => {
    const {operations} = await mockImageApi(page);
    await page.goto("/");
    await uploadSampleImage(page);

    await page.getByRole("button", {name: "Convert to grayscale"}).click();
    await expect(page.getByRole("status")).toHaveText("Saved version 2.");
    await page.getByRole("button", {name: "Apply brightness"}).click();
    await expect(page.getByRole("status")).toHaveText("Saved version 3.");

    expect(operations).toEqual([
        {type: "grayscale"},
        {type: "brightness", delta: 20},
    ]);
});

test("rejects unsupported image types before upload", async ({page}) => {
    const {operations} = await mockImageApi(page);
    await page.goto("/");

    await page.getByLabel("Open image").setInputFiles({
        name: "sample.gif",
        mimeType: "image/gif",
        buffer: Buffer.from("not an image"),
    });

    await expect(page.getByRole("status")).toHaveText("Please choose a PNG or JPEG image.");
    expect(operations).toHaveLength(0);
});

test("shows operation errors returned by the image service", async ({page}) => {
    const {operations} = await mockImageApi(page, "Image operation was rejected.");
    await page.goto("/");
    await uploadSampleImage(page);

    await page.getByRole("button", {name: "Convert to grayscale"}).click();

    await expect(page.getByRole("status")).toHaveText("Image operation was rejected.");
    expect(operations).toEqual([{type: "grayscale"}]);
});

test("provides interactive REST and streaming API references from the frontend", async ({page}) => {
    await mockImageApi(page);
    await page.goto("/");

    const apiLinks = page.getByRole("navigation", {name: "API documentation"});
    await expect(apiLinks.getByRole("link", {name: "Interactive API docs"}))
        .toHaveAttribute("href", "/api-reference.html");
    await expect(apiLinks.getByRole("link", {name: "OpenAPI spec"}))
        .toHaveAttribute("href", "/openapi.yaml");
    await expect(apiLinks.getByRole("link", {name: "Streaming API docs"}))
        .toHaveAttribute("href", "/asyncapi-reference.html");
    await expect(apiLinks.getByRole("link", {name: "AsyncAPI spec"}))
        .toHaveAttribute("href", "/asyncapi.yaml");

    const references = await page.evaluate(async () => {
        const [openapiResponse, asyncapiResponse, asyncapiPageResponse] = await Promise.all([
            fetch("/openapi.yaml"),
            fetch("/asyncapi.yaml"),
            fetch("/asyncapi-reference.html"),
        ]);
        return {
            openapi: {status: openapiResponse.status, content: await openapiResponse.text()},
            asyncapi: {status: asyncapiResponse.status, content: await asyncapiResponse.text()},
            asyncapiPage: {status: asyncapiPageResponse.status, content: await asyncapiPageResponse.text()},
        };
    });
    expect(references.openapi.status).toBe(200);
    expect(references.openapi.content).toContain("openapi: 3.0.3");
    expect(references.asyncapi.status).toBe(200);
    expect(references.asyncapi.content).toContain("asyncapi: 3.1.0");
    expect(references.asyncapiPage.status).toBe(200);
    expect(references.asyncapiPage.content).toContain("<asyncapi-component");
});
