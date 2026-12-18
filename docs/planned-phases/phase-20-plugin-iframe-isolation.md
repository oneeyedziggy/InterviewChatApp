# Phase 20: Plugin iframe isolation

> **Depends on:** [phase 08](INDEX.md#phase-08). Can run in parallel with phases 09?19.
> **Unblocks:** [phase 21](INDEX.md#phase-21), [phase 22](INDEX.md#phase-22), [phase 38](INDEX.md#phase-38).
> **Merged sources:** `plugin-plan.md`, `plugin-completion-plan.md`, `room-module-spec-v1.md` (all removed) and the iframe architecture from the platform integration plan.

## Goal

Replace the QuickJS/WASM data-only render-tree runtime with **server-served plugin documents in sandboxed iframes on isolated plugin subdomains**, protected by a strong CSP and a run-first defensive prelude. This follows the `codeIsolationTest` `docs/sandbox-document-routing-plan.md` pattern. One bootstrap `postMessage` transfers a `MessagePort`; every later SDK call uses `MessageChannel`.

This phase runs on **today's transport** (encrypted msg-v2 module events). It does not adopt Automerge ([phase 22](INDEX.md#phase-22)) or the new envelope ([phase 21](INDEX.md#phase-21)). Keep the host contract asynchronous so those phases can swap the data plane without changing plugins.

## Deliverables

1. **QuickJS to cold storage.** Move the QuickJS runtime and its QuickJS-specific docs and tests into root `LEGACY/QuickJS-Plugin-Isolation/`. That includes `src/modules/restrictedRuntime.ts`, `renderContract.ts`, `RestrictedPluginView.tsx`, their tests, the `quickjs-emscripten` dependency, and the current `docs/plugin-developer-spec.md`.
   - Add `LEGACY/QuickJS-Plugin-Isolation/re-implementation-plan.md`. It must cover what QuickJS provided (heap, stack and deadline limits; no ambient APIs; a data-only render tree), why it was retired, and what a revival would have to re-verify.
   - QuickJS is **not** a hidden production fallback.
2. **New iframe developer spec.** Write a fresh `docs/plugin-developer-spec.md` for the iframe/MessageChannel contract, covering:
   - manifest;
   - document packaging;
   - CSP;
   - the prelude;
   - SDK capabilities;
   - lifecycle;
   - limits;
   - what is unsupported.
3. **Isolated document serving.** Add a distinct host-validated document-serving surface on isolated plugin subdomains, plus deployment and DNS/TLS guidance (see [Go serving surface](INDEX.md#phase-20--go-serving-surface)).
4. **Host bridge and SDK.**
   - Bootstrap once with exact frame binding, then use MessageChannel RPC.
   - The SDK is asynchronous and host-capability based.
   - Authority is derived from host-bound context, never from guest-supplied fields.
5. **Built-in ports.** Run Text and chatGame (Tile World) as isolated documents through the same SDK, with no privileged imports. Wiki and calendar fixtures validate that the contract is generic.
6. **Carried-over release requirements**, listed below, must be re-verified for the new execution model.

## Architecture

### Deployment and document packaging

The Go deployment/reverse proxy serves each approved plugin document at a host-selected immutable entrypoint on an isolated plugin subdomain. Use wildcard DNS/TLS in production and an explicit localhost mapping for development; do not assume production wildcard certificates/routes exist.

- Plugin hosts serve plugin documents only: no app shell, login, APIs, user content, privileged redirects, or catch-all SPA fallback. Unknown hosts/documents fail closed with the plugin policy still applied to error responses.
- Host resolution uses an explicit registry binding plugin ID, publication/manifest digest, document ID, serving-template/prelude version and entrypoint. Never derive filesystem paths or arbitrary upstream fetches from a guest URL or unchecked Host header.
- Bind framing and distribution to approved artifacts; verify publisher signature/digests before execution/consent. Public plugin code must not contain room identifiers, grants, private data, account tokens or secrets in its URL/body.
- Introduce a versioned **document artifact format**, not pretend the current synchronous `.mjs.gz` ABI already supports HTML. Prefer a host-generated standard HTML document containing publisher-bundled code/assets, with signed/hashed commitments to the template inputs and actual served document. No uncontrolled string concatenation or regex-based HTML security boundary.
- Standardize doctype, charset, head/body construction and script ordering. Package plugin code as non-parser-active bytes until the trusted prelude has completed; reject inputs that could terminate a script/template context or insert active markup before it.
- Follow the reference's self-contained data-URL bundle model where practical; do not enable remote imports, arbitrary stylesheet/resource downloads or dev hot-reload plumbing in plugin hosts. Standard HTML/DOM/canvas/inline styling inside the child replaces the constrained render tree.
- Use host-only app cookies (`__Host-` where applicable), no shared Domain cookies, and isolate plugin host requests from credential-bearing API handlers. Sibling subdomains are not separate sites for every browser policy; opaque-origin sandboxing does not excuse cookie/CSRF boundaries.
- Serve appropriate content types, `nosniff`, no-referrer and DNS-prefetch-off headers. No broad wildcard CORS inherited from the demo; any required artifact fetch path needs its own minimal noncredentialed policy.

### Sandbox and CSP policy

Use both iframe `sandbox="allow-scripts"` and response-header `Content-Security-Policy: sandbox allow-scripts`, **without** `allow-same-origin`, top navigation, popups, forms, downloads or device permissions. The plugin URL has its own subdomain; the sandboxed document still has an opaque origin (`event.origin === 'null'`).

The baseline child policy follows the reference, with explicit hardening to evaluate:

```text
sandbox allow-scripts;
default-src 'none';
script-src data:;
style-src 'unsafe-inline';
connect-src 'none';
worker-src 'none';
frame-src 'none';
object-src 'none';
base-uri 'none';
form-action 'none';
img-src 'none';
font-src 'none';
media-src 'none';
frame-ancestors <exact-approved-host-origin>
```

This is a candidate policy, not a copied production header: confirm the template/prelude loading mechanism and asset requirements. If bundled images/fonts are needed, permit only specified inline schemes after tests; do not reopen `'self'` or arbitrary resource URLs casually. `script-src data:` permits guest-created data scripts in the same realm; it is not itself a guarantee that only publisher scripts run.

- **Explicit `worker-src 'none'` is in scope.** In its absence CSP can fall back to `script-src data:`; this is a concrete configuration issue, not a demonstrated production exploit. Check Worker/SharedWorker/service-worker attempts in supported browsers.
- Parent `frame-src` must allow only the registered isolation-host set needed by the page, not `*.localhost`/all sibling app hosts. Child `frame-src 'none'` blocks nested frames, not by itself the current frame's self-navigation. Verify parent policy against actual navigation/redirect requests.
- Parent policy is page-wide, not a per-child ACL: multiple plugin origins on one page may all be allowed destinations. Test cross-plugin-host navigation explicitly. Registry/bridge checks prevent a new document inheriting RPC, but do not by themselves prove no request left.
- Deny delegated device/browser features with tested Permissions Policy and iframe `allow`; do not rely on an unsupported `webrtc 'block'` CSP directive.
- No script/API patch substitutes for response CSP, parent CSP, sandbox attributes, or host authorization.

### Standard header and run-first defensive prelude

Design the wrapper so a **synchronous trusted prelude** executes before untrusted code or active markup. Loading the SDK first as an ordinary deferred/module script is not enough to prove this. Verify parser order, speculative resource loading, document replacement and error paths.

Evaluate suppressing exposed WebRTC APIs (including standard/vendor peer-connection entrypoints) and selected ambient APIs using captured intrinsics and nonreplaceable descriptors where possible. Record which properties can actually be disabled in each supported browser, what happens on failure, and how guest code might obtain a fresh realm. Worker/nested-frame denial is separately enforced by CSP.

The prelude cannot make nonconfigurable `location` safe, undo requests already sent by parsing, prevent all navigation by promise, or recreate QuickJS's resource limits. Do not call it a universal no-egress sandbox. If a browser cannot enforce a required policy, surface a capability failure and apply the **still-to-be-selected** release/consent rule rather than silently accepting it.

Keep the SDK/bootstrap independent of the hardening prelude so its telemetry/convenience wrappers are not mistaken for enforcement. Version and integrity-bind the prelude and template as trusted host code.

### Bootstrap once; MessageChannel thereafter

Port the reference implementation rather than leave steady-state traffic on `window.postMessage`:

1. The host creates a generation-scoped iframe/session and binds server/account/room/plugin/document/release/grants before assigning the registered src. Attach load/bootstrap handlers first.
2. The child SDK, installed before application scripts, creates a MessageChannel and transfers one port with one bootstrap `window.postMessage` to the **exact configured parent origin**, never `'*'`.
3. The host validates exact iframe `contentWindow`, opaque origin, message schema, expected state and exactly one port. It does not derive caller authority from a claimed plugin ID, origin `'null'`, or a hostname prefix.
4. Require the initial expected load and ACCEPT/READY exchange over the port before delivering authorized application data. Remove the bootstrap window listener after acceptance.
5. All app messages, document operations, storage requests, receipts, subscriptions and bounded diagnostics use the port. No window-message fallback after timeout, revocation or reload.
6. Unexpected later load, disposal, account/room/release/grant change, page exit or BFCache restoration revokes the old bridge. Close the port, settle pending requests with errors, abort work and retire the iframe. A deliberate host restart creates a fresh session; the child cannot reconnect itself.
7. Fence every callback/result by session generation; late timers/load events/responses from the old frame cannot act on the replacement. Recheck host authority just before side effects.

The reference already implements the one-port pattern. Its 5-second connection and 10-second request timeouts are starting evidence, not required production constants. A closed port may require timeout detection. Do not top-level-await `bridge.ready` in a module that prevents the iframe load event needed for readiness.

A MessagePort is transferable bearer authority. Source checks/load counts do not cryptographically authenticate the initial document or eliminate an initial navigation race; a nonce only correlates a session unless something actually binds it to the authorized document. Use immutable serving/registry restrictions and explicit browser tests, and describe residual limits accurately.

### Asynchronous child SDK and host capabilities

Expose a browser facade modeled on `window.sandboxBridge`: lifecycle/ready, correlated requests, subscriptions, explicit response envelopes, namespaced storage and bounded diagnostics. No crypto keys, tokens, canonical mutable documents, raw host object references or direct socket credentials cross the channel.

Initial host capabilities:

- Open/read/subscribe to a granted document handle and a bounded authorized projection.
- Submit typed document mutations, declared ordered commands and ephemeral signals.
- Obtain operation receipts and sync/verification status.
- Save/load bounded host-namespaced plugin-local state with explicit consent/lifecycle semantics.

Derive author identity, room/scope, effective grants, lane, recipients/blocks and session generation from the host context. Bound and validate structured-cloneable payloads; do not accept arbitrary transferables/MessagePorts or invoke returned functions. Use size/rate/concurrency/queue limits, cancellation, timeout, malformed-response and stale-generation handling. Timeout does not undo an accepted mutation; retries need operation identity.

Effective rights intersect server/room/section policy, approved release declarations, local consent, supported capabilities, sender blocks and the active session. Reading chat for speech bubbles does not authorize arbitrary human-chat sending or cross-plugin data access.

The plugin renders its own DOM/forms/canvas and editors inside its iframe; it no longer returns a constrained view tree. Host-owned security/consent, operation delivery state, composer authorization and moderator-presence UI remain outside plugin control. A click reported by a child is not trusted proof of user intent for a privileged host action. Confirm sensitive actions in host UI.

Iframe execution does not supply QuickJS's heap, stack, call deadline or CPU interruption controls. Bound broker traffic, measure rendering/memory/host responsiveness, provide host disable/teardown controls, and document nonpreemptible/hung-child limits. Do not promise that same-site subdomains guarantee separate OS processes.

Untrusted plugin reducers cannot adjudicate security/permission state. Move generic validation to the host; optional domain simulation code must stay in its own sandboxed document or be deliberately reviewed host-owned code, never imported from an uploaded plugin into the host. Background validation requires its own lifecycle/resource design; do not silently restore QuickJS.

Keep durable sync state independent of the selected display; revoke access before replacing a frame. A disabled/hidden iframe cannot retain background capabilities by accident. Read plus allowed send/navigation is an information-flow channel, even under E2EE.

### Browser evidence and unresolved plaintext-release choice

| Issue | What is established here | Concrete validation/decision |
| --- | --- | --- |
| External self-navigation | User reports confinement to the frame's own otherwise empty subdomain. Existing app probe omits parent frame CSP | Test actual parent/child headers and listener endpoints; distinguish blocked navigation from a request received before block |
| Same-subdomain navigation | Even an otherwise empty plugin host may receive URL/query requests in server/proxy logs | Decide whether the relay observing query data is within the threat model; deny unregistered paths/queries and redact logs, but do not claim a 404 erases a received request |
| Worker creation | Reference lacks explicit worker-src; data scripts are permitted | Add explicit denial and test native worker constructors; do not present this as an observed live exfiltration |
| WebRTC | Browser APIs exist in iframe model; prior docs do not establish comprehensive egress testing | Test real supported browsers with synthetic-only endpoints; assess prelude suppression and unavailable/nonconfigurable API behavior |
| Style/resource requests | Reference allows style-src self; production candidate does not | Test link/style/resource/ping/parser behavior and the selected bundled-asset policy |
| Bootstrap/document replacement | Source/origin and port checks implemented; cryptographic document identity not established | Exercise before/during/after-load navigation, duplicate offers, stale ports, BFCache and replacement generations |

Use disposable synthetic markers and controlled local listeners, not real room secrets or arbitrary third-party endpoints. Record browser/version, served headers, attempted action and actual request reception. A missing test is an open question, not a reproduced vulnerability.

Leave both release choices documented: (a) explicitly accept a defined residual risk and inform users before granting plaintext; or (b) withhold plaintext on unsupported/unvalidated configurations until the agreed gate passes. No choice is made by this revision, and neither implies returning to QuickJS.

## Go serving surface

Add a distinct host-validated plugin-document serving surface (Go and/or configured reverse proxy), not an alias of `/api/modules/artifacts` or the app SPA fallback. The current artifact route serves downloads with `sandbox; default-src 'none'`; it is not already the requested document host. Integrate registered document lookup, trusted wrapping, CSP/Permissions Policy, immutable versioning, unknown-host failure, approved release checks, TLS/DNS/deployment settings and cache/revocation policy. Never serve active uploaded documents from the app origin.

## Built-in plugin ports

### chatGame port

Preserve the standalone fake host and shared deterministic simulation; do not introduce a second authentication stack or Go game engine.

Use the browser-native client/canvas entry inside the isolated plugin document rather than retaining the QuickJS render-tree entry. Adapt its injected host to the asynchronous MessageChannel SDK. Neither its standalone fake host nor an iframe is allowed direct production transport/key access.

For player speech, render text in a theme-aware SVG bubble: a square shape with rounded corners, coloring that gradients toward grey at the edges, and a small right-triangle tail pointing to the speaking player. Anchor the tail to the player's actual rendered position as players move and near viewport edges. Keep text readable in light and dark themes; speech still uses only the granted active-room message projection.

Keep tile/inventory commands in an ordered lane. Concurrent pickup/placement is not safely solved by a CRDT map or counter: inventory consumption and item uniqueness depend on command order.

Separate room log sequence, per-stream sequence, and game command frontier. The current reducer advances on each relevant durable event; adding another plugin stream must not strand it behind unrelated room events. Provide an explicit compatibility adapter.

The server-selected order is an application trust assumption. Signed sequence receipts and peer commitments can detect some forks, but do not provide Byzantine consensus, fairness, or authoritative anti-cheat. Pause on contradictory order; do not claim convergence against an equivocating relay.

Automerge may hold shared structured annotations or a materialized state view, but that view is not a second writable source for inventory/tiles. Presence stays ephemeral. Checkpoints continue independent replay verification until the admission-baseline trust model is implemented.

### Text display

Text remains the default room type. It runs as an isolated document that receives an authorized, allowlisted message projection, not full `Message` objects. The composer, encryption and security controls, consent, and the enabled-plugin list stay in the host shell. Avoid rendering two copies of the same Text history.

## Release requirements carried over

### Host-owned plugin UI

- Add plugin enable/disable, consent, revoke, and security-status controls in the trusted app shell, never inside plugin code.
- Offer contextual one-click installation/allow and upgrade/re-authorization. Users may explicitly opt into automatic enablement of future verified releases for a plugin; expose and allow revocation of this standing grant in trusted-shell settings.
- A standing auto-update grant is scoped to the previously authorized plugin capabilities and data scope. Verify publisher identity and artifact digest before enabling an update. A release that fails verification or requests additional capabilities must fail closed or require an explicit new grant.
- Disclose plaintext-release residual risk before grant and make unsupported/unvalidated configurations fail closed or require the selected informed-consent path.
- Keep plugin installation, scope, room/release, and capability state visible and reversible.
- Keep authoritative call/device, encryption, membership, composer, moderation, and presence indicators outside plugin control.

These come from the removed plugin plans. Each is re-stated for the iframe model; QuickJS-specific mandates no longer apply.

### Host and trust boundaries

- The host owns keys, E2EE, authenticated transport, membership and recipient selection, security dialogs, account transfer, plugin consent and the composer. Plugins never receive credentials.
- The Go server never executes uploaded plugins. It stores opaque artifacts, validates publication metadata, routes authenticated generic events and serves registered documents.
- All plugin code, including bundled first-party code, is untrusted. Provenance and first-party badges never imply permission or security guarantees.
- Plugins that receive plaintext can read it. Read access plus an authorized send channel can leak data to that channel's recipients despite E2EE.

### Presentation (`externalChat`)

| Value | Host behavior |
| --- | --- |
| `visible` | Show external chat with no hide/collapse control. |
| `collapsible` | Show chat in a host-owned accordion and persist its expanded state. |
| `hidden` | Hide external chat while the display is active, with no reveal option. |

These modes are binding display modes. Presentation never grants send permission, alters message access or erases history. The plugin list, disable/revoke controls and authoritative security UI stay outside all frames.

### Lifecycle and context identity

Context identity is server + account + session generation + room + artifact digest + permission-grant generation. When any of these change:

- revoke the old port;
- destroy the old iframe document;
- abort pending work;
- reject stale requests and responses;
- only then establish a replacement.

A React key alone is not enough.

### Data, actions and transforms

- Only explicitly granted active-room data crosses the boundary. Plugins cannot enumerate profiles, secrets, other rooms or DMs.
- Automatic namespaced actions (gamepad, calendar) are delegated plugin authority, not proof of a human gesture. The host binds attribution to the actual user, plugin release and room. Human-chat proposals and destructive actions require host confirmation.
- Content transforms change only local rendering, preserve the original composer text and stored history, and fail closed on invalid output.
- `storage:local` stays unsupported until a scoped, consented, bounded API with clear semantics exists.

### Protocol and persistence

- The relay verifies the signed `auth` envelope, membership and recipient authorization.
- Signatures bind routing metadata (module ID/digest, room, event kind, persistence mode, replay identity) and the encrypted-body commitment.
- The server never decrypts plugin content. Durable events replay; ephemeral events are not persisted.
- **Atomic room creation:** room state, the `room_displays` binding and approval validation commit in one SQLite transaction. Do not update memory or broadcast before commit.
  - Add injected-failure tests for rejection, commit failure, retry and restart.
  - No room-only or display-only records may remain.
  - This replaces the current compensation-only rollback.
- **Late members:** follow the per-scope history policy in [README global invariants](./README.md#global-invariants). Under today's transport there is no pre-join module-event history unless explicitly granted. Phases 22?23 finalize this policy on Automerge.
- Creator/admin upgrade proposals need a deterministic migration boundary. New releases require individual consent unless the user explicitly opted into automatic enablement of future verified releases for that plugin. That opt-in never grants new capabilities or expands the authorized data scope; consent remains host-owned and revocable. Coordinate the upgrade UI with [phase 20a](INDEX.md#phase-20a).

### Publication, moderation and operations

- Uploads stay disabled (`MODULE_UPLOADS`) until this phase's release gates pass and the operator policy is approved.
- Staging tests must cover:
  - authenticated signed upload and publisher identity;
  - size limits;
  - pending/approved/revoked states;
  - digest verification;
  - download and document headers;
  - cross-tenant separation.
- Revoked or invalid artifacts never execute. Existing rooms stay pinned to their approved digest. Updates need an explicit user or admin path. Moderator actions fail closed and are auditable.
- Write an operator runbook covering:
  - retention and deletion of pending, revoked and abandoned artifacts;
  - quotas;
  - `MODULE_ADMIN_USER_IDS`;
  - trusted publishers;
  - compromised publisher keys;
  - enable, disable and rollback;
  - incident response and evidence preservation.

### Reproducible builds and CI

- From a clean checkout, rebuild the Text and Tile World document packages and compare digests to `src/modules/bundled-releases.json`. Assets must be bundled, with no remote imports.
- Verify the canonical production path serves both the app and isolated plugin documents from a clean deployment artifact.
- CI must cover client tests, typecheck, lint, Go tests, chatGame test/build, plugin packaging and digest verification, and the production build.

### Out of scope

- WebRTC and camera/microphone ([phase 38](INDEX.md#phase-38));
- server-side plugin execution;
- plugin-driven raw message editing;
- automatic consent;
- cross-document navigation and cross-plugin services (deferred; see [phase 22](INDEX.md#phase-22--deferred-follow-ups-and-conflicts)).

## Verification

#### Plugin/UI/resource

- First-party and arbitrary hostile guest documents have identical sandbox/CSP/broker restrictions. DOM/browser globals exist by design; keys, credentials, parent DOM and unauthorized host capabilities do not.
- Validate exact served headers, parent frame destinations, worker denial, prelude ordering, parser/resource loads, WebRTC suppression feasibility and bootstrap lifecycle in actual supported browsers with synthetic markers/listeners.
- Distinguish user-observed navigation confinement, reproduced request reception, differing old probe configuration and untested cases; do not assert undocumented exfiltration success.
- Long wiki text/game state load is paged/projected within actual byte limits; bounded document/port/dependency/log/chunk queues, iframe resource/host responsiveness checks and explicit exhaustion states. Do not claim VM-style memory/deadline limits.
- Offline/unsynced/unknown-outcome/rebase/recovery states remain visible outside the guest, with draft preservation and no automatic resend.
- Chat reply/edit/delete/vote/unread/pagination features and external-chat modes survive; transforms remain local-only.
- Tile World speech bubbles retain readable theme-aware styling and point to the correct player while moving and at viewport edges, including in light and dark themes.
- Revocation/disposal cancels pending intents and rejects stale results before side effects. Failed guest code does not wipe canonical documents.
- Accessibility, child DOM/editor behavior, host-confirmed sensitive actions and moderation-presence status; no untrusted HTML/scripts or dynamic imports entering the app-origin realm.
- Plugin-host routing/TLS/cookie isolation, no API/SPA fallback on those hosts, CSP on error/redirect paths, artifact/template integrity, revoke/cache behavior and disabled child development reload.

Use existing tooling, first targeted tests, then full relevant suites:

- `npm test -- --run <related test paths>`, then `npm test -- --run`.
- `npx tsc --noEmit`, targeted ESLint, then the canonical `npm run build`.
- From `server-go`: `go test ./internal/server -run '<combined relevant selectors>'`, then `go test ./...`.
- In chatGame: `npm test -- --run`, `npm run typecheck`, `npm run build`.
- Existing isolated Playwright harness for multi-user/real-server/browser scenarios; ordinary platform tests must not silently require MLS assets.
- Protocol/WASM clean builds and vectors only after the chosen dependency/toolchain is approved; install dependencies only after manifest changes or a genuine missing-dependency validation failure.

No release until the open profile/FS/PCS and iframe plaintext-release choices are approved and their gates pass. Neither residual browser risk nor weaker archival crypto is accepted implicitly. Re-evaluate the original plugin release gates for the deliberately changed execution model; retain publication/consent/visibility/atomic-persistence/lifecycle requirements, not their QuickJS-specific implementation mandates. Arbitrary uploads stay disabled pending the agreed checks and review.

- Run the existing isolation probe (`node scripts/check-plugin-isolation.mjs`) as a regression reference. It records that a sandboxed `allow-scripts` frame on Chromium navigated itself to another origin despite CSP.
  - The prelude, CSP and Permissions Policy reduce but do not eliminate this risk.
  - The plaintext-release choice below must account for it.
- Two-user browser tests cover Text and Tile World:
  - lifecycle (replacement, reload, room switch, disable, revoke, account change, artifact change);
  - `externalChat` modes;
  - consent;
  - actions/receipts with attribution and replay deduplication;
  - malformed, gap and decrypt failures;
  - strict signature verification and room/DM checks.

## Open gates

- **Iframe plaintext-release policy (undecided):** (a) accept a documented residual risk and inform users before granting plaintext, or (b) withhold plaintext on unsupported or unvalidated configurations. Neither option implies returning to QuickJS.
- Define the auto-update verification boundary, capability-change behavior, revocation effect on an already running release, and recovery after a failed update. Automatic enablement is limited to verified releases within the existing grant; it does not resolve the plaintext-release gate.
- Exact parent/child CSP, worker denial, standard-header/prelude implementation and supported-browser evidence.

## Completion criteria

1. QuickJS is in `LEGACY/` with a re-implementation plan, and the new developer spec is published.
2. Text and Tile World run as isolated documents over MessageChannel and pass lifecycle, mode, consent, action and revocation browser tests.
3. Room/display creation is atomic and covered by tests.
4. Hostile-frame, CSP, prelude and navigation checks are recorded per supported browser, and the plaintext-release policy is decided.
5. Publication/moderation staging checks, reproducible digests, the CI and the runbook are complete. Uploads stay disabled until all of the above is approved.
