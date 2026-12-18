# Phase 23b: Room and user references, navigation, and pings

Status: Planned after [phase 23](INDEX.md#phase-23); syntax, scope, and ping behavior are open. Coordinate contract decisions with phases 23 and 23a.

## Goal

Explore `#` references to rooms and `@` references to users that help people navigate and, for user references, optionally notify the referenced user.

## Initial direction

- Provide composer suggestions and keyboard-accessible selection for rooms/users the author is authorized to reference. Resolve selections to stable IDs, not mutable display-name text alone.
- Render references as navigable, accessible links. A room reference must not grant access: destination navigation still checks current membership and room visibility.
- Treat a user ping as an intentional notification addressed to the selected user, not as a string search that can accidentally ping similarly named people.
- Keep mention identity, target lists, and resolved room names inside the end-to-end encrypted message content. Do not introduce server-readable plaintext mentions or a new message lane.
- Respect blocking, recipient eligibility, DM rules, and private-room visibility. Do not assume broad mentions such as `@everyone` or `@here`; they need a separate explicit product and abuse-control decision.

## Decisions for the next planning round

- Define initial syntax, autocomplete behavior, duplicate-name disambiguation, keyboard/touch interaction, and fallback for names that change.
- Decide whether references and pings are limited to the current server/room or can target users/rooms across servers.
- Decide who receives a ping, how it interacts with mute settings, and whether mention alerts can be delivered while the recipient is offline without exposing message contents or target identities.
- Define how deleted/departed users or rooms, edits, quoted text, pasted text, and non-text components affect references and notification state.
- Decide whether broad role/group mentions are excluded initially or need a separately permissioned design.

## Verification

Test stable IDs with duplicate or renamed users/rooms, accessible selection, edited and deleted targets, permissions and private-room navigation, recipient eligibility, and the approved mute interaction. Verify encrypted payloads contain the targets and server-visible metadata does not expose plaintext mentions.

## Related phases

- [Phase 11: Menu and list systematization](INDEX.md#phase-11) informs accessible navigation and selection behavior.
- [Phase 21: Message envelope and blocking crypto](INDEX.md#phase-21) owns encrypted message contents and recipient eligibility.
- [Phase 23: Chat sync on Automerge](INDEX.md#phase-23) owns message semantics, unread state, edits, and delivery.
- [Room, category, and server notification and mute settings](INDEX.md#phase-23a) must define how ping alerts interact with mutes.
