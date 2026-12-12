# C++ Image Editor

A small image editor with a C++20 REST service, React UI, binary JPEG WebSocket streaming, and RabbitMQ-backed metadata events.

## Architecture

- `backend/` contains the HTTP boundary, in-memory image application service, JPEG render service, WebSocket image stream, and RabbitMQ AMQP publisher.
- `frontend/` contains the React canvas/editor and a STOMP-over-WebSocket subscriber.
- `cpp-httplib/` and `rabbitmq-c/` are Git submodules. OpenCV, nlohmann-json, and OpenSSL are managed by the vcpkg manifest for repeatable Windows builds.
- OpenCV handles PNG/JPEG decoding and drawing, grayscale, brightness, and PNG snapshots. `nlohmann-json` parses API/event JSON.

The browser uploads images and submits edits over HTTP. The backend keeps uploaded images in memory, lists them for selection, applies every image operation with OpenCV, and `RenderService` encodes the result as JPEG (quality 85). The backend sends an initial JPEG and subsequent rendered frames as binary WebSocket messages on `/ws/images/{id}`; each message contains an 8-byte big-endian image version followed by the JPEG bytes. The browser decodes each frame and draws it onto its canvas. Uploading the same file repeatedly creates separate images, and the upload list lets the user switch back to any image during the current backend process lifetime.

RabbitMQ/Web STOMP remains the synchronization event channel: the backend publishes versioned JSON events on `amq.topic` with routing key `image.<id>`, and the frontend subscribes to `/topic/image.<id>`. It also publishes image creation events on `image.catalog`; the frontend subscribes to `/topic/image.catalog` to refresh its upload list. STOMP events synchronize image versions and detect missed updates, while JPEG WebSocket frames carry the rendered pixels. The frontend falls back to the REST snapshot if it detects a version gap.

## Windows setup (native RabbitMQ)

Install Git for Windows, Visual Studio 2022 with the **Desktop development with C++** workload and Windows SDK, CMake 3.22+, Node.js 20+, RabbitMQ Server, and Erlang (as required by RabbitMQ). Docker and WSL are not required. The CMake preset uses the Visual Studio 2022 x64 generator and installs native libraries through vcpkg.

Enable RabbitMQ's STOMP plugins once from a terminal where RabbitMQ's `sbin` directory is on `PATH`:

```cmd
rabbitmq-plugins.bat enable rabbitmq_stomp rabbitmq_web_stomp
```

Start or restart the RabbitMQ Windows service after enabling them. The app binds its HTTP and image-WebSocket service to `localhost:8080`, and expects AMQP on `localhost:5672` and Web STOMP on `localhost:15674`. The default local RabbitMQ `guest` account and `/` vhost are used. RabbitMQ restricts `guest` to local connections by default, which is appropriate here because both services connect from this machine.

Clone this repository and initialize its library submodules:

```cmd
git clone --recurse-submodules https://github.com/snandasena/cpp-imageprocessing-poc.git
cd cpp-imageprocessing-poc
```

If the repository was cloned without submodules, run `git submodule update --init --recursive` from its root. Bootstrap vcpkg once, then set `VCPKG_ROOT` to that directory in a new terminal (or persist it with `setx` and restart the terminal):

```cmd
git clone https://github.com/microsoft/vcpkg C:\dev\vcpkg
C:\dev\vcpkg\bootstrap-vcpkg.bat
set VCPKG_ROOT=C:\dev\vcpkg
```

Configure and build the C++ backend; vcpkg will install OpenCV, nlohmann-json, and OpenSSL according to `vcpkg.json`:

```cmd
copy .env.example .env
copy frontend\.env.example frontend\.env
cmake --preset windows-msvc
cmake --build --preset windows-debug
ctest --preset windows-debug
scripts\run-backend.cmd
```

If `.env` files already exist from a previous Docker setup, update the backend to `AMQP_HOST=localhost`, `AMQP_PORT=5672`, `AMQP_USER=guest`, `AMQP_PASSWORD=guest`, `AMQP_VHOST=/`, and set the matching `VITE_STOMP_USER=guest` and `VITE_STOMP_PASSWORD=guest` in `frontend/.env`. The backend always binds HTTP and image WebSocket traffic to `localhost`; any legacy `HTTP_HOST` setting is ignored.

For CLion, open the repository as a CMake project, set `VCPKG_ROOT` in the CMake profile environment, select the `windows-msvc` preset, and build/run `cpp_rest_example`. Its built-in defaults match the local RabbitMQ settings above. If you change broker settings, add the corresponding `AMQP_*` variables to the CMake Application Run/Debug configuration; `.env` is loaded automatically only by `scripts\run-backend.cmd`.

In another Windows terminal, install the React dependencies and start the frontend:

