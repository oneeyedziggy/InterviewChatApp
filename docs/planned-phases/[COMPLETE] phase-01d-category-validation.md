# Phase 1d: Initial category validation

## Prerequisite

Validate the integrated results of [Phase 1a](./%5BCOMPLETE%5D%20phase-01a-category-contract-and-persistence.md), [Phase 1b](./%5BCOMPLETE%5D%20phase-01b-category-mutations-and-sync.md), and [Phase 1c](./%5BCOMPLETE%5D%20phase-01c-category-management-ui.md) before advanced category work.

## Verification

- Migrate old SQLite fixtures, reopen them, and confirm stable IDs, default assignment, regular-room ordering, DM exclusion, and unchanged messages. Exercise fresh creation after migration, repeated migration, failed writes, and full/incremental saves.
- Verify canonical signed claims and tamper rejection, invalid IDs, stale/concurrent changes, duplicate-room behavior, explicit creation selection, default-room bootstrap, and authoritative reconciliation.
- Verify encrypted labels contain no custom plaintext in stored/wire state, including key refresh for a newly joined user. Preserve strict incoming server-signature checks.
- Verify room move/create flows, empty categories, mobile and keyboard operation, unread/active-room/message preservation, and existing DM behavior.
- Run a two-client browser flow against disposable server data: create a category, create and move rooms, observe synchronization, and reconnect/reload. Never reset runtime data or restart an already shared service.
- Run narrow Go/client tests first, then affected suites, TypeScript checking, changed-file ESLint, and client build where available. Record failures accurately.
- Remove only code made obsolete by this phase after migrating callers and confirming it is no longer needed for compatibility. Preserve unrelated changes.

Update current user documentation and `server-go/README.md` for current category behavior, migration, encrypted labels, and protocol expectations. [Phase 1e](./%5BCOMPLETE%5D%20phase-01e-advanced-category-management.md) must add its own tests and documentation; this plan does not claim to validate features not yet implemented.
