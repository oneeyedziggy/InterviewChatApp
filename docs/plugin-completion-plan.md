# Plugin Architecture Completion Plan

Status as of 2026-11-16: the core plugin architecture, Text display migration, and client-side Tile World integration are implemented and have focused passing tests. This plan tracks remaining correctness, security, release, and operational work. It does not treat the experimental MLS wrapper as a prerequisite for the existing plugin-event encryption path.

## Current Baseline

- Guest code runs in a bounded QuickJS/WASM runtime; the passive iframe renders host-owned UI and does not execute plugin code.
- Manifests, gzip artifacts, digest pinning, render-tree validation, signed publication/moderation routes, per-room consent, and encrypted module-event transport are implemented.
- Text and Tile World are app-pinned built-ins. Text history uses the host's authorized message projection; the composer and security controls remain outside the frame.
- chatGame is a client-side plugin simulation with deterministic terrain and a standalone test/build path; it has no active server simulation path.
- The two-user Tile World browser test passes with existing MLS assets; client, Go, and chatGame checks have passed. A fresh MLS/WASM build was not verified.
- Uploads are operator-disabled by default. `storage:local` is reserved in the manifest vocabulary but is not exposed by the runtime.

## P0: Resolve Data and Persistence Semantics

### Late membership and encrypted event history

Decide the supported behavior when a user joins a room after durable module events already exist. The server stores ciphertext and cannot grant access by itself; a new member currently may not have the decryption keys for old events.

- Define whether history is intentionally unavailable to late joiners, or whether existing authorized clients re-encrypt/backfill it for them through the established E2EE mechanisms.
- Define the behavior for removals, re-invites, key rotation, and clients that were offline during membership changes.
- Keep server authorization and membership checks authoritative, and never expose plaintext module payloads to Go or the event store.
- Add two- and three-user browser/integration coverage proving which events each client can send, fetch, replay, and decrypt before and after each membership change.

### Make room creation and display binding atomic

A compensating rollback now removes a newly created room when display binding fails, and a regression test covers an unapproved plugin. This is not fully atomic: if the rollback persistence call itself fails, an unannounced room can remain persisted.

- Prefer a single SQLite transaction for room state and `room_displays` binding, with approval validation performed in that transaction.
- Keep in-memory state consistent with the transaction result; do not broadcast a room until both records are committed.
- Add injected-failure tests for binding rejection, initial persistence failure, rollback/commit failure, retry, and server restart. Verify there is no room-only or display-only record.

## P1: Complete Integration and Security Verification

### Exercise the complete plugin lifecycle

Extend browser coverage beyond the current built-in happy paths.

- Verify Text default selection and legacy-room behavior, display replacement/reload, room switching, and complete runtime disposal on disable, revocation, account/session change, and artifact change.
- Verify all `externalChat` modes (`visible`, `collapsible`, `hidden`), including host-owned controls, persisted accordion preference, and no duplicate Text history.
- Verify per-user/per-room consent, disable/re-enable, plugin-list controls, release digest pinning, first-party badges, and that badges never imply permission or security guarantees.
- Verify content transforms change only local rendering, preserve original composer text and stored history, and fail closed on invalid output.
- Verify event actions and receipts across both clients: sender attribution, permissions, ciphertext-only transport, replay ordering/deduplication, ephemeral non-persistence, revocation, queue limits, and malformed/gap/decryption failures.
- Preserve strict server-signature verification and existing room/DM visibility checks in all scenarios.

### Review the sandbox and resource bounds before uploads

The QuickJS design is the approved boundary, but implementation limits are not an independent security audit.

- Test hostile and malformed guest outputs, VM exceptions, interrupt/time limits, heap/stack limits, payload/tree caps, stale asynchronous work, disposal, and restart/revocation paths in Chromium.
- Verify guest execution cannot access browser/host globals, perform network or device actions, navigate, load resources, or invoke host actions without a trusted user gesture where required.
- Verify host link mediation, URL policy, no-referrer/no-opener behavior, CSP and iframe sandbox attributes in supported browsers.
- Document residual CPU-preemption and VM-security risks; obtain a focused security review before enabling arbitrary publisher uploads.

## P1: Release and Operations

### Artifact publication and moderation

- Keep uploads disabled until operator policy, moderation ownership, quotas, and incident handling are configured for the deployment.
- In a staging deployment, verify authenticated signed upload, publisher identity, size limits, pending/approved/revoked behavior, digest verification, download headers, and cross-tenant separation.
- Confirm revoked or unavailable artifacts never execute, existing rooms remain pinned to their original digest, and updates require an explicit user/admin path.
- Define retention/deletion policy for pending, revoked, and abandoned artifacts; keep uploaded code separate from private room content.
- Add an operator runbook for enabling `MODULE_UPLOADS`, configuring `MODULE_ADMIN_USER_IDS` and trusted publishers, moderation, rollback, and incident response.

### Reproducible packaging and builds

- From a clean checkout/build directory, rebuild Text and Tile World packages; compare the resulting manifest digests to `src/modules/bundled-releases.json` and confirm all required assets are bundled or generated without remote imports.
- Run the canonical production build path, not only direct Rsbuild, and confirm the Go SPA fallback serves the generated client output in a clean deployment artifact.
- Add CI coverage for root tests, typecheck, lint, Go tests, chatGame tests/build, plugin packaging/digest verification, and the production client build.
- Run dependency/security audits, triage findings by runtime exposure, and document accepted exceptions.

### Keep MLS status explicit

The MLS wrapper documentation says it is incomplete and is not used for application messages. Plugin module events currently use the existing E2EE/authenticated transport and must not be described as MLS-backed.

- Verify whether the standard app build can succeed from a clean environment without relying silently on stale generated MLS assets.
- Track completing/reviewing MLS integration as a separate project, or clearly decouple it from plugin release requirements. Do not claim production MLS messaging until group authorization, delivery, membership changes, persistence, and browser integration are completed and reviewed.
- For any test that deliberately reuses generated MLS assets, keep the test-only mode explicit and report that a fresh wrapper build was not verified.

## P2: Contract and Scope Cleanup

- Keep `docs/plugin-developer-spec.md`, `docs/room-module-spec-v1.md`, schemas, runtime behavior, and README aligned; mark requirements implemented, deferred, or unsupported rather than allowing a target spec to read as current behavior.
- State clearly that `storage:local` is not available until a scoped, consented, bounded storage API and its lifecycle/clear semantics are implemented and tested.
- Keep WebRTC, camera/microphone access, server-side plugin execution, plugin-driven raw message editing, and automatic consent outside this release.
- Document the old iframe-only isolation probe as a regression reference; do not re-enable browser-JS execution in an iframe.

## Completion Criteria

Call the plugin architecture release-ready only when:

1. Late-joiner/history semantics and room/display persistence have explicit, tested outcomes.
2. Built-in Text and Tile World lifecycle, transforms, chat modes, consent, actions, replay, and revocation pass focused unit and real-browser tests.
3. The sandbox review and staging publication/moderation checks pass without weakening E2EE, signed authorization, or fail-closed signature verification.
4. Built-in artifact digests reproduce from a clean build and the canonical production/deployment path is verified.
5. Operators have a documented, deliberate upload-enablement and rollback procedure; uploads remain disabled until that procedure is approved.
6. MLS capabilities and limitations are accurately described as a separate, incomplete track unless its own release criteria are met.
