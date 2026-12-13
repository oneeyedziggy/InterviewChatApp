# Go Server for Interview Chat App

The Go server serves the built Rsbuild client and provides the app's WebSocket API.

## Prerequisites

- Go 1.21 or later
- The client must be built first (see main README)

## Installation

1. Install Go dependencies:

```bash
cd server-go
go mod download
```

## Configuration

The server can be configured using environment variables:

- `PORT` - Server port (default: `3001`)
- `SERVER_DATA_DIR` - Tenant registry and SQLite root (use a disposable directory for performance tests)
- `DIAGNOSTICS_ADDR` - Optional loopback diagnostics listener, for example `127.0.0.1:6060`
- `LOG_LEVEL` - JSON log threshold: `debug`, `info` (default), `warn`, or `error`

When diagnostics are enabled, the listener exposes:

- `/health/live` and `/health/ready`
- `/debug/metrics` for Go runtime and aggregate WebSocket counters
- `/debug/pprof/` for CPU, heap, goroutine, mutex, and block profiles

`DIAGNOSTICS_ADDR` must use `127.0.0.1`, `localhost`, or `[::1]`; diagnostics are never added to the public application listener.

WebSocket namespace and room broadcasts are delivered only to sockets that
have sent a valid signed request and whose bound session remains valid.
Connection status and authentication error responses remain available before
authentication. Room and direct-message visibility rules still apply.

### Room organization

SQLite initializes a stable default category and migrates existing regular rooms
into it in their previous order; direct messages and message history are unchanged.
Reopening the database preserves the organization. Full-state saves reject
snapshots that omit categorized rooms unless a specific removal is authorized.

Any authenticated member may create, rename, delete, or reorder a category, and
move or reorder regular rooms. Category mutations use signed
`clientCategoryCreate`, `clientCategoryMoveRoom`, `clientCategoryRefresh`,
`clientCategoryRename`, `clientCategoryDelete`, `clientCategoryReorder`, and
`clientCategoryReorderRoom` requests with the current organization revision.
The latter can also atomically move a regular room into another category at the
requested position.
Deleting a category requires a distinct destination and transactionally moves
its rooms in shared order, updating the default when necessary. Room
creation may include both `categoryId` and `categoryRevision`; older clients
that omit both use the default category. Stale revisions and invalid IDs are
rejected. Room creation, its category assignment, and any selected plugin
display binding are committed together. IDs are assigned by the server, and committed organization snapshots
are included in initial data and broadcast in signed `serverRoomOrganization`
events. Clients verify server signatures in strict mode by default.

Custom labels use the existing encrypted `msg-v2` directory envelope, not
plaintext; clients refresh envelopes for newly known recipient keys without
removing existing recipients. Category
IDs, room assignments, order, and revisions remain visible to the server.
The initial default category has no custom label and is displayed as **Rooms**;
it can be renamed, or replaced when it is deleted.

The signed `clientCategoryActivity` request returns paged message candidates
only for an accessible room and the requesting user's visibility and join-time
rules. Deleted messages are excluded; clients apply their local block list and
decryptability checks before selecting an activity timestamp. Activity responses
are sent only to the requesting socket, not broadcast.

Run the SQLite history-scaling benchmark with:

```bash
go test ./internal/server -run '^$' -bench BenchmarkSQLiteStoreSaveWithIdentityHistorySize -benchmem
```

## Building

**IMPORTANT**: Always build the entire package (includes both `main.go` and `gpg_auth.go`):

```bash
go build -o chat-server-go .
```

Or explicitly include all files:

```bash
go build -o chat-server-go main.go gpg_auth.go
```

