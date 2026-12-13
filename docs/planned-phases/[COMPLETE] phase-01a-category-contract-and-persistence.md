# Phase 1a: Category contract and persistence

## Outcome and boundaries

Introduce durable, server-owned category organization without changing the existing socket protocol or UI. Each regular room belongs to exactly one category; DMs are excluded. Existing room creation, message storage, DM checks, and delivery continue to work until [Phase 1b](./%5BCOMPLETE%5D%20phase-01b-category-mutations-and-sync.md) adds explicit category selection and mutations.

All authenticated members remain eligible to create rooms and, in later chunks, manage categories. Do not introduce a standalone `manageCategories` flag or role framework.

## Contract

- Define typed server-assigned stable category IDs, category ordering, room-to-category membership, canonical room order, a default category ID, and an organization revision for later concurrency control.
- Represent user-defined labels only as encrypted directory metadata. Never persist custom label plaintext. The default Rooms label may be client-localized, not a stored plaintext custom label.
- Additive persistence must support loading complete authoritative state, including empty categories, without changing room IDs, messages, ciphertext recipients, or access semantics.
- Create one default category per server/tenant; backfill only unassigned regular rooms in their prior `room_order`, retaining existing tie-breaking order. Determine DMs using existing canonical room logic, including legacy representations; do not infer from arbitrary room-name prefixes.
- Repeated initialization and migration must preserve assigned categories, canonical ordering, IDs, revisions, and ciphertexts. A missing or corrupt default or invalid assignment should produce an explicit error rather than silently overwrite data.
- Until Phase 1b supplies an explicit selection, rooms created by existing paths must be assigned to the default category atomically; DMs must remain unassigned. This compatibility behavior is not the eventual user-facing preselection.

## Implementation

1. Review the current `StateStore` contract, `SQLiteStore.init` and migrations, `SaveWithIdentity`, `SaveMessage`, room creation/bootstrap, and DM classification before choosing the minimal additive representation. Adapt existing store test doubles if the interface changes.
2. Introduce transactional, idempotent migration and typed organization reads/store operations with explicit errors. Account for legacy migrations that rebuild `rooms`, foreign keys, empty databases, and separate tenant databases.
3. Ensure full-state and incremental room saves preserve organization and encrypted metadata. `SaveWithIdentity` prunes room rows and rewrites `room_order`; prevent stale saves, cascades, and existing upserts from overwriting category membership/order. Keep room deletion/pruning semantics intact.
4. Ensure existing creation and default bootstrap remain usable before Phase 1b; assign regular rooms in the same commit that creates them, without assigning DMs or altering duplicate-room behavior.
5. Keep snapshots under the server lock and I/O outside it; serialize relevant writes so no uncommitted organization becomes authoritative. Surface storage and migration failures.
6. Remove code made obsolete by this phase after migrating dependent callers and verifying it is no longer needed for compatibility. Preserve unrelated worktree changes and required legacy migrations.

## Focused verification

- Use disposable SQLite fixtures for old schema, empty/new server, regular rooms mixed with DMs, and populated messages. Check migration order, single default category, stable IDs, and repeat/restart idempotence.
- Check exclusive membership and DM exclusion, existing room creation and incremental insertion after migration, encrypted metadata round-trip, and no custom label plaintext.
- Check `SaveWithIdentity` and `SaveMessage` cannot erase or move existing category data, including stale snapshots, rollback/failure, empty categories, and room pruning.
- Run the smallest combined Go test selectors first; then `go test ./...` from `server-go` when available. Document existing failures and avoid runtime databases.

Phase 1a does not add category UI, category mutation endpoints, user-facing sorting, or permissions. [Phase 1b](./%5BCOMPLETE%5D%20phase-01b-category-mutations-and-sync.md) implements explicit selection, signed operations, and encrypted-label synchronization.
