# Phase 12g: Server menu adjustments

Explore adjustments to the server menu and its organization.

Status: Planned. Inspect the existing implementation and tests before changing or claiming any selected-tab behavior. Coordinate with [phase 19](../planned-phases/INDEX.md#phase-19) verification.

## Progress

- Server action menus provide local-only Move server earlier/later commands. Order is stored with local memberships: existing entries keep their order, new or rejoined entries append, and temporarily unavailable memberships remain in place. Storage failures are reported. Expanded touch rails show the action trigger without hover.
- Drag reordering, compact touch action discovery and the full responsive verification below remain outstanding.

## Initial direction

- Investigate mobile/touch usability and keyboard navigation for server controls.
- Add local-only drag reordering of server tabs, following the room/category ordering interaction. This ordering is a personal preference, not a server mutation, and must not be permission-gated.
- On desktop and mobile, make the selected server tab share the room-list surface and read as a folder tab attached to that list. Preserve the existing attached edge: right on desktop and bottom on mobile.

## Constraints and open details

- Preserve phase 11's object-scoped server actions, keyboard access, focus behavior, and action placement.
- Provide a keyboard-accessible alternative to drag reordering and usable touch targets.
- Decide how the local order is persisted and what happens when servers are added, removed, or unavailable.
- Verify selected-tab appearance in light/dark and collapsed/expanded layouts without breaking the room-list surface or responsive navigation.

## Verification

Test local order persistence across server additions/removals, keyboard and touch alternatives, focus, and existing server actions. Exercise desktop/mobile, light/dark and collapsed/expanded selected-tab geometry; extend the existing responsive server-controls coverage.

Related: [Phase 11](../planned-phases/INDEX.md#phase-11) and [Phase 19](../planned-phases/INDEX.md#phase-19).
