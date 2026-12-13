# Phase 31: Layered policy editors

**Prerequisite:** [Phase 30](./phase-30-reaction-policy-model-and-storage.md). Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate). Keep incomplete policy controls gated.

## Implement

- Add an accessible policy dialog from the relevant server, category and room context menus, plus the message action/context menu for an author's own post. Add the DM-level entry for participants. Inspect existing [message menus](../../src/components/home/MessageThread.tsx), [category actions](../../src/components/home/CategoryActions.tsx), [room actions](../../src/components/home/RoomActions.tsx) and server controls before choosing exact integration points.
- Use verified capabilities and historical authority; show appropriate controls only to an authorized admin or message author, and each DM participant can edit only their own DM restrictions. Enforce these boundaries again on submission and verification, not only through UI visibility.
- Support inherit, allow-list and block-list modes, category checkboxes and individual emoji exceptions. Provide understandable categories such as flags, letters, weapons, potentially offensive gestures and thumbs up/down with clear scope/limitations. Search locally and use the same validated taxonomy and emoji identities as the picker.
- Display the effective inherited rule and its source when a user attempts to allow an emoji forbidden by an ancestor or the other DM participant. Never silently widen a higher layer. Explain when an empty allow-list means no emoji. Retain unsaved edits on conflict or error; show pending, success only after durable confirmation, stale revision, unavailable authority and retry states.
- Support keyboard, screen reader, touch, modal focus/return, Escape and responsive layouts. Avoid exposing inaccessible names or policy contents in server requests or to unauthorized viewers.

## Tests and cleanup

Cover permission-gated menus, author versus nonauthor, category/server/room scope, both DM actors' own-rule edits, ancestor source messages, contradictory selections, search/categories, failed and stale saves, offline/unverified authority, focus/keyboard/touch and small layouts. Browser tests should include the actual context menus rather than only mocked parents.

Remove obsolete phase-owned dialog and menu adapters after checking consumers. Run targeted component and policy integration tests, type-check/lint and relevant browser tests. **Done:** authorized users can edit only their own permitted scope and receive clear, accessible inherited-policy feedback.
