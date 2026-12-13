# Phase 1c: Category management UI

## Prerequisites and outcome

After [Phase 1a](./%5BCOMPLETE%5D%20phase-01a-category-contract-and-persistence.md) and [Phase 1b](./%5BCOMPLETE%5D%20phase-01b-category-mutations-and-sync.md), expose room categories in the existing home sidebar. Any authenticated member may create a category, create a regular room, or change a regular room's category.

## Implementation

- Render every regular room once under its category, including empty categories; keep the fixed Direct Messages section at the bottom and retain existing DM visibility and relative ordering.
- Add a standalone create-category control and a category selection control in the room-creation form. Require explicit selection of an existing category or create and select a new one; do not silently preselect for user-driven creation. Wait for the category's server ID before sending a room-create request.
- Provide accessible controls to move an existing regular room to another category. Never move a duplicate room implicitly or recreate its messages. Preserve input on failure; show pending state and actionable server errors.
- Use stable IDs as React keys. Preserve the active room, unread state, room hiding, DM resurfacing, message state, responsive mobile headers, flex `min-height: 0`, and internal scrolling across updates.
- Show decrypted category display labels; never fall back to publishing plaintext. Surface key/decryption or synchronization failures using existing notification patterns.
- Reuse existing home context, modal, input, and layout primitives. Read the relevant installed Next.js guide before editing client code; preserve current routing.
- Remove code made obsolete by this phase after migrating its callers and confirming it is no longer needed for compatibility; preserve unrelated changes.

## Validation

Add focused existing-owner tests for category creation, explicit selection and inline creation, room movement, failure retention, empty categories, DM isolation, and active room/unread preservation. Exercise keyboard, touch, and responsive layout. Rename/delete, shared reordering, and personal sorting belong to [Phase 1e](./%5BCOMPLETE%5D%20phase-01e-advanced-category-management.md); permission gating belongs to [Phase 3](./phase-13-permissions-and-roles.md).
