# Phase 27: Reaction controls and picker

**Prerequisite:** [Phase 26](./phase-26-reactions-client-sync-projection.md). Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate).

## Implement

- Add a neutral representative emoji button at the bottom right of every eligible post in [MessageThread](../../src/components/home/MessageThread.tsx), including compact and nested replies. Use the accessible name and tooltip “Add reaction” without rendering those words as button content. Exclude deleted/system notices. Keep the existing action menu, reply controls and plugin-rendered thread behavior intact.
- Present reaction buttons in the model's order. Each conveys emoji, visible count, own-contribution state and an accessible toggle name/state. Render the number only above one. Activating a button sends the desired opposite state for the authenticated user; make pending and failure states understandable and retryable.
- Hovering shows the unblocked reactors; provide the same information on keyboard focus and through an accessible touch interaction. Do not rely on `title` as the sole access method. Never reveal blocked or unresolved possibly blocked identities in labels, tooltips, live regions or counts.
- Open a searchable local emoji dialog with a most-recently-used top row. Scope stored recents to device and account using authoritative IDs; move an existing selection to the front, show at most one row of recents at the current grid width, and bound persisted history to 24 entries. Begin with no recents; display remaining choices normally. Record only confirmed selections; report storage errors without preventing a successfully sent reaction. Test account isolation and no network request for search.
- Select a maintained local emoji dataset or library only after checking license, Unicode coverage/variants, accessibility labels, search behavior, bundle size and update strategy. Use the existing package manager if a dependency is needed. Avoid external search services. Validate a selected item as a complete supported emoji sequence rather than arbitrary input.
- Reuse existing modal/menu coordination and focus patterns where appropriate. Provide accessible search, keyboard navigation, Escape/close and focus restoration. Preserve responsive wrapping, mobile/touch usability, virtual row remeasurement, expanded threads, scroll anchoring and internal flex scrolling. Keep primitives modular; a plugin-facing API is outside this phase.

## Tests and cleanup

Test click-to-add/remove, own state, one versus multiple visible contributors, first-appearance order and re-add, hover/focus/touch lists with blocked identities, dialog search, keyboard/focus, failure feedback, repeat MRU and two accounts. Use browser checks for bottom-right placement, small screens, virtual height changes, nested posts and scroll stability; component tests alone cannot prove geometry.

Remove obsolete phase-owned UI handlers, imports and temporary gates after checking callers; keep rollout gating until [Phase 28](./phase-28-reactions-end-to-end-rollout.md). Run focused client tests, relevant type-check/lint/build and browser cases. **Done:** all eligible posts support the stated interaction without exposing blocked contributors or breaking thread behavior.
