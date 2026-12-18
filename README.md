# InterviewChatApp

This repo started with the below prompt as an interview take-home assignment to be completed within a week, and started as a pure node/react/nextjs app. At the time LLMs were not in wide usage or availability, therefor I used absolutely no AI for the commits before initial submission in late 2023.

Since then I've picked it back up and done some fairly heavy refactors and feature addition with various LLMs to both explore various AI tooling, and as a learning project got Go, to which I (or rather AI) ported the existing server component. I also added end-to-end encryption, a better (if not gorgrous) theme/styling, build/deploy tooling, and finished up some originally intended features where I had to cut corners to get a whole chat app done in a week.

Historical planning documents are archived in `docs/archive/`.

## Room categories

The Categories heading's plus button creates a shared category. The panel
groups regular rooms into shared categories; direct messages
remain separate. Any authenticated member can create categories, create a room
using the plus button in its category header, and move rooms between categories.
Use category headers to rename, delete, or reorder categories; deleting a
nonempty category moves its rooms to a chosen destination without deleting
their messages. Drag handles or arrow keys change the shared order when the
personal sort is set to Default. Drag a room to another category to move it.
To restore a hidden room, use its category's actions menu to show hidden rooms,
then select Show beside the room.

Choose category order above the list and room order from the Order by flyout
in each section's actions menu. Default follows shared ordering, Activity sorts
by activity, and Alphabetical uses Unicode-aware collation. Sort modes and collapsed sections are personal, encrypted
preferences for the current server and account on this browser. Custom
category labels are encrypted. The initial default category is displayed as
Rooms until renamed.

Regular rooms have an actions menu to rename or delete them. Every authenticated
member initially has room-management permission; server roles remain deferred.
Renaming preserves room identity and history. Confirmed deletion removes the room
and its history for everyone; this is separate from personally hiding a room.
Direct messages do not offer these shared actions.

Room creation and room/category renames validate duplicate names as you type,
using the same normalized names as their actions. Press Enter in a rename input
to save. The server independently checks room-name hashes.
On desktop, the room list has a 256px minimum width; its compact order control
fits the available panel width without horizontal scrolling as the panel resizes.
Closing the new-room dialog resets its name, room type, and error state.

Room, category, server, and user names are limited to 100 Unicode code points
after trimming (usernames are also NFKC-normalized). Creation and rename/change
forms explain overlong names and disable submission; action helpers check again.
Existing minimum-length and username-character rules still apply. Invite URLs
are not server names and are not subject to this limit.

Names remain encrypted, and server labels remain local to the browser. Mutation
endpoints validate a declared `nameLength` (or `usernameLength` and
`serverNameLength` for provisioning); authenticated proofs bind these values.
This rejects missing or out-of-range declarations, but cannot independently
prove the length of encrypted plaintext or prevent a modified client from lying
about it. Category duplicate checks likewise use locally decrypted labels.
Deploy the client and server together: room/category create and rename now
require signed `nameLength`, username proofs use `username-register:v2` and
`username-availability:v2`, and provisioning uses `server-create:v3` with both
declared counts. An empty provisioning label uses the server's generated alias.
Existing-account login challenges and metadata re-encryption are unchanged.

## Second Challenge: Real-Time Chat Application

### Create a real-time chat application with the following features:

1. User authentication: Users can sign in with a username and password.
2. Multiple chat rooms: Users can join or create chat rooms.
3. Real-time messaging: Messages sent by users in a chat room are displayed in real-time to all participants.
4. Message formatting: Users can send messages with basic formatting (bold, italic, etc.) using a custom syntax.
5. Message history: Display the chat message history for a room when a user joins.
6. User presence: Show a list of users currently online in a chat room.
7. Notifications: Notify users when they receive a new message while not active in the chat room.

#### Implementation Notes:

1. Given time constraint, no concession was provided for logOUT, and registration was joined with login so that previously unknown users are autimatically registered, but prevent impresonating existing users.

- !!! also, the backend datastore is not persistent... I acknowldge this is not a scaleable long-term solution, expecially for user credentials, and limits storage to host memory or, more likely, default node env memory allocation... this was also a compromise made due to time constraints, thought I have experience with both sql and no-sql database tech, there just wasn't time while implementing a full-stack chat app, working a full-time job, and making time for family

