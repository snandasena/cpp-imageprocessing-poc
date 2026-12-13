# How the Image Editor Works

This project is a small image editor with a React web page and a C++ backend. You choose an image in the browser, send it to the backend, and draw or apply effects. The backend processes the image and streams the updated picture back to the browser.

## The pieces

- **React and TypeScript** (`frontend/`): the web page, upload controls, and drawing canvas. Vite runs the frontend during development.
- **C++20 backend** (`backend/`): receives requests, keeps images in memory, and coordinates image processing and updates.
- **cpp-httplib**: handles HTTP requests and WebSocket connections in the C++ service.
- **OpenCV**: decodes images and applies drawing, grayscale, and brightness changes. It also encodes JPEG frames and PNG snapshots.
- **RabbitMQ**: distributes small image-related events, such as “image 12 is now at version 3.”
- **STOMP.js and RabbitMQ Web STOMP**: let the browser subscribe to those events through a WebSocket connection.
- **nlohmann-json**: reads and writes JSON in API requests and events.

There is no database in this project. Uploaded images and their versions live in backend memory, so they are lost when the backend stops.

## How the connections fit together

```mermaid
flowchart LR
    Browser["Browser<br/>React and TypeScript"]
    Backend["C++ backend<br/>HTTP routes and image service"]
    OpenCV["OpenCV<br/>decode, edit, render"]
    RabbitMQ["RabbitMQ<br/>AMQP and Web STOMP"]

    Browser <-->|"HTTP REST: upload, edit, list, snapshots"| Backend
    Backend -->|"OpenCV operations"| OpenCV
    OpenCV -->|"updated pixels"| Backend
    Backend -->|"WebSocket: versioned binary JPEG frames"| Browser
    Backend -->|"AMQP: publish JSON image events"| RabbitMQ
    Browser <-->|"WebSocket with STOMP: JSON events"| RabbitMQ
```

The browser uses two separate WebSocket connections for different jobs:

1. **Image stream:** browser ↔ C++ backend, for the actual JPEG picture.
2. **Event connection:** browser ↔ RabbitMQ Web STOMP, for small JSON notifications.

The backend talks to RabbitMQ using **AMQP**. The browser does not use AMQP directly; RabbitMQ’s Web STOMP plugin provides a WebSocket endpoint the browser can connect to.

## REST, WebSocket, and STOMP in plain language

**REST over HTTP** works like asking a question and getting one answer. The browser sends a request, and the backend responds. This is a good fit for uploading an image, requesting the image list, or submitting an edit.

**WebSocket** keeps a connection open so either side can send data without starting a new HTTP request each time. This project uses one WebSocket to send rendered image frames from the backend to the browser.

**STOMP** is a messaging protocol that organizes messages into destinations a client can subscribe to. Here, STOMP runs *over* the browser’s WebSocket connection to RabbitMQ. STOMP events carry JSON metadata and versions—not image pixels. The image stream uses a different WebSocket and carries binary JPEG data.

In short: WebSocket describes the connection; STOMP describes the message format and subscriptions used on the RabbitMQ connection.

## How the browser reaches the backend: CORS

During development, the Vite page is usually served from `http://localhost:5173`, while the C++ backend listens at `http://localhost:8080`. These are different **origins** because an origin includes the scheme, host, and port. The browser therefore treats a page request to the backend as cross-origin.

Browsers enforce the same-origin policy for JavaScript requests. **CORS** (Cross-Origin Resource Sharing) is the HTTP mechanism that lets a server explicitly allow a browser page from another origin to read its responses. CORS is not authentication and does not stop non-browser clients from making requests.

The frontend's `VITE_API_URL` tells it where to send REST requests. The backend's `FRONTEND_ORIGIN` must match the exact frontend origin, including its port; it defaults to `http://localhost:5173`. For a different Vite port or hostname, update `FRONTEND_ORIGIN` in the backend environment to match the URL shown by Vite. If the backend port changes, update `VITE_API_URL` in `frontend/.env` as well.

For a matching `Origin`, the backend responds with `Access-Control-Allow-Origin`. It permits `GET`, `POST`, and `OPTIONS`, and allows the `Content-Type` request header. When a request needs a CORS preflight—for example, an image upload with `Content-Type: image/png` or an edit with `Content-Type: application/json`—the browser first sends an `OPTIONS` request. The backend answers with status `204` and the CORS permissions; if those permissions match, the browser sends the actual request. The backend also exposes `X-Image-Version`, `X-Image-Width`, and `X-Image-Height` so frontend JavaScript can read those response headers.

CORS applies to the HTTP REST calls, not as the authorization mechanism for the WebSocket connections. WebSocket handshakes have their own origin and access controls at the server or broker. The image stream URL is derived from `VITE_API_URL`; the broker connection is configured separately with `VITE_STOMP_URL` (normally `ws://localhost:15674/ws`).

### CORS configuration in the C++ HTTP server

`HttpServer` installs a pre-routing handler before configuring the API routes. It adds CORS headers to each response and completes browser preflight requests without passing them to an API route:

```cpp
server_.set_pre_routing_handler([this](const httplib::Request &request, httplib::Response &response) {
    set_cors(request, response);
    if (request.method == "OPTIONS") {
        response.status = 204;
        return httplib::Server::HandlerResponse::Handled;
    }
    return httplib::Server::HandlerResponse::Unhandled;
});
```

The `set_cors` helper allows the configured frontend origin only when it exactly matches the request's `Origin` header. It also declares the supported methods and headers, and exposes the image metadata headers to browser JavaScript:

