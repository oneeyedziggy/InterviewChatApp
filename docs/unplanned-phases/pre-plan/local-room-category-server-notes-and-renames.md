# Local notes and names for rooms, categories, and servers

Status: Pre-plan; local storage scope and presentation are open.

## Goal

Let a user keep private notes about individual rooms, categories, and servers, and locally rename those items for their own workspace without changing shared names for anyone else.

## Initial direction

- Add context actions on the relevant room, category, or server: add/edit a local note and set/clear a local name.
- Treat a local name as a personal display alias, not a shared rename. Keep canonical names available where needed to disambiguate, verify identity, and manage shared settings.
- Associate notes, aliases, and preferences with authoritative stable IDs, not display names or list positions. A shared rename, reorder, or category move must not attach local data to a different item.
- Keep personal notes and aliases out of server-readable payloads, logs, plugin projections, and other users' views. Decide explicitly whether they are stored only on this device or synchronized using an approved encrypted path.
- Proposed initial default: store them on this browser/device only. Do not imply cross-device sync unless a later plan approves an end-to-end-encrypted synchronization and recovery design.
- Keep these personal annotations distinct from the consented administrative block notes in phase 15c.

## Decisions for the next planning round

- Revisit whether encrypted cross-device synchronization is worth adding; until then, preserve the device-local default and define clear recovery/export expectations.
- Decide whether notes are plain text, bounded rich text, or support other content, and where aliases appear (navigation, search, headers, menus, or all).
- Define behavior for duplicate aliases, alias-based search, canonical-name visibility, and importing/exporting local preferences.
- Define cleanup and recovery when a room/category/server is deleted, the user leaves, browser storage is cleared, or an account is restored.
- Choose accessible context-action placement and editor behavior consistent with phase 11.

## Related phases

- [Phase 01e: Advanced category management](../../planned-phases/INDEX.md#phase-01e) owns canonical shared category rename and organization; personal aliases must not mutate it.
- [Phase 11: Menu and list systematization](../../planned-phases/INDEX.md#phase-11) owns context-action placement and list behavior.
- [Phase 15c: Consented encrypted block notes](../../planned-phases/INDEX.md#phase-15c) is a separate consented administrative-note feature, not the storage contract for these personal notes.
- [Phase 21: Message envelope and blocking crypto](../../planned-phases/INDEX.md#phase-21) owns approved encryption/key behavior if synchronization is chosen.