2. Room creation, similar to user creation has been made very simple, by just typing a non-conflicting name and pressing enter.
3. Real-time messaging is at least something I believe I've acheived without much compromise

- there is some weirdness to look more into around how the server maintains a connection and how to distinguish between an initial connection, a momentary disconnect/reconnect, and a full disconnect

4. for message formatting I've just implemented the same library, 'simple-markdown', as Discord
5. Message history for all users/rooms is provided to clients upon joining

- !!! all rooms' history being stored and shipped as one unit was a stopgap time-saving measure to acheive the requested deliverables in the allotted time without access to a product manager to negotiate quality/time constraints

6. User presence: Recent changes in Next.js 13 have broken the usual way of communicating between the custom server and app routes, so what's presented is a compromise... a list of all active users, but not well maintained on expirey and disconnect, and part of the compromise is new users are pushed to clients only when someone sends a message, so I also have all clients post a "joined the server" message as a hack to force an update to all clients' user lists
7. Notifications: while functional, this is a bit of a client-side hack as-implemented, but in that individual rooms don't trigger distinct socket events, and the room list is a basic string list rather than the more flexible list of react nodes that would

#### Known Issues/Concessions to Time Constraint:

- would add a lot more handling of edge cases and better messaging to the user of what's happening
- would back the with an actual persistent database for users/chat and shared cache for sessions
- would most likely collect and validate user email
- would greatly imporve password requirements to require more complexity
- would implement http security headers like CSP
- would imporve styling
- would add both unit tests and storybook for components
- would implement logOUT and cleanup of active sessions pre-expirey server-side, along with updating the client side user list as users leave

### to start

npm install
npm run build
cd server-go
./start.sh

## Operations

### Local build / dev

- Install client dependencies: `npm install`
  - Windows and WSL can share one checkout. npm installs native packages (esbuild, Rspack, lightningcss, ...) only for the OS running it, so `postinstall` ([scripts/install-cross-platform-native.mjs](scripts/install-cross-platform-native.mjs)) restores the Windows and Linux x64 variants at the lockfile versions, verified against lockfile integrity. It runs only inside WSL or on Windows with WSL installed; set `CROSS_PLATFORM_NATIVE=0` to skip it.