```cpp
void HttpServer::set_cors(const httplib::Request &request, httplib::Response &response) const {
    const auto origin = request.get_header_value("Origin");
    if (!origin.empty() && origin == frontend_origin_) {
        response.set_header("Access-Control-Allow-Origin", frontend_origin_);
        response.set_header("Vary", "Origin");
    }
    response.set_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.set_header("Access-Control-Allow-Headers", "Content-Type");
    response.set_header("Access-Control-Expose-Headers", "X-Image-Version, X-Image-Width, X-Image-Height");
}
```

These handlers are in `backend/src/http_server.cpp`. If the frontend origin is not allowed, the browser will block JavaScript from reading the REST response; setting CORS headers does not replace authentication or access control.

## How RabbitMQ and STOMP connect the backend and browser

RabbitMQ is the middleman for **notifications**, not for image uploads or image pixels:

1. The browser sends an upload or edit command to the C++ backend over REST. The browser does not send edits to RabbitMQ.
2. After processing the command, the backend publishes a JSON event to RabbitMQ using AMQP (the backend's broker protocol). It publishes to the `amq.topic` exchange, using routing keys such as `image.12` or `image.catalog`.
3. The browser's STOMP.js client connects to RabbitMQ's Web STOMP endpoint over WebSocket and subscribes to `/topic/image.12` for the selected image and `/topic/image.catalog` for new-image notifications.
4. RabbitMQ routes a published event to the matching subscribers. The browser receives the event as JSON over its STOMP-over-WebSocket connection. For a catalog event it refreshes the list using REST; for an image event it updates its version and checks for missed updates.
5. The updated image itself travels separately: the C++ backend sends the rendered JPEG over the image WebSocket directly to the browser.

For example, after an edit the backend publishes an `image.changed` event with the image ID and new version. RabbitMQ forwards that event to browsers subscribed to that image. The event helps the UI stay synchronized, but it does not contain the JPEG. This separation keeps the broker messages small and lets the backend's image stream deliver the actual pixels.

In this project, the backend is the RabbitMQ **publisher** (AMQP), while the browser is a **subscriber** (STOMP via Web STOMP). The browser does not publish edits through STOMP, and the backend does not use STOMP to send image frames. Local `VITE_STOMP_USER` and `VITE_STOMP_PASSWORD` values are sent to the broker by browser code, so they are not secret; use restricted credentials and TLS before exposing the broker beyond local development.

## End-to-end: uploading an image

1. The browser sends the PNG or JPEG bytes to `POST /api/images` over HTTP. The request includes the image MIME type.
2. The C++ service asks OpenCV to decode the image and checks that it is within the supported size limits.
3. The service assigns an ID and starts the image at version `1`. It stores the pixels in memory.
4. The backend publishes an `image.created` JSON event through RabbitMQ. The event goes to the image’s topic and to the catalog topic.
5. The backend returns the new image’s ID, version, and dimensions in the HTTP response.
6. The browser shows the image in its list and opens an image-stream WebSocket for that ID. The backend sends the current JPEG frame.

The browser also subscribes to the catalog topic. When it receives an image-created event, it refreshes the list using `GET /api/images`.

## End-to-end: editing an image

1. The browser sends an operation as JSON to `POST /api/images/{id}/operations`. For example:

   ```json
   {"type":"brightness","delta":20}
   ```

2. The backend validates the operation and uses OpenCV to change its in-memory pixels.
3. The backend advances the image version, for example from version `1` to version `2`.
4. It publishes an `image.changed` event through RabbitMQ. This event includes the image ID, new version, and operation details.
5. It encodes the updated pixels as a JPEG and sends a binary frame to browsers connected to that image’s stream.
6. The HTTP response confirms the operation and its version. The browser draws each received JPEG frame on its canvas.

Each JPEG frame begins with an 8-byte, big-endian version number, followed by the JPEG bytes. The browser reads the version, decodes the JPEG, and updates the canvas. Version numbers help it ignore old frames and recognize updates it may have missed.

## Why use both events and image frames?

They solve different problems:

- **STOMP events** carry lightweight information: which image changed and which version it is.
- **JPEG WebSocket frames** carry the rendered pixels that the user sees.

Keeping these separate avoids putting large images into the event broker. If the browser notices a gap in the event versions, it can request the current PNG snapshot from `GET /api/images/{id}` instead of assuming it has every update.

## Useful endpoints and destinations

| Purpose | Endpoint or destination | Connection |
|---|---|---|
| Check service health | `GET /api/health` | HTTP |
| Upload an image | `POST /api/images` | HTTP |
| List uploaded images | `GET /api/images` | HTTP |
| Get a PNG snapshot | `GET /api/images/{id}` | HTTP |
| Apply an operation | `POST /api/images/{id}/operations` | HTTP |
| Receive rendered JPEG frames | `/ws/images/{id}` | WebSocket to backend |
| Receive events for one image | `/topic/image.{id}` | STOMP over WebSocket to RabbitMQ |
| Receive image-created events | `/topic/image.catalog` | STOMP over WebSocket to RabbitMQ |

For local development, the usual ports are `8080` for the backend HTTP and image WebSocket service, `5672` for RabbitMQ AMQP, and `15674` for RabbitMQ Web STOMP. The frontend is normally served by Vite on port `5173`.

## Where to look in the code

- `frontend/src/App.tsx`: upload and edit requests, event subscriptions, and JPEG frame rendering.
- `backend/src/http_server.cpp`: HTTP routes and the image-stream WebSocket route.
- `backend/src/image_service.cpp`: in-memory image state, OpenCV operations, and event publishing.
- `backend/src/render_service.cpp`: JPEG encoding.
- `backend/src/websocket_image_stream.cpp`: image subscriptions and versioned binary frames.
- `backend/src/rabbit_event_publisher.cpp`: publishing events to RabbitMQ over AMQP.
