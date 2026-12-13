# REST API reference

The REST API contract is defined in [`openapi.yaml`](openapi.yaml). It describes
the health check, image upload and catalog, PNG snapshots, image operations,
request and response formats, and common error responses.

## View the interactive reference

GitHub displays `openapi.yaml` as a file, but does not turn it into an interactive
API explorer. The Swagger UI page in [`api-reference.html`](api-reference.html)
renders the same spec and can be hosted as a static site.

To browse the API on GitHub, enable **Settings > Pages** for this repository and
choose the `main` branch with the `/docs` folder as the publishing source. The
page will be available at the repository's GitHub Pages URL ending in
`/api-reference.html`. The spec is loaded from the same folder, so it does not
need to be copied or hosted separately.

For local interactive requests on Windows, first start the backend using the
instructions in the [project README](../README.md). Then run the frontend from
`frontend/` as usual:

```powershell
Set-Location frontend
npm run dev
```

Open the frontend URL printed by Vite and follow the **Interactive API docs**
link in the sidebar (or open `/api-reference.html` directly). Vite serves the
OpenAPI spec and Swagger UI page alongside the app; no separate docs server is
needed. At the default `http://localhost:5173` URL, this origin matches the
backend's default `FRONTEND_ORIGIN`, so Swagger UI's **Try it out** can call the
local REST API without changing CORS settings. If Vite selects another port,
set `FRONTEND_ORIGIN` to the exact URL it prints and restart the backend. The
Swagger UI JavaScript and stylesheet load from unpkg, so an internet connection
is needed to render the interactive page. The backend must be running; image
uploads and operations also need RabbitMQ, as they do in the application.

The hosted GitHub Pages reference is useful for reading the API contract, but
**Try it out** there will not work with the local backend by default: browser
CORS only allows the configured frontend origin. Do not expose a development
backend publicly just to make the hosted explorer's requests work.

## Scope and maintenance

This OpenAPI document describes HTTP REST only. It does not describe the
versioned binary JPEG WebSocket or RabbitMQ/STOMP events; see
[`architecture.md`](architecture.md) for those flows.

When an endpoint or its request/response behavior changes, update
`openapi.yaml` in the same change as `backend/src/http_server.cpp` and the
related service behavior. The implementation is the runtime authority; the
OpenAPI file is the team-facing contract and should stay in sync with it.
