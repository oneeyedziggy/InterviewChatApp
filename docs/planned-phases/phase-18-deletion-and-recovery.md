# Phase 18: Deletion and recovery

## Prerequisites

Build on [ownership](./phase-12b-ownership-transfers.md), [permissions](./phase-13a-capability-foundation.md), [private rooms](./phase-16b-private-room-release.md), and [temporary access](./phase-17-temporary-owner-access.md). UI work uses the primitives and menu placement from [phase 10](./phase-10-accessible-primitives.md) and [phase 11](./phase-11-workspace-and-menu-organization.md). Logical deletion and purge are data-lifecycle operations; they are not cryptographic erasure or CRDT history redaction.

## Lifecycle

- Enforce separate permissions for deleting own messages, moderating others' messages, room deletion/restoration, and server deletion/restoration. Moderation does not authorize impersonated edits.
- Logical deletion immediately blocks normal discovery, access, subscriptions and mutation; retain only minimal metadata for authorized recovery. Server deletion requires explicit confirmation, invalidates active tenants/sessions and invitations, and retains only a controlled recovery path.
- Allow authorized restoration before purge. Restore prior ACL/ownership rather than public defaults; independently deleted descendants remain deleted.
- Persist deletion and purge deadlines with a configurable server-level retention; seven days is the default earliest purge deadline. Freeze `deletedAt`/`purgeAt` at deletion, so later settings changes do not move existing deadlines. Decide safe bounds and deleted-server recovery authentication before implementation.
- Persist purge scheduling, recover overdue work on restart, and resolve restore/purge races transactionally. Registry tombstones prevent unknown/deleted IDs from lazy tenant recreation. Keep message tombstones/IDs sufficient to avoid replay resurrection.
- If an Automerge document cannot be safely purged without a verified clean baseline and none is available at the deadline, keep the deleted content hidden, report the overdue purge, and retain recovery until an actual safe purge. Do not destroy unrelated collaborative work or claim ordinary serialization erased history. Track the exact affected artifacts; local copies and independent backups remain outside server purge.
- Purge only exact tracked tenant resources, never application code, host directories, other tenants, or broad roots. Explain that local copies, downloads, and independent backups cannot be erased.

## Deletion UI (absorbed from the old design-system plan, 1E)

- Server deletion belongs only to its persisted owner(s); ordinary-room deletion belongs to its creator or a server owner (subject to phase 13 capabilities). Reject default-room and DM deletion.
- Signed, replay-protected, permission-checked operations, with matching UI capability signals. Hiding an action is not authorization.
- Confirm target and scope. Require deliberate server-name confirmation on the client without sending plaintext labels unnecessarily. Explain that deletion cannot erase other users' exports/screenshots or retained backups.
- Coordinate active tenant/socket shutdown, in-flight writes, registry/store consistency and reconnect behavior. Do not delete a SQLite file while it is open.
- Reconcile current room/server, cached memberships, unread state, drafts and metadata on all connected clients after acknowledged deletion. Never synthesize fallback room IDs.
- Keep Hide room, Leave server and Delete distinct in the UI ([menu organization](./phase-11-workspace-and-menu-organization.md)). Owning files: `server-go/internal/server/http.go`, `server_registry.go`, `socket_handlers_rooms.go`, `store.go`, `sqlite_store.go` (or its phase 07 successors), and dependent client signed-mutation handlers.

## Verification

Use isolated disposable server/database fixtures for logical deletion, access denial, restoration, frozen/default deadlines, overdue restart purge, tombstones, invitation invalidation, races and exact-tenant cleanup. Never reset user runtime data. Test role-specific own/moderator/room/server decisions and persistence failures. Run narrow Go/client suites then affected full suites and end-to-end flows. Update docs; remove phase-obsolete code only after migrating callers and confirming compatibility, preserving unrelated changes.
