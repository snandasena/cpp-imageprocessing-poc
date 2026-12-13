# API references

The project has separate machine-readable contracts for its two API styles:

- **HTTP REST:** [`openapi.yaml`](openapi.yaml) describes health checks, image
  upload and catalog, PNG snapshots, image operations, and error responses.
- **Streaming:** [`asyncapi.yaml`](asyncapi.yaml) describes the binary image
  WebSocket, direct-mode STOMP events, and the BFF event WebSocket.

## View the interactive references

GitHub displays YAML specs as files, not interactive API references. The
[`api-reference.html`](api-reference.html) page renders the REST contract with
Swagger UI, and [`asyncapi-reference.html`](asyncapi-reference.html) renders the
streaming contract with the AsyncAPI web component.

To browse the API on GitHub, enable **Settings > Pages** for this repository and
choose the `main` branch with the `/docs` folder as the publishing source. The
pages will be available at the repository's GitHub Pages URLs ending in
`/api-reference.html` and `/asyncapi-reference.html`. Each page loads its spec
from the same folder, so the files do not need to be copied or hosted separately.

For local references on Windows, start the backend and frontend using the
[project README](../README.md); its recommended quick start runs the frontend
through the BFF. Both references are linked in the app sidebar and served from
the frontend's static docs directory. The Swagger UI JavaScript and stylesheet,
and the AsyncAPI viewer and stylesheet, load from unpkg, so an internet
connection is needed for the interactive pages to render.

Swagger UI's **Try it out** calls the C++ backend directly even when the app is
running through the BFF, because the local OpenAPI server points to the C++
service. At the default `http://localhost:5173` frontend URL, this origin matches
the backend's default `FRONTEND_ORIGIN`; if Vite selects another port, set
`FRONTEND_ORIGIN` to the exact URL it prints and restart the backend. The backend
must be running, and image uploads and operations also need RabbitMQ.

For direct-browser mode, the frontend can also be started separately:

```powershell
Set-Location frontend
npm run dev
```

Open the frontend URL printed by Vite and use the sidebar links, or open either
HTML reference directly.

The hosted GitHub Pages reference is useful for reading the API contract, but
**Try it out** there will not work with the local backend by default: browser
CORS only allows the configured frontend origin. Do not expose a development
backend publicly just to make the hosted explorer's requests work.

## Scope and maintenance

OpenAPI describes HTTP REST only. AsyncAPI describes the asynchronous
WebSocket/STOMP message contracts; it does not turn these streams into
interactive live connections. See [`architecture.md`](architecture.md) for
the beginner-friendly flow diagrams and protocol explanations.

When an HTTP endpoint changes, update `openapi.yaml` alongside
`backend/src/http_server.cpp`. When a WebSocket path, STOMP destination, message
shape, or binary frame format changes, update `asyncapi.yaml` alongside the
relevant backend, BFF, or frontend behavior. The implementation is the runtime
authority; both specs are team-facing contracts and should stay in sync with it.
