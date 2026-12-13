import {expect, test, type Page} from "@playwright/test";
import {Buffer} from "node:buffer";

const apiUrl = process.env.UAT_API_URL ?? "http://localhost:8080";
const canvasSelector = 'canvas[aria-label="Image canvas. Drag to draw a line."]';

async function createSamplePng(page: Page): Promise<Buffer> {
    const dataUrl = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 128;
        canvas.height = 96;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas 2D context is unavailable");
        context.fillStyle = "#4080c0";
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png");
    });
    return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}

async function centerPixel(page: Page): Promise<number[]> {
    return page.locator(canvasSelector).evaluate((element) => {
        if (!(element instanceof HTMLCanvasElement)) throw new Error("Image canvas was not found");
        const context = element.getContext("2d");
        if (!context) throw new Error("Canvas 2D context is unavailable");
        return Array.from(context.getImageData(
            Math.floor(element.width / 2), Math.floor(element.height / 2), 1, 1,
        ).data.slice(0, 3));
    });
}

test("uploads an image and shares a real edit through RabbitMQ and the JPEG stream", async ({
    browser,
    page,
    request,
}) => {
    const health = await request.get(`${apiUrl}/api/health`, {timeout: 5_000});
    expect(health.ok(), `Image service health check failed at ${apiUrl}`).toBe(true);
    expect(await health.json()).toEqual({status: "ok"});

    const observer = await browser.newPage();
    try {
        const catalogLoaded = observer.waitForResponse((response) =>
            response.request().method() === "GET" && new URL(response.url()).pathname === "/api/images",
        );
        await Promise.all([page.goto("/"), observer.goto("/")]);
        await catalogLoaded;
        await expect(page.getByText("Event broker connected")).toBeVisible({timeout: 20_000});
        await expect(observer.getByText("Event broker connected")).toBeVisible({timeout: 20_000});

        const observerImages = observer.getByLabel("Uploaded images");
        const sample = await createSamplePng(page);
        await page.getByLabel("Open image").setInputFiles({
            name: "uat-sample.png",
            mimeType: "image/png",
            buffer: sample,
        });

        await expect(page.getByRole("status")).toHaveText(/Image \d+ is ready\./);
        const selectedImage = await page.locator(".canvas-toolbar span").first().innerText();
        const imageId = selectedImage.match(/^Image (\d+)$/)?.[1];
        expect(imageId, "The upload should return a numeric image ID").toBeDefined();
        if (!imageId) throw new Error(`Unexpected selected-image label: ${selectedImage}`);

        await expect(page.getByText("JPEG image stream connected")).toBeVisible({timeout: 20_000});
        await expect(observerImages.locator("option").filter({hasText: `Image ${imageId} ·`})).toHaveCount(1, {
            timeout: 20_000,
        });
        const imageSubscription = observer.waitForEvent("console", {
            predicate: (message) => message.text().includes("Subscribing to image events"),
            timeout: 20_000,
        });
        await observerImages.selectOption(imageId);
        await imageSubscription;
        await expect(observer.locator(".canvas-toolbar")).toContainText(`Image ${imageId}`);
        await expect(observer.locator(canvasSelector)).toBeVisible();

        await expect.poll(async () => {
            const [red, , blue] = await centerPixel(observer);
            return Math.abs(red - blue) > 30;
        }, {timeout: 20_000}).toBe(true);

        const stompUpdate = observer.waitForEvent("console", {
            predicate: (message) => message.text().includes("Synchronized image version from STOMP"),
            timeout: 30_000,
        });
        await page.getByRole("button", {name: "Convert to grayscale"}).click();
        await expect(page.getByRole("status")).toHaveText("Saved version 2.");
        await stompUpdate;
        await expect(observer.locator(".canvas-toolbar")).toContainText("Version 2");

        await expect.poll(async () => {
            const [red, green, blue] = await centerPixel(observer);
            return Math.max(red, green, blue) - Math.min(red, green, blue) <= 8;
        }, {timeout: 20_000}).toBe(true);
    } finally {
        await observer.close();
    }
});
