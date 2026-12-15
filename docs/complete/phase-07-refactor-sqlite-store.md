# Phase 07: SQLite store

## Outcome and boundaries

Reduce [sqlite_store.go](../../server-go/internal/server/sqlite_store.go) from its 1,806-line planning baseline to fewer than 800 lines, with every new file also below 800. Keep the same store contract, schema and persistence semantics. Follow the [shared workflow and completion gate](../planned-phases/INDEX.md#phase-03--shared-rules-for-phases-0308) after [Phase 06](../planned-phases/INDEX.md#phase-06).

## Implementation

1. Re-search the current store package **including any helpers introduced by earlier phases**. Inspect [store contract](../../server-go/internal/server/store.go), [category store](../../server-go/internal/server/category_store.go), username/MLS/plugin stores and persistence metrics before extracting shared SQL or serialization helpers.
2. Prefer same-package files with cohesive responsibilities: schema/migrations, incremental/full saves, loading, and invite/access-grant persistence. Keep `SQLiteStore` ownership and public methods unchanged; no new storage abstraction or interface is required solely for file size.
3. Preserve the schema and migration bodies and initialization order during movement. The full-save implementation spans roughly 500 lines, so budget imports and adjacent methods before grouping it; divide only meaningful internal responsibilities if necessary. Keep each destination under the limit.
4. Retain single transaction/lock ownership and existing error context. Reuse serialization helpers without changing nil/null, JSON or pointer semantics; do not normalize SQL behavior opportunistically.
5. Follow existing Go idioms. Modern JS/TS preferences apply only if directly dependent JS/TS changes are necessary, not as a reason to expand scope. Remove imports/helpers/files made unused by this phase after checking their consumers.

## Preserve

- Schema text, historical migrations and migration ordering, indexes/triggers, foreign keys, rollback and error behavior.
- Store lock boundaries, counters/timing, connection ownership, deterministic legacy IDs, message history and stable room/user ordering.
- Category membership, default assignment, stale snapshot rejection and explicit room-removal/pruning semantics, including current uncommitted category work.
- Snapshot state under the server lock and release it before persistence I/O. Use disposable test databases only, never runtime SQLite files.

## End-loaded verification

Inspect existing migration, incremental-save, category and metrics tests early; add characterization only for an uncovered moved boundary. Batch most testing and iteration after extraction and unused-code cleanup.

Run focused store/migration/reopen, full/incremental save, category concurrency/rollback and persistence-metrics selectors together. Verify old/new databases, repeated initialization, encrypted message round-trips and unchanged category assignments/pruning. Format Go files and run relevant Go checks, then **all client, all Go, and the complete E2E suite**, even though this is a Go phase. Iterate until passing.

## Acceptance

All required suites/checks pass on the final implementation; failing or unavailable suites block completion. Original and every new file are below 800 formatted physical lines. No schema/protocol changes, runtime database edits, duplicate helpers or phase-caused unused code remain. Record reuse decisions, results and sizes before [Phase 08](../planned-phases/INDEX.md#phase-08).

## Implementation record

The store keeps its schema, migrations, initialization, connection and shared
serialization helpers. Existing save, load, and invite/access-grant methods
were moved intact to same-package files; their formatted declarations were
compared against the pre-extraction source. Existing category, username, MLS,
plugin and persistence-metrics mechanisms remain in use.

Physical lines: `sqlite_store.go` 577, save 683, load 399, invites 186,
incremental-store tests 124.

Validation:

- Focused migration, save/load, category, invite, grant and persistence tests
  passed. Added a disposable-database test for rollback and reopening after a
  duplicate incremental message.
- Full Go suite and `go vet ./...` passed. Full client suite passed 633 tests.
- The complete WSL E2E suite passed all 19 tests with a fresh MLS Wasm build
  and Linux server binaries; Windows `server.exe` was not launched.
