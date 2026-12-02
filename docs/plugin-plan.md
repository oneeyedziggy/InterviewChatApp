# Plugin Implementation and Release Plan

Status: 2026-12-01

This document describes the implemented plugin baseline, unresolved correctness and security work, and the criteria that must be met before arbitrary plugins can be enabled. It is intentionally separate from Automerge/MLS plans: plugin module events use the existing end-to-end encrypted application transport, not a completed MLS implementation.

## 1. Current Implementation

### Execution and rendering

- Guest code executes in a bounded QuickJS/WASM runtime.
- Execution limits include source and I/O limits, heap and stack limits, bounded async work, and interrupt/deadline handling.
- The runtime returns a strict data-only render tree rather than executable browser code.
- The render contract accepts only approved text, layout, control, link, geometry, bitmap, and thread forms and rejects unknown fields and oversized output.
- The browser iframe is passive and script-disabled.
- The host synchronizes approved styles and mediates user-activated links through the trusted frame implementation.
- Text and Tile World are app-pinned built-in plugins.
- Uploaded plugins are disabled by operator configuration.

### Product integration

- Manifests, gzip artifact handling, digest pinning, and runtime render validation are implemented.
- Signed publication and moderation routes exist.
- Per-room display binding, per-room consent, plugin preferences, transforms, and external-chat integration are implemented.
- Text history is projected by the host's authorized message path.
- chatGame is a client-side Tile World simulation; it has deterministic terrain and standalone tests/build support but no server-side simulation path.
- `storage:local` remains reserved in manifest vocabulary and is not implemented as a runtime capability.

### Security and transport

- Module events use ciphertext-only server transport.
- Client and server enforce room and direct-message visibility.
- Signed WebSocket mutation envelopes preserve canonical signing and detached server verification.
- The server-signature allowlist includes module-event delivery, and a regression test covers signing behavior.
- Strict client/server signature verification remains fail-closed.
- A room/display persistence regression was added. Room creation now compensates with rollback when display binding fails, although rollback itself is not atomic.

### Validation completed

The following have passed:

- Two-user Tile World browser walkthrough with host dispatch observed on both clients.
- Root Vitest suite discovery: 48 test files passed.
- chatGame: 2 test files and 7 tests passed.
- Go server and WebSocket suites, including DM visibility and wrong-signing-key tests.
- Client typecheck, lint, and direct Rsbuild production build.
- Room/display binding rollback regression test.

MLS, where used in browser tests, came from existing generated assets. No fresh Cargo/Wasm build was verified, and plugin events must not be described as MLS-backed.

## 2. Remaining Work

### P0: Data and Persistence Semantics

#### 2.1 Decide and implement late-member module-event behavior

The server stores encrypted module-event ciphertext and cannot grant decryption access. A member who joins after events exist may not possess the required decryption keys.

Required outcomes:

- Define whether history is unavailable to late joiners or is re-encrypted/backfilled by authorized existing clients.
- Define remove/revoke/re-invite behavior and key rotation expectations.
- Define behavior for clients that were offline during membership changes.
- Preserve server authorization and room/DM participant checks.
- Never expose plaintext module-event payloads to the server or event store.
- Add two-user and three-user browser/integration coverage for send, fetch, replay, and decrypt behavior before and after membership changes.

#### 2.2 Make room creation and display binding atomic

Compensating rollback is no longer sufficient as the persistence boundary.

Required implementation:

- Perform room state and `room_displays` binding in one SQLite transaction.
- Validate plugin approval inside or as part of the same authoritative operation.
- Update in-memory state only after the transaction commits.
- Do not broadcast room creation until room and display records are committed.
- Add injected-failure tests for approval rejection, transaction/commit failure, initial persistence failure, rollback failure, retry, and server restart.
- Verify that room-only and display-only partial records cannot remain after each failure mode.

### P1: Lifecycle and Security Coverage

#### 2.3 Complete plugin lifecycle browser coverage

Extend tests beyond built-in happy paths.

Required coverage:

- Text default selection and legacy-room behavior.
- Display replacement, reload, room switching, disable, revoke, account/session change, and artifact change.
- Complete runtime disposal on disable and revocation.
- `visible`, `collapsible`, and `hidden` external chat modes.
- Host-owned chat controls and persisted accordion preference.
- Per-user/per-room consent and re-enable behavior.
- Plugin-list controls, digest pinning, and first-party badges.
- Badge meaning must remain explicitly separate from permission or security guarantees.
- Transform behavior: local rendering changes only, original composer text remains unchanged, and invalid output fails closed.
- Event actions and receipts across multiple clients:
  - sender attribution;
  - permission enforcement;
  - ciphertext-only server transport;
  - replay ordering and deduplication;
  - ephemeral non-persistence;
  - revocation and queue limits;
  - malformed events, gaps, and decryption failures.
