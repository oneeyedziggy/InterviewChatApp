# Phase 25: Encrypted transport and persistence

**Prerequisite:** [Phase 24](./phase-24-reactions-contract.md). Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate). Keep user-facing reactions gated until synchronization and UI are ready.

## Implement

- Compare the existing [client event implementation](../../src/modules/moduleEvents.ts), [ordered receiver](../../src/modules/moduleTransport.ts), [event HTTP handler](../../server-go/internal/server/plugin_events_http.go) and [event store](../../server-go/internal/server/plugin_events.go) with an app-owned reaction stream. Record the choice and why its display/digest binding, recipient filtering, rate limits, storage quotas, pagination and replay model meet reaction requirements; extend or extract only genuinely shared primitives.
- Persist a versioned opaque ciphertext and necessary existing opaque identifiers. Sign requests using repository authentication and verify detached recipient signatures; bind actor, server, authoritative room ID, encrypted target, payload and operation identity. Never send plaintext names, emoji, message target or reactor lists. Reuse an operation ID and identical ciphertext for an uncertain retry; reject a conflicting reuse.
- Authorize every mutation, fetch and broadcast using the authenticated actor and current room/DM visibility. Scope event delivery and history to eligible recipients. A relay that cannot read the target cannot validate target existence or per-message visibility: document this limitation, require recipients to check local message/scope visibility before projection, and do not claim perfect server enforcement.
- Commit before acknowledging or broadcasting; provide monotonic room ordering and paginated catch-up, reconnect recovery and bounded resource usage. Handle gap repair, storage/quota errors and partial delivery explicitly. Snapshot under lock, release it before persistence I/O and avoid stale snapshot overwrites. Preserve strict server-signature verification.
- Specify recipient set and key-wrap behavior for online/offline users, blocks, missing keys and later membership changes. An event a recipient cannot decrypt must not strand the ordered stream or be falsely treated as an empty reaction set. Do not silently include new readers in old ciphertext or weaken existing history access; surface key/history limitations and recovery.

## Tests and cleanup

Use isolated SQLite and signed clients to test append/restart, ordered pagination, duplicate retry and conflicting operation, concurrent events, persistence failure, malformed/oversize payloads, strict signatures, account/room isolation, unauthorized room/DM fetch/send/broadcast, offline catch-up and missing keys. Inspect wire and database fixtures for plaintext names, emoji and message-target sentinels. Prove no success or broadcast precedes commit.

Remove phase-obsolete adapters/imports only after checking consumers. Run targeted Go store/handler and client transport tests, then affected suites. **Done:** encrypted history, authorized delivery, retry and failure semantics are verifiable without a plaintext fallback; unresolved history limits are visible.