**Do NOT use**: `go build main.go` (this will fail because it doesn't include `gpg_auth.go`)

## Running

### Quick Start Script (Recommended)

Use the provided startup script that safely kills only Go server processes (not browsers):

```bash
cd server-go
./start.sh
```

Or with a custom port:

```bash
PORT=3000 ./start.sh
```

The script will:

- Find processes on the specified port
- Kill only Go server processes (ignores browsers and other applications)
- Serve the project `out/` by default, warning if its `index.html` is missing
- Detect the client asset prefix (`/` or `/chatApp`) unless a non-empty `APP_BASE_PATH` is set
- Restart the server

Run `npm run build` from the project root first if the client has not been built.
Set `OUT_DIR` to serve a different build, and open the URL matching its prefix.

Run `./start.sh --help` for startup options. To delete server state and start
again, first stop any server using the selected port or databases, then run:

```bash
./start.sh --fresh
```

`-f` is the short form. This permanently deletes the default SQLite database,
the registry, and every database named in that registry, including databases
outside `SERVER_DATA_DIR`, plus their SQLite sidecars. It lists the affected
files and does not prompt. Unsafe paths or files in use cause the reset to fail;
symbolic links in the configured data-directory path are resolved and the
resolved directory is reported, but symlinked target files and symlinked parent
directories beneath that root or in external database paths are rejected.
`lsof` or `fuser` is required. These checks cover processes visible to the
current OS/process namespace; stop other users and host-OS processes that might
access the same files too. Signing keys are retained by default.
`./start_fresh.sh` is a compatibility wrapper for `--fresh`.

To also regenerate server signing identities, use
`./start.sh --fresh --reset-identity` (or `./start.sh -f -k`). Existing clients may need to
re-trust the server. Neither reset clears browser-side account or trust data.
The default data directory is `server-go/internal/server`; `SERVER_DATA_DIR`
overrides it. Existing registry entries can point elsewhere.

### One-Liner Command

For a quick restart that only kills Go processes:

```bash
cd server-go && lsof -ti:${PORT:-3001} -sTCP:LISTEN | while read pid; do cmd=$(ps -p $pid -o comm= 2>/dev/null); cmd_full=$(ps -p $pid -o args= 2>/dev/null); [[ "$cmd" == "go" ]] || [[ "$cmd" == "chat-server-go" ]] || [[ "$cmd_full" == *"go run"* ]] || [[ "$cmd_full" == *"chat-server-go"* ]] && kill -9 $pid 2>/dev/null; done; PORT=${PORT:-3001} go run .
```

### Manual Steps

1. First, build the Rsbuild React client:

```bash
cd ..
npm run build
```

2. Run the Go server:

```bash
cd server-go
go run .
```

Or explicitly:

```bash
go run main.go gpg_auth.go
```

Or if built:

```bash
./chat-server-go
```

The server will start on `http://localhost:3001` (or the port specified in `PORT` environment variable).

## Killing and Restarting

### Using the Startup Script (Safest)

The `start.sh` script safely kills only Go server processes:

```bash
./start.sh
```

### Manual Kill (Not Recommended - May Kill Browsers)

**Warning**: These commands may kill browsers or other processes using the port.

**Linux/macOS:**

```bash
# Kill ALL processes on port 3001 (including browsers!)
kill -9 $(lsof -ti:3001) 2>/dev/null

# Or in one command
lsof -ti:3001 | xargs kill -9 2>/dev/null
```

**Alternative:**

```bash
fuser -k 3001/tcp
```

### Safe Manual Restart (Go Processes Only)

```bash
# Kill only Go processes and restart
lsof -ti:${PORT:-3001} -sTCP:LISTEN | while read pid; do
  cmd=$(ps -p $pid -o comm= 2>/dev/null)
  cmd_full=$(ps -p $pid -o args= 2>/dev/null)
  if [[ "$cmd" == "go" ]] || [[ "$cmd" == "chat-server-go" ]] || [[ "$cmd_full" == *"go run"* ]] || [[ "$cmd_full" == *"chat-server-go"* ]]; then
    kill -9 $pid 2>/dev/null
  fi
done
PORT=${PORT:-3001} go run .
```

## Features

- Serves the Rsbuild SPA and generated `/static/` assets
- Serves signed JSON WebSocket mutations at `/ws/`
- Serves tenant HTTP APIs under `/api/`
- Persists tenant state and chat history in SQLite
- Uses GPG-backed account and server signatures
- Enforces room, direct-message, and signed-mutation authorization

## Architecture

- **HTTP/WebSocket**: `internal/server/http.go` and `internal/server/socket_handlers.go`
- **Persistence**: Tenant SQLite stores and the server registry
- **Authentication**: Signed HTTP and WebSocket operations using GPG key material
- **Static hosting**: `out/` for root builds or the configured `OUT_DIR`, with `APP_BASE_PATH` for prefixed deployments

## Resetting Server Data

Use the startup script's `--fresh` mode to reset tenant databases and registry
data safely:

```bash
cd server-go
./start.sh --fresh
```

Stop any server using the configured port or reset targets first. `--fresh`
removes the registry and every registered SQLite database, including sidecars,
but retains server signing keys. To regenerate server signing identities:

```bash
./start.sh --fresh --reset-identity
```

