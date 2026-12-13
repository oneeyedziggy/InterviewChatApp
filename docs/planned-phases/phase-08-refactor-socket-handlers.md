# Phase 08: Socket handler infrastructure

## Outcome and boundaries

Reduce [socket_handlers.go](../../server-go/internal/server/socket_handlers.go) from its 1,090-line planning baseline to fewer than 800 lines; every new file must also be below 800. Preserve handler registration and shared server behavior. Follow the [shared workflow and completion gate](./phase-03-refactor-gpg.md#shared-rules-for-phases-0308) after [Phase 07](./phase-07-refactor-sqlite-store.md).

## Implementation

1. Re-search existing authentication, room, message, category and snapshot helpers, **including all prior phase outputs**. Inspect [socket authentication](../../server-go/internal/server/auth_socket.go), existing `socket_handlers_*` responsibilities and the phase 07 store boundaries before creating a new helper.
2. Candidate same-package extractions are signed-envelope/canonicalization helpers, payload parsing, room/DM visibility helpers and state snapshots. Prefer existing ownership when semantics match; do not create a catch-all helper file or enlarge an existing destination beyond a sensible boundary.
3. Keep `SetupSocketHandlers` and its registrations unchanged in behavior. Move related definitions with their helpers, respecting package-level consumers, lock expectations and constant ownership.
4. Do not merge v1/v2 authentication paths, change signed claims, adjust authorization, or alter replay behavior under the guise of reuse. Recheck overlap and caller compatibility after the moves.
5. Follow Go conventions. Prefer modern supported JS/TS only for necessary directly dependent client edits, not unrelated syntax changes. Remove imports and code made unused by this phase after checking all consumers.

## Preserve

- Exact client-compatible canonical signing bytes, normalization and claim digests, detached verification, timestamp/replay checks and failure outcomes.
- Authoritative room IDs, DM participant/visibility logic, room-name ciphertext metadata and access boundaries.
- Snapshot locking and copying semantics, message pagination/join-time filtering, connected-user ordering, session authorization and debounced leave behavior.
- Existing handler registration order, server signatures and feature gates, including optional MLS behavior in shared infrastructure.

## End-loaded verification

Inspect nearby tests early; add focused characterization only where moved behavior lacks protection. Batch most testing and fix iterations after extraction and phase-caused unused-code cleanup.

Run `TestBuildSignedRequestInputMatchesClientVector` from the [cross-client vector test](../../server-go/internal/server/socket_auth_vector_test.go), signed-mutation integration/failure tests, and affected DM/room, pagination, session/disconnect and category tests together. Verify visibility and signing behavior, not only compilation. Format and run relevant Go checks, then **all client, all Go, and the complete E2E suite**. Iterate and rerun affected checks until passing.

## Acceptance

All required suites/checks pass on the final implementation; failed, skipped or unavailable suites block completion. Original and every new file are below 800 formatted physical lines. No duplicate helpers, authentication/visibility changes or phase-caused unused code remain. Record final results, reuse decisions and sizes, then review the six phases' outputs for threshold compliance and shared-utility duplication without introducing unrelated work.
