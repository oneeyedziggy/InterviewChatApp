# Phase 1b: Category mutations and synchronization

## Prerequisite and outcome

Build on [Phase 1a](./%5BCOMPLETE%5D%20phase-01a-category-contract-and-persistence.md): enable authenticated members to create categories and move regular rooms, and let room creation target a category. Keep the existing UI usable until [Phase 1c](./%5BCOMPLETE%5D%20phase-01c-category-management-ui.md) supplies explicit controls.

## Implementation

- Add signed category-create and room-move operations. Bind all relevant IDs, revision, and encrypted label metadata to canonical signed claims; verify detached client signatures and preserve fail-closed server-signature verification.
- Continue to allow current authenticated members to create rooms and categories or move rooms. Do not add a separate category permission. A category is organizational only: it neither grants room access nor changes message storage, membership, encryption recipients, or DM behavior.
- Return server-assigned category IDs. For user-driven regular-room creation, eventually require an explicit existing category ID; support the existing client through the transition until Phase 1c lands. A newly created category must be acknowledged before creating a room in it. A duplicate-room request must not move the existing room.
- Maintain a valid default-category reference and let default-room bootstrap use it automatically. Never synthesize server room IDs client-side.
- Persist assignment and room creation atomically. Serialize organization writes, reject stale revisions/invalid IDs, and return explicit validation, authorization, conflict, and persistence errors. Snapshot while locked, perform I/O outside the server lock, and publish authoritative updates only after durable commit.
- Send category state on initial data, mutation success, and reconnect; reconcile without switching the current room, resetting unread counts, or recreating message state. Organization-only events must not reuse new-room auto-selection behavior.
- Encrypt user-defined labels using the existing directory encryption and key-refresh mechanisms. Refresh for newly joined users using existing recipient/trust rules; do not put custom label plaintext in persisted or wire state. Built-in labels may be localized client-side.
- Remove code made obsolete by this phase after migrating its callers and confirming it is no longer needed for compatibility; preserve unrelated changes.

## Integration and validation

Coordinate `socket_handlers_rooms.go`, `socket_handlers_identity.go`, the store layer, signed outbound mutations, initial-data/new-room/identity-refresh handlers, and identity directory utilities. Add focused tests for tampering, duplicate/race handling, stale revisions, migration/bootstrap, persistence rollback, encrypted-label recipient refresh, reconnect, and two-client synchronization. Run narrow Go/client suites before wider affected suites. Do not add rename, delete, ordering controls, or role management here.