- Client HMR: `npm run dev:client` or `npm run dev` (Rsbuild, port 3100; API/WebSocket proxy defaults to Go port 3001). Experimental MLS is off; add `-- --mls` to build and allow it.
- Go hot reload: `npm run dev:server` (pinned Air); normal Go entry: `npm start`. Experimental MLS is off unless started with `-mls` (`npm start -- -mls`) or `MLS_ENABLED=1`. See [MLS status](docs/planned-phases/INDEX.md#mls-status--enabling-mls).
- Rebuild app-owned plugin bundles: `node scripts/build-builtin-plugins.mjs` (updates the generated manifest atomically when its content changes).
- Build the deployable client + server bundle: `./buildDeployArtifact.sh` (MLS excluded; `MLS_ENABLED=1 ./buildDeployArtifact.sh` includes it and requires the toolchain in `mls-wasm/README.md`)
- Run `./buildDeployArtifact.sh --help` for options. Builds clear prior deploy
  outputs and generated MLS assets; `--clean-cache` (`-c`) also clears the
  project-local Rust and bundler caches listed in the help, without deleting
  dependencies or global caches.
- Start the Go server locally from `server-go/` with `./start.sh`. It uses the project `out/` by default, warns if its `index.html` is missing, and detects the build's asset prefix; `OUT_DIR` and `APP_BASE_PATH` can override these settings.
- Open the app at `http://localhost:3001/` for a root build, or `http://localhost:3001/chatApp/` for the deploy build.

### Deploy build and publish

- Build the deployable client + server bundle: `./buildDeployArtifact.sh`
  - This creates `out/` for the React client and `bin/server` for the Go server
  - The deploy build uses `APP_BASE_PATH=/chatApp`
  - Before installs or cleanup, [the documentation checker](scripts/check-plan-links.mjs) validates local documentation links and [stable plan references](docs/planned-phases/INDEX.md). Run it separately with `node scripts/check-plan-links.mjs`.
  - Only interactive failures prompt. Missing phase links with exact matches in `docs/complete/` offer an autofix preview first; consent edits source documentation and revalidates. Accepted fixes with remaining errors stop. Declining autofix (or having no safe candidate) permits a separate proceed-anyway prompt. Noninteractive failures and checker errors stop without edits or overrides.
- Deploy the packaged artifact to the VPS: `./deploy.sh`
  - This uploads `dist/deploy.tar.gz` and starts the remote Go server

Note: `out` reflects the most recent build mode. Rebuild with the mode you plan to test or deploy.

### Browser Smoke Test

Requires Node 26.15+ and Go on `PATH` (or an absolute executable in `GO_CMD`).
On Windows PowerShell, use `npm.cmd` and `npx.cmd` if execution policy blocks the script shims.

```sh
npm install
npx playwright install chromium
npm run test:e2e
```

The command builds a root-mounted Rsbuild SPA with `APP_BASE_PATH` empty in a fresh
OS temporary directory, linking installed dependencies. Go serves the isolated build
and falls back to its entry document for client routes. Shared build output is untouched.
Run `npx tsc --noEmit --incremental false` separately for type checking.

Fresh MLS assets require the pinned Rust/Cargo and wasm-bindgen toolchain documented
in `mls-wasm/README.md`. For a display-only regression with existing assets, explicitly
use `node e2e/run.mjs --use-existing-mls e2e/plugin-text-display.spec.ts`; this does not
verify a fresh crypto-wrapper build and does not change production build requirements.

### Room Plugins

Above messages, the horizontally scrolling `Plugins:` toolbar lists display
plugins before other enabled plugins, without wrapping.
A room's bound display is listed by name even before consent, with a
`Review room display` action opening the plugin directory. Review and explicitly
enable it there; creating or entering a Tile World room does not grant consent.
Approval controls use the app's primary/secondary button styles, announce loading
and pending operations, and prevent duplicate submissions while busy.
Rapid movement input is coalesced before simulation while plugin actions are being sent;
already-generated moves and durable actions retain their ordered delivery.
Tile World controls are shown beneath its display. Newer Tile World releases assign
player colors by user identity and restore the account's last sent position after
a page reload. Positions are encrypted in browser storage per server, account, and
room; they do not synchronize across browsers or devices.
In an existing Tile World room, use **Review Tile World update** to approve the
updated display for your account. The room's pinned protocol and encrypted history
remain unchanged; other participants must approve the update separately.

Text and Tile World are app-pinned display plugins running in a restricted QuickJS
WebAssembly VM. The trusted shell owns keys, transport, plugin consent and the composer;
its passive display iframe never executes uploaded scripts. Plugins bundle/generate
assets and publish gzip artifacts; browser networking and resource-loading tags are
not guest capabilities. Links require trusted user activation.

See [developer contract](docs/plugin-developer-spec.md),
[planned iframe isolation](docs/planned-phases/INDEX.md#phase-20) and
[future WebRTC requirements](docs/planned-phases/INDEX.md#phase-38). WebRTC is not implemented.
Uploads default disabled. Operator policy is `MODULE_UPLOADS`, with explicit
`MODULE_ADMIN_USER_IDS` and optional `MODULE_TRUSTED_PUBLISHERS`; approval does not
enable code for another user or grant an app-trust badge.

Playwright runs one scenario with no retries and two independent Chromium contexts, service
workers enabled, and strict server signature verification unchanged. Alice and Bob create their
own keys through login UI, join with a real UI-generated invite, exchange messages in an existing
named room and canonical DM, then reload/unlock and verify plaintext names, authors, and history.

Each worker compiles its own Go binary into a fresh OS temporary directory, uses that directory
as `SERVER_DATA_DIR`, sets `OUT_DIR` to the temporary export (or root `out/` for the prebuilt command), chooses an unused port, and waits
for HTTP readiness. It never reuses external servers, real databases, or reset scripts. Teardown
awaits only its owned process before removing its own data directory, including setup failures.
On Windows process termination closes database handles; on POSIX SIGTERM permits graceful shutdown.

```sh
npm run test:e2e:prebuilt
node --test e2e/fixtures/server.test.mjs
npx playwright show-report
```

The prebuilt command explicitly skips building and rejects non-root exports. The Node fixture
checks also require a root export and Go. Failure traces, screenshots, browser diagnostics, and
server logs are written under ignored `test-results/` and `playwright-report/`. These artifacts
contain test-only account and message details; do not publish them as production telemetry.

### Two-User Regression Tests

```sh
npx vitest run src/utils/gpg-zero-knowledge.test.ts src/utils/homeSocket/two-user-plaintext.test.ts
cd server-go
go test ./internal/server -run TwoUser -count=1
```

These tests need no Next build or external server. The crypto tests use distinct RSA-2048
keys and check usernames, room names, reciprocal messages, missing recipients, and tampering.
The client tests use actual encryption, signing, strict server verification, metadata refresh,
and send/receive/history handlers with serially isolated client storage and simulated transport.
Go tests cover signed mutations, room IDs, metadata, persistence, and DM participant checks
against temporary SQLite. Fake sockets do not establish actual network delivery or rendering;
the browser smoke test covers those paths with real account registration and invitations.

### Experimental MLS Setup

See [MLS implementation status](docs/planned-phases/INDEX.md#mls-status) for what
is wired into the app, the MLS-only file inventory, and remaining rollout work.

The application provisions a persistent browser MLS device, publishes its
signed device manifest, and uploads compatible KeyPackages. The home page
holds the device owner lock and checks KeyPackage inventory
periodically while connected. Maintenance failures are reported with a manual
retry; another tab waits for ownership rather than accessing the same state.
The experimental DM message-session service supports authenticated device
invitations, Welcome acceptance, encrypted send/retry, and ordered receive,
but the normal chat UI still uses the existing encryption path. Membership
policy, trust lifecycle, message rendering, and Security info integration
remain incomplete; MLS is not enabled for real
chat messages. The browser runtime is generated from the pinned Rust crate and
is not committed. Rust 1.100.0 with the
`wasm32-unknown-unknown` target and `wasm-bindgen-cli` 0.2.126 are required.

Cached device manifests are bound to the identity key that verified them.
Approving a changed key pauses sending until its manifest is verified; an
existing device that can still unlock its MLS state can re-sign its previously
verified list with the new key.
Legacy caches without that binding must be reverified against the server.
If the earlier signing key is unavailable and the chain cannot be verified,
verification remains blocked rather than silently trusting the old list.
Rotating account keys may also leave existing encrypted MLS state inaccessible;
account-key rotation and state recovery are not yet integrated.
Manifest synchronization and publication use a shared per-server browser
lock to prevent tabs from overwriting newer verified state.
The experimental DM receiver preserves missing-counter ranges and reconciles
them when delayed, authenticated messages arrive; gap records and MLS state
are saved atomically. Encrypted messages also report epoch-scoped counters
seen by other devices. These are participant reports, not proof that the
referenced messages exist. Discrepancies are persisted and reconciled as
messages arrive, but neither kind of indicator is wired into normal chat.
An experimental timeline model orders confirmed messages by server sequence,
positions those indicators at their authenticated anchors, and places
unconfirmed sends afterward. It is not yet connected to the chat UI.
New experimental message IDs include the authenticated user as well as the
device, epoch, and counter; older experimental envelopes remain readable unless
their IDs collided across users.
Older experimental clients cannot read the new IDs or seen-vector field.
The receive verifier currently requires the sender device to be active in the
latest trusted manifest, so delayed messages from a subsequently revoked
device cannot yet be recovered safely. Authenticated revocation ordering is
needed before this can support offline delivery across revocations.
Before a new experimental send, every current group device must match a
trusted active-device manifest. Retries also check the ciphertext's original
epoch roster; if that roster is unavailable, the retry remains blocked.
Callers must synchronize participant manifests before sending. This local check
does not establish authenticated revocation ordering or complete the trust
lifecycle. Experimental sends, invitations, and retries hold the same
per-server lock as manifest synchronization and publication through
transmission, preventing those updates from racing the local trust checks.
Experimental received messages now persist the verified sender-manifest
fingerprint and sequence, epoch membership count, and local receipt time for a
public-only Security info view. Records saved before this evidence existed
remain readable, but cannot provide that view; the normal chat menu is not
wired to MLS yet. Trust is labeled as it was at receipt, not as a current
identity verification.

The server retains references to claimed KeyPackages to prevent reuse on upload
retry. On upgrade, available packages are backfilled, but packages already
claimed before this reference history existed cannot be reconstructed. Older
experimental device packages lack the capabilities needed for the new DM binding.
Device bootstrap uploads compatible packages and replenishes them periodically
without changing the active lease. Compatible-package selection must be used
when messaging is integrated.
The experimental MLS delivery service retains application and conditional-commit
references for idempotent retries after log pruning or restart. Application
upgrade backfill covers retained log entries only; messages pruned before this
upgrade cannot be reconstructed. Commit recovery requires the updated server;
older commits cannot be backfilled. References grow with sent messages and
conditional commits.
DM invitation claims target only the required devices and are atomic when any
required KeyPackage is missing. This experimental client requires a server
that advertises targeted-claim support.
MLS request results are server-signed and verified; strict-mode clients require
an updated server that signs them.
`npm run build -- --mls` and `npm run dev -- --mls` (or either with
`MLS_ENABLED=1`) build the runtime automatically; run
`npm run build:mls-wasm` to build it directly. Without the flag, builds skip it
and need no Rust toolchain. The server must also be started
with `-mls` or `MLS_ENABLED=1` for clients to run MLS device setup.

With Chromium installed, run the isolated same-profile ownership check from
the repository root:

```sh
node src/utils/mls/owner.browser.mjs
```

After `npm run build:mls-wasm`, run the encrypted state-store, device bootstrap,
and experimental DM-session browser checks. The latter covers Welcome-based
join without pre-join history, send retry with the same operation ID, stale
epoch re-encryption, ordered receive, and recovery of persisted messages and
gap records after failed saves or acknowledgements. It also checks
multi-device seen reports, colliding device IDs, and legacy envelopes:

```sh
node src/utils/mls/stateStore.browser.mjs
node src/utils/mls/deviceSession.browser.mjs
```

The [Wasm wrapper instructions](mls-wasm/README.md) also cover its synthetic
group-operation browser check. None of these checks establishes production
readiness.

For an isolated real Go server and Chromium check of experimental MLS
invitations, offline catch-up across a device Add, rejection and retry of a
test-only membership policy, an additional device joining without pre-join
history and sending, manual resend after disconnection, and history restoration
after reload, run:

```sh
npm run test:e2e -- mls-live
```

The test uses the experimental message service and a narrowly scoped test-only
Add validator; it does not establish a production membership policy or enable
MLS in the normal chat UI.

### Proposed Automerge E2EE State Sync

The [Automerge document engine phase](docs/planned-phases/INDEX.md#phase-22) proposes a
client-authoritative synchronization layer for encrypted chat, collaborative
documents, and calendars. It uses one Automerge document per scope, with
signed and encrypted operation envelopes. Clients verify authorship and
application policy before merging changes, and use snapshots plus ordered
catch-up to synchronize peers.

This is a design proposal, not implemented application behavior. Normal chat
currently uses `msg-v2`; MLS remains a separate experiment and is not connected
to normal chat messages. The proposal still requires implementation and
validation of key distribution, trusted administration, policy enforcement,
transport, persistence, and recovery from excluded operations.

### Server Key Rotation

Use the root helper script to rotate server GPG keys:

- `./rotate-server-keys.sh`

What it does:

- Deletes `server-go/server-gpg-private-key.asc` and `server-go/server-gpg-key.asc`
- Starts the Go server briefly to trigger key regeneration
- Stops the temporary process after new keys are written

### Client Behavior After Key Rotation

The client now includes a refresh-and-retry path for challenge-response auth:

- If challenge-response fails with a stale cached server public key, the client fetches the latest server public key
- It retries challenge-response one time with the refreshed key
- On success, the refreshed server public key is saved locally

In practice, users should not need to manually clear local storage after a server key rotation, though an in-flight login may need one retry.

### Security Notes

- Do not commit server private keys or runtime state files.
- `.gitignore` excludes `*.asc`, `*.pem`, and `server-go/chat-state.json`, but if sensitive files were ever committed previously, rotate and clean history as needed.