```cmd
cd frontend
npm ci
npm run dev
```

For browser automation, install the Playwright browser once with `npx playwright install chromium`, then run `npm run test:e2e`. Open the Vite URL (normally `http://localhost:5173`). RabbitMQ's management UI is available at `http://localhost:15672` if the management plugin is enabled.

### Optional Docker broker

Docker Compose remains available for developers who do not have a local RabbitMQ installation. It creates a separate `devuser`/`devpassword` broker, so set `AMQP_USER` and `AMQP_PASSWORD` in the root `.env`, and `VITE_STOMP_USER` and `VITE_STOMP_PASSWORD` in `frontend/.env`, to those same values before running `docker compose up -d rabbitmq`. The Compose credentials are for local development only.

## Optional WSL setup

Install the native packages in the Ubuntu distribution used by the CLion WSL toolchain:

```bash
sudo apt update
sudo apt install -y build-essential cmake libopencv-dev nlohmann-json3-dev libssl-dev
```

Install Node.js 20+ and npm in WSL as well (required by the Playwright browser test runner). This setup is optional; the recommended Windows/CLion workflow above uses the locally installed RabbitMQ service.

## Optional WSL: run locally

From the project directory in WSL (using the optional Docker broker):

```bash
cp .env.example .env
RABBITMQ_DEFAULT_USER=devuser RABBITMQ_DEFAULT_PASS=devpassword docker compose up -d rabbitmq
cmake -S . -B cmake-build-wsl -DCMAKE_BUILD_TYPE=Debug
cmake --build cmake-build-wsl -j
set -a
. ./.env
set +a
export AMQP_USER=devuser AMQP_PASSWORD=devpassword
./cmake-build-wsl/cpp_rest_example
```

In another WSL terminal:

```bash
cd frontend
cp .env.example .env
npm install
export VITE_STOMP_USER=devuser VITE_STOMP_PASSWORD=devpassword
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). RabbitMQ management UI is at `http://localhost:15672`.

The optional Compose credentials (`devuser` / `devpassword`) are for local development only. STOMP credentials are included in the browser bundle; use a read-only broker account for the browser, a separate publisher account for the backend, restrict network access, and use TLS before exposing any endpoint beyond the local machine. The browser uses Web STOMP (`ws://localhost:15674/ws`) for metadata and the backend's WebSocket (`ws://localhost:8080/ws/images/{id}`) for JPEG frames; the backend uses AMQP (`localhost:5672`).

## Logs

Frontend lifecycle, HTTP requests, STOMP events, and JPEG stream logs are written to the browser developer console with the `[image-editor]` prefix. Backend startup, HTTP requests/errors, image operations, JPEG rendering/streaming, and RabbitMQ publishes are written to the service console with `[INFO]`, `[WARN]`, or `[ERROR]` levels and component names. Logs include image IDs, versions, operation types, and request outcomes, but not image contents or RabbitMQ credentials.

## API

- `GET /api/health` — service health.
- `POST /api/images` — raw PNG/JPEG bytes; set `Content-Type: image/png` or `image/jpeg`. Returns image ID, initial version, dimensions, and snapshot URL.
- `GET /api/images` — previously uploaded image IDs, versions, and dimensions, newest first.
- `GET /api/images/{id}` — current PNG bytes and `X-Image-Version`, `X-Image-Width`, and `X-Image-Height` headers.
- `POST /api/images/{id}/operations` — JSON operation:
  - `{"type":"line","x1":10,"y1":10,"x2":80,"y2":60,"color":"#e63946","thickness":3}`
  - `{"type":"grayscale"}`
  - `{"type":"brightness","delta":20}` (delta -255..255)
- `ws://localhost:8080/ws/images/{id}` — binary JPEG stream; each frame starts with an 8-byte big-endian version number. Use `wss://` when the service is behind TLS.

Events have the form `{"type":"image.changed","imageId":"1","version":2,"operation":{"type":"grayscale"}}`; a created image emits `image.created` to both its image topic and the catalog topic. The broker exchange and endpoint settings are configurable with the variables in `.env.example`. HTTP and STOMP URLs are configured in `frontend/.env`; the image WebSocket URL is derived from `VITE_API_URL`.

## Tests (Windows)

```cmd
cmake --preset windows-msvc
cmake --build --preset windows-debug
ctest --preset windows-debug
cd frontend
npm ci
npm run build
npx playwright install chromium
npm run test:e2e
```

The Playwright browser tests start the Vite frontend automatically and mock the REST API and binary image stream, so they do not require the C++ service or RabbitMQ to be running. They cover JPEG frame rendering, repeated image uploads and prior-image selection, line drawing payloads, grayscale/brightness operations, and unsupported file validation.
