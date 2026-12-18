# Server Setup Guide

The supported application is a Go WebSocket/HTTP server plus an Rsbuild React SPA.

## Prerequisites

- Node.js 26.15 or newer
- Go 1.26.12 or newer (or an older Go installation configured to download the required toolchain automatically)

## Local development

Install dependencies and start the client and Go server in separate terminals:

```bash
npm install
npm run dev:client
npm run dev:server
```

The Rsbuild development client uses port `3100` and proxies `/api`, `/ws`, and
module routes to the Go server on port `3001`.

To run the normal Go entry instead of Air hot reload:

```bash
npm start
```

Set `PORT` to change the Go listener:

```bash
PORT=4000 npm start
```

## Production build

Build the SPA, then start the Go server:

```bash
npm run build
cd server-go
./start.sh
```

The Go server serves `out/` at `/` and serves the JSON WebSocket protocol at
`/ws/`. API routes remain under `/api/`.

For a prefixed deployment:

```bash
npm run build
APP_BASE_PATH=/chatApp ./server-go/start.sh
```

Build tooling can set `APP_BASE_PATH=/chatApp` explicitly. The startup script
also detects an Rsbuild `/static/` asset prefix in `out/index.html`.

## Static hosting behavior

- Root builds serve assets from `/static/`.
- Prefixed builds serve assets from `/chatApp/static/`.
- SPA routes fall back to `out/index.html`.
- Missing assets return 404.
- Reserved `/api`, `/ws`, and `/_next` paths do not fall back to the SPA document.
- `OUT_DIR` overrides the static export directory.
- `APP_BASE_PATH` overrides prefix detection.

## Runtime state

The default tenant data directory is `server-go/internal/server`. Set
`SERVER_DATA_DIR` to isolate tenants and SQLite data. The browser and server
do not share state: account keys, encrypted metadata, and browser trust data
remain client-side, while the server stores authorized routing and SQLite state.
