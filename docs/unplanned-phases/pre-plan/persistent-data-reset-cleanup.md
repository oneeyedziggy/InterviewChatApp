# Persistent-data-reset cleanup

Status: Pre-plan; removal work is conditional on a complete client and server persistent-data reset.

Inventory and remove only code proven to exist exclusively to transform or repair obsolete persisted formats. The reset assumption is a release gate, not permission to delete or reset runtime data as part of this phase. Keep current fresh-schema initialization, current persistence behavior, and unrelated compatibility/security handling.

## Evidence-backed candidates

- **Server SQLite migrations:** old primary-key constraint rebuilds and added-column/backfill paths in `SQLiteStore.init`. Keep the fresh schema definition and initialization.
- **Room-organization migration:** keep current category schema/default-category initialization and assignments; remove only conversion of pre-existing legacy room rows.
- **Legacy room names:** remove `#general`/`#cats` state-load normalization only after old server snapshots are excluded.
- **Historical message identity repairs:** review the deterministic synthetic-ID fallbacks in client hydration, plugin projection, activity lookup, and transfer markers. New server-created messages currently receive UUIDs, but retain deterministic identity until every read and projection path proves the current ID contract.
- **Client-local repair:** review the server-membership shorthand repair for malformed values persisted by older builds. Preserve current membership validation, deduplication, and shorthand generation.

The function name `roomNameHashForMigration` is not sufficient evidence for deletion: it participates in active persistence. Legacy authentication rejection, current session/account behavior, and account key transfer are explicitly out of scope.

## Proposed work tracks

1. **Server schema and stored state:** separate fresh-database initialization from old-schema and old-room transformations; replace migration-only fixtures with fresh-schema and current-state tests.
2. **Client-local state and message identity:** prove current writes always carry stable IDs, identify every consumer of synthetic IDs, then remove only old-data repairs. Preserve deterministic deduplication until the invariant is safely retired.
3. **Protocol-specific readers:** audit separately against the approved replacement protocol and its rollout gate. Do not remove active key-transfer, metadata, plugin, or message readers solely because persistent data is reset.

## Gates and verification

- Confirm the deployment procedure resets all relevant server databases and client-persistent stores before removing their readers. This plan does not authorize performing that reset.
- Search all readers/writers and cross-runtime projections for each legacy representation; document any remaining supported input.
- Keep current signed-mutation, identity, persistence, plugin-isolation, server-blindness, and deterministic message-ID invariants unless a separate approved phase retires them.
- Replace migration-only tests with tests for fresh initialization and current-format round trips. Run focused Go and client suites under the repository's normal platform constraints.
- Do not remove application code until a specific cleanup task is approved and its reset gate and test evidence are established.

Related: [contract compatibility and maintainability](../contract-compatibility-and-maintainability.md), [Phase 21](../../planned-phases/INDEX.md#phase-21), and the [MLS implementation status](../../planned-phases/INDEX.md#mls-status).