- Strict signature verification and room/DM participant checks in every scenario.

#### 2.4 Review sandbox and resource boundaries

QuickJS is the execution boundary, but implementation limits are not an independent security audit.

Required verification:

- Hostile guest output and malformed render trees.
- VM exceptions, interrupt and time limits, heap and stack limits, payload/tree caps, stale async work, disposal, restart, and revocation.
- Verify guest code cannot access browser or host globals.
- Verify guest code cannot use network, device, navigation, resource loading, or host actions without a required trusted user gesture.
- Verify host link mediation, URL policy, referrer/opener behavior, CSP, and iframe sandbox attributes in all supported browsers.
- Test navigation and nested-frame behavior without relying only on CSP promises.
- Document residual CPU preemption and VM security risks.
- Obtain a focused security review before enabling arbitrary publisher uploads.

### P1: Release and Operations

#### 2.5 Complete signed publication and moderation staging tests

Before enabling uploads:

- Verify authenticated signed upload and publisher identity.
- Verify size limits, pending/approved/revoked states, digest verification, download headers, and cross-tenant separation.
- Verify revoked or unavailable artifacts never execute.
- Verify existing rooms remain pinned to their original approved digest.
- Require an explicit user or administrator path for updates.
- Verify that moderator actions fail closed and produce auditable state.

#### 2.6 Define artifact lifecycle and incident procedures

- Define retention and deletion for pending, revoked, and abandoned artifacts.
- Keep uploaded code separate from private room content.
- Define operator ownership, quotas, moderation authority, and incident handling.
- Configure `MODULE_UPLOADS` and `MODULE_ADMIN_USER_IDS` deliberately.
- Define trusted-publisher policy and the consequences of a compromised publisher key.
- Define enable, disable, rollback, revocation, and evidence-preservation procedures.
- Add an operator runbook covering each release and incident action.

#### 2.7 Reproduce artifact builds and verify pinned digests

From a clean checkout and clean build directory:

- Rebuild Text and Tile World packages.
- Compare manifest digests to `src/modules/bundled-releases.json`.
- Confirm every required asset is bundled or generated without remote imports.
- Run the canonical production build path, not only direct package builds.
- Confirm the Go SPA fallback serves generated client output in a clean deployment artifact.
- Add CI coverage for client tests, typecheck, lint, Go tests, chatGame tests/build, plugin packaging/digest verification, and production build.
- Run dependency and security audits and document accepted findings only when runtime exposure is understood.

### P1: MLS Track

MLS remains separate from plugin release readiness.

- Verify whether the standard application build succeeds from a clean environment without silently relying on stale generated MLS assets.
- Rebuild the MLS wrapper if it is required for tests or future integration.
- Reassess plugin module events as MLS-backed only after group authorization, delivery, membership changes, persistence, browser integration, and a focused security review are complete.
- Keep test-only reuse of existing MLS assets explicit.
- Do not claim production MLS messaging until the separate release criteria are met.

### P2: Contract and Scope Cleanup

- Align plugin developer documentation, schemas, runtime behavior, and README text.
- Mark implemented, deferred, unsupported, and experimental requirements explicitly.
- Keep `storage:local` unsupported until a scoped, consented, bounded storage API and clear lifecycle semantics exist.
- Keep WebRTC, camera/microphone access, server-side plugin execution, plugin-driven raw message editing, and automatic consent outside this release.
- Preserve the old iframe-only isolation probe only as a regression/sandbox reference.
- Do not re-enable arbitrary browser-JS execution inside the plugin iframe.

## 3. Completion Criteria

The plugin architecture is release-ready only when all of the following are true:

1. Late-joiner history and key semantics are explicit and covered by integration tests.
2. Room creation and display binding use tested atomic persistence semantics.
3. Text and Tile World lifecycle, transforms, chat modes, consent, actions, replay, and revocation pass focused and real-browser tests.
4. Hostile sandbox and supported-browser checks pass without weakening E2EE or fail-closed signature verification.
5. Staging publication and moderation tests cover signing, identity, approval, revocation, digests, tenant separation, and artifact downloads.
6. Built-in artifact digests reproduce from a clean build.
7. The canonical production/deployment path is verified in a clean artifact.
8. Upload enablement, rollback, retention, incident response, and operator ownership are documented and approved.
9. Uploads remain disabled until the release gates above are complete.
10. MLS limitations are accurately documented and MLS is not claimed to support plugin events until separately reviewed and completed.
