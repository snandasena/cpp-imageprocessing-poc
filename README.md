# C++ Image Editor

A small image editor with a C++20 REST service, React UI, binary JPEG WebSocket streaming, and RabbitMQ-backed metadata events.

## Run the application on Windows

This quick start uses Visual Studio for the C++ backend and PowerShell for the React frontend through the Node.js BFF. Before starting, make sure RabbitMQ is running with AMQP enabled; Web STOMP is needed only for direct-browser mode. You will also need Visual Studio 2022 with the **Desktop development with C++** workload, bootstrapped vcpkg, and Node.js 20+ with npm. See [Windows prerequisites and setup](#prerequisites) if these are not installed yet.

### 1. Build the backend and run it in Visual Studio

From the repository root, open PowerShell and generate/build the Visual Studio solution:

```powershell
if (-not (Test-Path frontend\.env)) { Copy-Item frontend\.env.example frontend\.env }
$env:VCPKG_ROOT = 'C:\dev\vcpkg'
.\scripts\build-windows.ps1 -BuildOnly
```

Change `C:\dev\vcpkg` if vcpkg is installed elsewhere. The script creates `out\visual-studio\CppImageEditor.sln` and builds the backend and C++ tests. Open that solution in Visual Studio, select **CppImageEditor** as the startup project, then press **F5**. The project is configured for the local RabbitMQ defaults and listens at `http://localhost:8080`; keep Visual Studio running while using the app.

### 2. Run the frontend through the BFF in PowerShell

Open a second PowerShell window at the repository root. The BFF and frontend dependencies only need to be installed once:

```powershell
Set-Location bff
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
Set-Location ..\frontend
npm ci
npm run dev:bff
```

Open the Vite URL printed in the terminal, normally `http://localhost:5173`. In this mode, Vite forwards the browser's REST and WebSocket requests through the BFF, which proxies image requests to C++ and relays RabbitMQ events over its own WebSocket. The browser does not need RabbitMQ Web STOMP credentials. The BFF's `http://localhost:3000/healthz` reports whether both RabbitMQ and the C++ backend are reachable. The GUI serves the interactive API reference at `/api-reference.html` and the raw OpenAPI contract at `/openapi.yaml`; no separate docs server is needed.

### Optional direct-browser mode

To run without the BFF, use the direct frontend mode. In `frontend\.env`, set `VITE_CONNECTION_MODE=direct` (the default), configure `VITE_API_URL` and the `VITE_STOMP_*` values for your local services, then run:

```powershell
Set-Location frontend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm run dev
```

Direct mode connects the browser to the C++ API and RabbitMQ Web STOMP, so the browser-visible broker settings are not secrets. For a same-origin production-style BFF run, build with `npm run build:bff` in `frontend\`, then run `npm start` in `bff\`; configure the upstream service and AMQP values in `bff\.env`. The BFF experiment does not add user authentication or authorization.

### After setup: project guides

- [Architecture walkthrough](docs/architecture.md) — how the browser, REST API, C++/OpenCV backend, WebSockets, STOMP, and RabbitMQ fit together.
- [API references](docs/api.md) — [interactive REST docs](docs/api-reference.html) and [OpenAPI spec](docs/openapi.yaml), plus [interactive streaming docs](docs/asyncapi-reference.html) and [AsyncAPI spec](docs/asyncapi.yaml).
- [Testing and UAT guide](docs/testing.md) — Playwright browser tests for direct and BFF modes, BFF tests, live-service acceptance testing, and when to use UAT.
- [Detailed Windows setup and build options](#windows-setup-visual-studio-no-cmake-project) — prerequisites, vcpkg, RabbitMQ, C++ tests, and troubleshooting.

## Architecture

- `backend/` contains the HTTP boundary, in-memory image application service, JPEG render service, WebSocket image stream, and RabbitMQ AMQP publisher.
- `frontend/` contains the React canvas/editor and selectable direct (STOMP) or BFF event transports.
- `bff/` contains the optional Node.js proxy and RabbitMQ event bridge. It does not currently implement user authentication.
- `cpp-httplib/` and `rabbitmq-c/` are Git submodules. OpenCV, nlohmann-json, and OpenSSL are managed by the vcpkg manifest for repeatable Windows builds.
- OpenCV handles PNG/JPEG decoding and drawing, grayscale, brightness, and PNG snapshots. `nlohmann-json` parses API/event JSON.

The browser uploads images and submits edits over HTTP. The backend keeps uploaded images in memory, lists them for selection, applies every image operation with OpenCV, and `RenderService` encodes the result as JPEG (quality 85). The backend sends an initial JPEG and subsequent rendered frames as binary WebSocket messages on `/ws/images/{id}`; each message contains an 8-byte big-endian image version followed by the JPEG bytes. The browser decodes each frame and draws it onto its canvas. Uploading the same file repeatedly creates separate images, and the upload list lets the user switch back to any image during the current backend process lifetime.

For a beginner-friendly walkthrough of the components, request flow, and the difference between REST, WebSocket, and STOMP, see [How the Image Editor Works](docs/architecture.md).

The backend publishes versioned JSON events to RabbitMQ over AMQP. In direct mode, the browser subscribes through RabbitMQ Web STOMP; in BFF mode, the Node.js service consumes events over AMQP and forwards them to the browser. Both modes use events to synchronize image versions and detect missed updates, while the separate image WebSocket carries rendered JPEG frames. The frontend falls back to the REST snapshot if it detects a version gap.

## Windows setup (Visual Studio, no CMake project)

The recommended Windows path generates a native Visual Studio solution and builds it with MSBuild. You do not need to configure or build the application with CMake. The PowerShell script also installs the native libraries with vcpkg, generates the `.sln` and `.vcxproj` files under `out\visual-studio`, and can build and start the backend.

### Prerequisites

- Windows 10 or 11.
- Visual Studio 2022 with the **Desktop development with C++** workload and a Windows 10/11 SDK.
- Git for Windows.
- vcpkg bootstrapped once (the script uses `VCPKG_ROOT` or the path passed with `-VcpkgRoot`).
- Node.js 20+ and npm for the React frontend.
- RabbitMQ Server and Erlang with AMQP enabled. Enable Web STOMP only if you plan to use direct-browser mode.

For direct-browser mode, enable RabbitMQ's STOMP plugins from PowerShell or Command Prompt where `rabbitmq-plugins.bat` is available:

```powershell
rabbitmq-plugins.bat enable rabbitmq_stomp rabbitmq_web_stomp
```

Restart the RabbitMQ Windows service after enabling the plugins. The application uses `localhost`: AMQP on port `5672`, optional Web STOMP on port `15674`, and HTTP/JPEG WebSocket on port `8080`. The default broker account is `guest`/`guest` on vhost `/`; RabbitMQ restricts `guest` to local connections by default.

### Clone and prepare vcpkg

Clone the Git submodules so the `cpp-httplib` header is available:

```powershell
git clone --recurse-submodules https://github.com/snandasena/cpp-imageprocessing-poc.git
Set-Location C:\dev\cpp-imageprocessing-poc
```

If the repository was cloned without submodules, run:

```powershell
git submodule update --init --recursive
```

Install and bootstrap vcpkg once if it is not already installed:

```powershell
git clone https://github.com/microsoft/vcpkg C:\dev\vcpkg
& C:\dev\vcpkg\bootstrap-vcpkg.bat
$env:VCPKG_ROOT = 'C:\dev\vcpkg'
```

You can set `VCPKG_ROOT` in Windows Environment Variables to keep it across PowerShell sessions. The first run downloads and builds OpenCV, nlohmann-json, OpenSSL, and the RabbitMQ C client from the repository's pinned vcpkg baseline. The application solution is generated and built by Visual Studio/MSBuild; developers do not configure or build the application with CMake. vcpkg may use its bundled build tools internally to build dependency packages, so a separate CMake installation is not required for this workflow.

### Generate the solution, build, and run

Create local configuration files only if they do not already exist, then build and start the backend:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path frontend\.env)) { Copy-Item frontend\.env.example frontend\.env }
$env:VCPKG_ROOT = 'C:\dev\vcpkg'
.\scripts\build-windows.ps1
```

The script discovers Visual Studio 2022 through `vswhere`, installs vcpkg dependencies, generates `out\visual-studio\CppImageEditor.sln`, builds the `CppImageEditor` and `ImageServiceTests` projects, and runs the backend in the current PowerShell window. Press **Ctrl+C** to stop it. The generated solution can be opened in Visual Studio; `CppImageEditor` is the startup project and the project defaults configure local RabbitMQ and the backend environment for F5 debugging.

To generate and build without starting the backend, run:

```powershell
.\scripts\build-windows.ps1 -BuildOnly
```

Run the C++ tests during a Debug build:

```powershell
.\scripts\build-windows.ps1 -BuildOnly -RunTests
```

Build Release instead:

```powershell
.\scripts\build-windows.ps1 -Configuration Release -BuildOnly
```

The default backend port is read from `.env` (`HTTP_PORT`, normally `8080`). If that port is already in use, choose another local port, for example:

```powershell
.\scripts\build-windows.ps1 -Port 8081
```

When using a non-default HTTP port, set `VITE_API_URL` in `frontend\.env` to the same `http://localhost:<port>` URL. If Vite selects a different frontend port because `5173` is busy, set `FRONTEND_ORIGIN` in the root `.env` to the exact URL Vite prints (for example `http://localhost:5174`) before starting the backend.

### Run or build the React frontend separately

Use a second PowerShell window; the frontend does not need to be built by Visual Studio. The BFF-backed quick start is above. To run the direct-browser mode instead:

```powershell
Set-Location .\frontend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm run dev
```

Open the Vite URL printed in the terminal, normally `http://localhost:5173`. To create and run a direct-mode production preview:

```powershell
npm run build
npm run preview
```

Direct mode requires the frontend's `VITE_STOMP_URL`, `VITE_STOMP_USER`, and `VITE_STOMP_PASSWORD` settings to point to RabbitMQ Web STOMP with accepted credentials. BFF mode uses `npm run dev:bff` and server-side AMQP settings from `bff\.env` instead. If `.env` files were carried over from a Docker setup, change the broker values to `localhost`, `guest`/`guest`, and `/` as appropriate.

## Optional CMake/CLion setup

The Windows CMake workflow below is optional; use it only if you specifically want to build through CMake or CLion.

Install Git for Windows, Visual Studio 2022 with the **Desktop development with C++** workload and Windows SDK, CMake 3.22+, Node.js 20+, RabbitMQ Server, and Erlang (as required by RabbitMQ). Docker and WSL are not required. The CMake preset uses the Visual Studio 2022 x64 generator and installs native libraries through vcpkg.

Enable RabbitMQ's STOMP plugins once only if you plan to use direct-browser mode:

```cmd
rabbitmq-plugins.bat enable rabbitmq_stomp rabbitmq_web_stomp
```

Start or restart the RabbitMQ Windows service after enabling them. The app binds its HTTP and image-WebSocket service to `localhost:8080` and expects AMQP on `localhost:5672`; direct-browser mode also uses Web STOMP on `localhost:15674`. The default local RabbitMQ `guest` account and `/` vhost are used. RabbitMQ restricts `guest` to local connections by default, which is appropriate here because both services connect from this machine.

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

In another Windows terminal, these commands start direct-browser mode. For the recommended BFF-backed workflow, use the quick start at the top of this README:

```cmd
cd frontend
npm ci
npm run dev
```

For browser automation, install the Playwright browser once with `npx playwright install chromium`, then run `npm run test:e2e`. Open the Vite URL (normally `http://localhost:5173`). RabbitMQ's management UI is available at `http://localhost:15672` if the management plugin is enabled.

### Optional Docker broker

Docker Compose remains available for developers who do not have a local RabbitMQ installation. It defaults to `guest`/`guest`, matching the local backend and BFF defaults. RabbitMQ restricts `guest` to loopback connections; if Docker networking rejects connections from the host, configure a non-guest account by setting `RABBITMQ_DEFAULT_USER` and `RABBITMQ_DEFAULT_PASS` for Compose, then set matching `AMQP_USER` and `AMQP_PASSWORD` values in the root `.env` and `bff/.env`. Direct-browser mode also needs matching `VITE_STOMP_USER` and `VITE_STOMP_PASSWORD` values in `frontend/.env`. These credentials are for local development only.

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

In another WSL terminal, these commands start direct-browser mode. Use the Windows quick start at the top of this README for the BFF-backed workflow:

```bash
cd frontend
cp .env.example .env
npm install
export VITE_STOMP_USER=devuser VITE_STOMP_PASSWORD=devpassword
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). RabbitMQ management UI is at `http://localhost:15672`.

The WSL command above explicitly selects Compose credentials (`devuser` / `devpassword`) for local development. STOMP credentials are included in the browser bundle; use a read-only broker account for the browser, a separate publisher account for the backend, restrict network access, and use TLS before exposing any endpoint beyond the local machine. The browser uses Web STOMP (`ws://localhost:15674/ws`) for metadata and the backend's WebSocket (`ws://localhost:8080/ws/images/{id}`) for JPEG frames; the backend uses AMQP (`localhost:5672`).

## Logs

Frontend lifecycle, HTTP requests, STOMP or BFF event messages, and JPEG stream logs are written to the browser developer console with the `[image-editor]` prefix. Backend startup, HTTP requests/errors, image operations, JPEG rendering/streaming, and RabbitMQ publishes are written to the service console with `[INFO]`, `[WARN]`, or `[ERROR]` levels and component names. Logs include image IDs, versions, operation types, and request outcomes, but not image contents or RabbitMQ credentials.

## API

The REST contract is documented in [OpenAPI](docs/openapi.yaml); the image and
event streams are documented in [AsyncAPI](docs/asyncapi.yaml). The [API
references guide](docs/api.md) links to the Swagger UI and AsyncAPI interactive
reference for browsing both contracts.

- `GET /api/health` — service health.
- `POST /api/images` — raw PNG/JPEG bytes; set `Content-Type: image/png` or `image/jpeg`. Returns image ID, initial version, dimensions, and snapshot URL.
- `GET /api/images` — previously uploaded image IDs, versions, and dimensions, newest first.
- `GET /api/images/{id}` — current PNG bytes and `X-Image-Version`, `X-Image-Width`, and `X-Image-Height` headers.
- `POST /api/images/{id}/operations` — JSON operation:
  - `{"type":"line","x1":10,"y1":10,"x2":80,"y2":60,"color":"#e63946","thickness":3}`
  - `{"type":"grayscale"}`
  - `{"type":"brightness","delta":20}` (delta -255..255)
- `ws://localhost:8080/ws/images/{id}` — binary JPEG stream; each frame starts with an 8-byte big-endian version number. Use `wss://` when the service is behind TLS.

Events have the form `{"type":"image.changed","imageId":"1","version":2,"operation":{"type":"grayscale"}}`; a created image emits `image.created` to both its image topic and the catalog topic. The broker exchange and endpoint settings are configurable with the variables in `.env.example`. HTTP and STOMP URLs are configured in `frontend/.env`; the image WebSocket URL is derived from `VITE_API_URL`. See [AsyncAPI](docs/asyncapi.yaml) for the full streaming message contracts and [architecture](docs/architecture.md) for how the direct and BFF transports differ.

## Tests (Windows)

```powershell
.\scripts\build-windows.ps1 -BuildOnly -RunTests
Set-Location frontend
npm ci
npm run build
npx playwright install chromium
npm run test:e2e
```

The PowerShell command builds the generated Visual Studio solution and runs the C++ image-service tests in Debug configuration. The Playwright browser tests start Vite automatically and mock the REST API and binary image stream, so they do not require the C++ service or RabbitMQ to be running. They cover JPEG frame rendering, repeated image uploads and prior-image selection, line drawing payloads, grayscale/brightness operations, and unsupported file validation. See the [Playwright test guide](docs/testing.md) for what each browser test checks and how the mocks work.

The CMake test workflow remains available if you use the optional CMake/CLion setup:

```cmd
cmake --preset windows-msvc
cmake --build --preset windows-debug
ctest --preset windows-debug
```
