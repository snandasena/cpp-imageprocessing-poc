# Playwright Browser Tests

Playwright runs the frontend in a real Chromium browser and interacts with it like a user. These end-to-end tests exercise the React UI, browser canvas, HTTP request handling, and WebSocket event/frame handling together.

## Test type and scope

These are **automated frontend end-to-end (E2E) browser tests**. They start at the rendered UI and perform user-like actions—selecting files, clicking buttons, drawing on the canvas—and then check visible results and the requests or stream messages produced by the frontend. They cover several frontend layers together, so they are broader than unit tests of an individual function.

The tests are **not full-system integration tests**: the real C++ backend and RabbitMQ are replaced with deterministic HTTP and WebSocket mocks. This boundary lets the suite verify the browser-side flows quickly without requiring a broker, image service, or database. It does not validate the real backend's image processing, RabbitMQ routing, CORS deployment configuration, or the end-to-end network setup; those need separate service-level or manual checks.

## Tools and technologies

| Tool or technology | Role in this suite |
|---|---|
| Playwright Test (`@playwright/test`) | Test runner, browser automation, fixtures, and assertions such as `expect(...)`. |
| Chromium | Real browser engine launched by Playwright to run the React application. |
| TypeScript | Language used for the tests and Playwright configuration. |
| Node.js and npm | Runtime and package scripts/dependencies for the frontend test runner. |
| Vite | Serves the frontend during tests; Playwright starts and checks the dev server automatically. |
| `page.route` | Intercepts HTTP requests and returns predictable mocked REST responses. |
| `page.routeWebSocket` | Fakes the STOMP broker socket and image-stream socket, including STOMP messages and binary JPEG frames. |

Together, these let tests drive the UI and observe how the frontend communicates without starting the production services.

## What the tests cover

| Test | What it verifies |
|---|---|
| Upload and draw a line | A PNG can be selected, the JPEG stream appears on the canvas, and a pointer gesture is converted into the expected line-operation request. |
| Keep uploads and select an image | Repeated uploads remain in the image list, the user can switch between them, and a catalog event refreshes the list. |
| Synchronize an external edit | A STOMP image event advances the visible version and a corresponding binary WebSocket frame updates the canvas without sending a new edit request. |
| Apply grayscale and brightness | The controls send the expected operation JSON and the UI advances through the returned image versions. |
| Reject an unsupported image | A GIF is rejected in the browser and is not uploaded. |
| Show an operation error | An error response from the mocked image service is shown to the user. |

## Why the tests use mocks

The tests focus on frontend behavior, so they do not start the C++ backend or RabbitMQ. `editor.spec.ts` intercepts `/api/*` requests and supplies predictable responses. It also fakes the STOMP broker WebSocket and the backend's image-stream WebSocket. The mock STOMP connection accepts subscriptions and can publish catalog or image events; the image-stream mock sends the same version-prefixed JPEG frame format used by the real backend.

This makes the suite quick and repeatable, but it does not prove that a live RabbitMQ broker, C++ service, or network configuration is working. Those components are exercised separately by running the complete application and its C++ tests.

## Run the tests

From the repository root on Windows:

```powershell
Set-Location frontend
npm ci
npx playwright install chromium
npm run test:e2e
```

Install Chromium once per machine; on later runs, `npm run test:e2e` is enough. Playwright starts Vite on `http://127.0.0.1:4173` automatically, runs the six tests in parallel, and stops the server afterward. If a test fails, the configuration retains a trace for the failure; inspect it with `npx playwright show-trace <path-to-trace.zip>` from the `frontend/` directory.
