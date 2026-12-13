# Phase 1e: Advanced category management

## Prerequisite

After [Phase 1d](./%5BCOMPLETE%5D%20phase-01d-category-validation.md), extend the shared category organization while all current authenticated members remain able to manage it. Category access rules are not introduced here.

## Shared management

- Add signed rename/delete operations and category/room shared ordering, with revision validation, durable atomic commits, explicit errors, and authoritative updates. Encrypt custom label changes with existing recipient refresh.
- Deleting a category requires a distinct destination and atomically moves rooms in their previous canonical order, appending to the destination; never delete rooms or messages. If the default is deleted, atomically update its reference.
- Supply a management view showing canonical order, independent of each user's personal sorting and hidden rooms. Mark shared changes as affecting everyone. Provide up/down buttons and handle-only pointer dragging for desktop/touch, with keyboard-accessible alternatives, pending states, and stable focus.

## Personal display

- Independently select category-section order per server and room order per category, including the fixed DM section: server order, alphabetical by decrypted label, latest activity descending, and unread count descending. DMs remain at the bottom.
- Category activity is the maximum among visible, non-hidden rooms; unread is their sum, with the active room contributing zero. Empty/no-activity entries sort last in descending modes; ties use shared order then stable ID.
- Use server metadata for the newest non-deleted message visible to the user in every accessible room, including unloaded rooms. Respect visibility, join-time, block/scrub and DM rules; edits, votes, or organization changes do not bump activity. Deleting the latest may move activity backward. Never broadcast visibility-sensitive timestamps or DM IDs globally.
- Persist personal sort and collapse preferences in the existing encrypted style, scoped by canonical server ID, authoritative user ID, and device/browser. Hydrate before writing, validate stored values, avoid cross-server leakage, and prune deleted category preferences after authoritative reconciliation.
- Shared or dynamic changes must not switch rooms, reset unread counts, recreate message state, or disrupt an in-progress edit/drag.

## Verification and later integration

Test delete/reassign/default changes, stale operations, encryption refresh, sort modes, hidden/active/empty rooms, unloaded and deleted-message activity, stable ties, local preference isolation, arrow/drag parity, touch, focus, and two-client shared versus personal behavior. Run focused tests, affected suites, type-check/build, and update user/server documentation. Remove code made obsolete by this phase after migrating callers and confirming compatibility is preserved; do not alter unrelated work.

When [Phase 3](./phase-13-permissions-and-roles.md) arrives, gate shared edits through the single server-scoped `category.manage` capability, default allowed. When [Phase 4](./phase-16-invite-only-rooms-and-membership.md) introduces private rooms, use visibility-scoped operations and updates: never reveal hidden room IDs, counts, metadata, or activity. Category-wide deletion must move unseen rooms without disclosing occupancy.
