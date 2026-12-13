# Playwright Browser Tests

Playwright runs the frontend in a real Chromium browser and interacts with it like a user. These end-to-end tests exercise the React UI, browser canvas, HTTP request handling, and WebSocket event/frame handling together.

## Test type and scope

These are **automated frontend end-to-end (E2E) browser tests**. They start at the rendered UI and perform user-like actions—selecting files, clicking buttons, drawing on the canvas—and then check visible results and the requests or stream messages produced by the frontend. The same scenarios run in both direct and BFF connection modes. They cover several frontend layers together, so they are broader than unit tests of an individual function.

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
| `page.routeWebSocket` | Fakes the direct STOMP or BFF event socket and image-stream socket, including JSON events and binary JPEG frames. |
| Node.js BFF (`bff/`) | A separate test suite checks REST and binary WebSocket proxying and per-destination event forwarding with a mocked broker adapter. |

Together, these let tests drive the UI and observe how the frontend communicates without starting the production services.

## What the tests cover

| Test | What it verifies |
|---|---|
| Upload and draw a line | A PNG can be selected, the JPEG stream appears on the canvas, and a pointer gesture is converted into the expected line-operation request. |
| Keep uploads and select an image | Repeated uploads remain in the image list, the user can switch between them, and a catalog event refreshes the list. |
| Synchronize an external edit | An event from the configured transport advances the visible version and a corresponding binary WebSocket frame updates the canvas without sending a new edit request. |
| Apply grayscale and brightness | The controls send the expected operation JSON and the UI advances through the returned image versions. |
| Reject an unsupported image | A GIF is rejected in the browser and is not uploaded. |
| Show an operation error | An error response from the mocked image service is shown to the user. |

## Why the tests use mocks

The browser tests focus on frontend behavior, so they do not start the C++ backend or RabbitMQ. `editor.spec.ts` intercepts `/api/*` requests and supplies predictable responses. It fakes the direct STOMP or BFF JSON event WebSocket and the backend's image-stream WebSocket. The event mock can publish catalog or image events; the image-stream mock sends the same version-prefixed JPEG frame format used by the real backend. The separate BFF Node.js tests use local fake upstream HTTP/WebSocket servers and a fake event source, so they do not need RabbitMQ either.

This makes the suite quick and repeatable, but it does not prove that a live RabbitMQ broker, C++ service, or network configuration is working. Those components are exercised separately by running the complete application and its C++ tests.

## User Acceptance Testing (UAT)

**UAT** is a final check by representative users or product stakeholders that the complete application supports their real tasks and meets agreed acceptance criteria. For this image editor, UAT should use a deployed test environment with the real React frontend, C++/OpenCV backend, and RabbitMQ services connected. Unlike the Playwright tests above, UAT is not a mocked browser test: users judge the actual image output and complete experience. It is usually performed after development and integration testing, before a release or handoff.

### Example UAT scenarios for this image editor

- Upload representative PNG and JPEG files, confirm the right image and dimensions appear, and check that invalid or oversized images produce understandable feedback.
- Draw lines near the center and edges of images with different display sizes; verify that the marks land where users expect and use the selected color and thickness.
- Apply grayscale and brightness changes; decide whether the visible results and image quality meet the users' expectations.
- Upload more than one image, switch between earlier uploads, and confirm the selected image and its latest version are displayed.
- Open the same image in two browser sessions, edit it in one, and confirm the other receives the update. If an event or connection is interrupted, verify that reconnecting or reloading restores the latest version.
- Check error messages and practical workflows in the browsers and environment that users are expected to use.

Agree on pass/fail criteria before the session. Record the test image, browser/environment, steps, expected result, observed result, image version, and any issue found. The backend keeps images in memory, so use test images and expect uploads to disappear after a backend restart; do not use production or sensitive images in UAT.

### Benefits and limitations

| Benefits | Limitations and risks |
|---|---|
| Confirms that real users can complete the workflows they need, not just that individual functions pass. | Requires people, a stable integrated environment, representative test images, and time to run scenarios. |
| Finds usability problems and image-quality issues—such as line placement, perceived brightness, or acceptable JPEG artifacts—that automated assertions may miss. | Visual acceptance can be subjective; record criteria and test conditions to make results repeatable. Different displays and source images can change perceived results. |
| Exercises real connections among the browser, REST API, image WebSocket, backend processing, and RabbitMQ/STOMP events. | Manual UAT is not comprehensive or reliable as a regression suite and may miss edge cases, performance limits, and security defects. |
| Gives stakeholders evidence to accept the release or request changes before rollout. | It does not replace unit, automated browser, service integration, or load/security testing. |

Use UAT as a complement to the automated tests: the Playwright suite quickly catches repeatable frontend regressions, while UAT validates whether the fully connected product is useful and acceptable to its intended users.

### Automated acceptance test with live services

The separate Playwright UAT smoke test in `frontend/tests/uat/editor.uat.spec.ts` exercises one real cross-stack workflow: it opens two browser sessions, uploads a generated PNG through the actual REST API, waits for the second session's image list to update through RabbitMQ/STOMP, then applies grayscale and verifies that the second session receives the new version and rendered pixels over the live JPEG WebSocket. Because it uses real services, this is an **automated acceptance test that supports UAT**, not a substitute for users judging whether the result meets their needs.

Before running it, start the C++ backend and RabbitMQ with the AMQP and Web STOMP plugins enabled. The backend must allow the frontend origin `http://localhost:5173`; the usual local configuration uses backend HTTP at `http://localhost:8080`, AMQP at `localhost:5672`, and Web STOMP at `ws://localhost:15674/ws`. Ensure `frontend/.env` contains matching `VITE_API_URL`, `VITE_STOMP_URL`, and broker credentials. If using different endpoints or credentials, set `UAT_API_URL`, `UAT_STOMP_URL`, `UAT_STOMP_USER`, and `UAT_STOMP_PASSWORD` before starting the test; set the backend's `FRONTEND_ORIGIN` to the frontend URL as well.

Run the live acceptance test from `frontend/` with `npm run test:uat`. Unlike `npm run test:e2e`, this command does not mock the backend or broker; it starts a fresh Vite server on port `5173` and requires the backend and RabbitMQ to already be available. This UAT smoke test currently uses direct mode. Stop any other Vite server using that port first. The test uploads an image that remains in the backend's in-memory list until that service is restarted. Run it only against a local or dedicated test environment, never a production service.

## Run the tests

From the repository root on Windows:

```powershell
Set-Location frontend
npm ci
npx playwright install chromium
npm run test:e2e
```

Install Chromium once per machine; on later runs, `npm run test:e2e` is enough. Playwright starts Vite on `http://127.0.0.1:4173` automatically, runs the seven direct-mode scenarios in parallel, and stops the server afterward. If a test fails, the configuration retains a trace for the failure; inspect it with `npx playwright show-trace <path-to-trace.zip>` from the `frontend/` directory.

Run the browser suite in both transport modes, plus the BFF service tests, from the repository root:

```powershell
npm --prefix frontend run test:e2e
npm --prefix frontend run test:e2e:bff
npm --prefix bff test
```

The BFF browser suite starts Vite on port `4174` with `VITE_CONNECTION_MODE=bff`; all API and WebSocket traffic is mocked at the browser boundary. The BFF service tests exercise the actual proxy and event-forwarding code independently. For a live local run, use `npm run dev:bff` from `frontend/` after installing the BFF dependencies and configuring `bff/.env`.
