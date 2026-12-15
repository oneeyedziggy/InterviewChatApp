# Phase 05: Message thread

## Outcome and boundaries

Reduce [MessageThread.tsx](../../src/components/home/MessageThread.tsx) from its 2,021-line planning baseline to fewer than 800 lines. Every new component, hook, utility and test file must also remain below 800. Preserve rendering and interactions, including optional MLS integration in this shared component. Follow the [shared workflow and completion gate](../planned-phases/INDEX.md#phase-03--shared-rules-for-phases-0308) after [Phase 04](../planned-phases/INDEX.md#phase-04).

## Implementation

1. Re-search message, identity, action, dialog and context-menu helpers, **including all outputs of phases 03 and 04**. Inspect [messages](../../src/utils/messages.ts), [context-menu events](../../src/utils/contextMenuEvents.ts), [security dialog](../../src/components/home/MessageSecurityInfoDialog.tsx) and [modal](../../src/components/AppModal.tsx) before creating replacements.
2. Keep the existing `renderMessageThread` interface and room-resolution/filtering semantics. Candidate components belong near the home thread: virtualized card, measured row, recursive message row, content presentation, menus and account-transfer dialogs. Put thread-specific hooks near their owning home hooks/components and pure reusable logic at the appropriate utility layer.
3. `MessageWithReplies` spans over 1,200 lines: moving it intact is insufficient. Split coherent content and interaction sections, deciding deliberately which component owns menus, transfer state and recursive reply rendering. Share callback/prop types only where useful; avoid a giant props/context abstraction.
4. Preserve thread-level ownership of measurement, scrolling, expansion and reply-read state. Extract hooks only when their lifecycle and dependencies can remain equivalent. Recheck utility overlap after extraction.
5. Prefer supported modern JS/TS syntax in changed code without broad rewrites. Remove code and imports made unused by the phase after checking consumers and public compatibility exports.

## Preserve

- Recursive replies, grouping, visibility/block filtering, unread counts, stable keys, expansion storage and imported-transfer markers.
- Virtual row heights, resize observers, animation-frame cleanup, bottom sticking, load-older thresholds and room changes; retain internal scrolling and `min-height: 0`.
- Menu coordination, portals, focus/accessibility, confirmation/password flows, account transfer, signed access denial and all existing callbacks.
- Optional security details must continue to use locally verified evidence. Do not connect or remove experimental MLS features during this refactor.

## End-loaded verification

Inspect coverage before moving, adding focused characterization for uncovered behavior being separated. [HomeCenterPanel tests](../../src/components/home/HomeCenterPanel.test.tsx) mock the thread and are not direct coverage of its implementation.

Batch most testing and iteration after extraction and unused-code cleanup. Run direct row/thread interaction tests and affected home/context-menu/message tests, then browser checks of nested expansion, menus, transfer dialogs and virtualized scrolling/load-older behavior. Use existing browser/E2E infrastructure; jsdom alone cannot establish geometry correctness. Run relevant type-check/build/lint and **all client, all Go, and the complete E2E suite**. Iterate until passing.

## Acceptance

All required suites/checks pass on the final implementation; unavailable or failing checks block completion. Verify actual thread behavior, not just its mocked parent. Original and every new file are below 800 formatted physical lines, with no phase-caused unused code, duplicated helpers or oversized replacement row. Record results, reuse choices and sizes before [Phase 06](../planned-phases/INDEX.md#phase-06).

## Implementation record

The existing thread retains its public entry point and owns measurement,
virtualization, expansion, scroll and reply-read state. The recursive row keeps
its menu and transfer state; its content, action menu, and author/transfer menu
presentation are extracted without changing their callbacks. Thread-specific
identity, grouping and transfer-marker helpers are shared locally. Existing
message visibility, context-menu, modal, security-dialog and signed-mutation
helpers are reused.

Physical lines: `MessageThread.tsx` 611; `MessageWithReplies.tsx` 757;
`messageThreadShared.ts` 135; content renderer 399; actions renderer 155;
author/transfer renderer 197; direct interaction test 213; browser spec 79;
browser fixture 87.

Validation:

- Direct row tests cover nested replies, menu coordination, transfer confirmation
  and import persistence, access denial, and locally verified security details.
  The combined thread/home/message/context-menu selection passed 28 tests.
- Browser checks exercise nested expansion, menus, transfer dialogs, virtualized
  scrolling and the load-older callback.
- Full client suite: 93 files, 630 tests passed. Full Go suite passed.
- TypeScript check and production build passed. Lint passed with 7 pre-existing
  warnings, including the unchanged unused `encryptedData` row binding.
- The complete WSL E2E suite passed all 18 tests with a fresh MLS Wasm build
  and Linux server binaries; Windows `server.exe` was not launched.
