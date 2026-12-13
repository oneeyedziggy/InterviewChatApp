# Phase 04: Home actions

## Outcome and boundaries

Reduce [homeActions.ts](../../src/utils/homeActions.ts) from its 1,120-line planning baseline to fewer than 800 lines, with every new file also below 800. Preserve the exported action interfaces and UX. Follow the [shared workflow and completion gate](./phase-03-refactor-gpg.md#shared-rules-for-phases-0308) after [Phase 03](./phase-03-refactor-gpg.md).

## Implementation

1. Re-search existing utilities **including phase 03 outputs** before choosing helpers. Inspect [outbound mutations](../../src/utils/homeSocket/outboundMutations.ts), [socket auth](../../src/utils/socketAuth.ts), message/state helpers and [home action hook](../../src/hooks/home/useHomePageActions.ts). Avoid competing authentication or encryption wrappers.
2. Consider domain-owned action modules under `src/utils/homeActions/` for send/edit, access request/grant, and version selection, retaining the existing import surface. Keep orchestration separate from pure message/version transformations only where that reflects actual shared responsibilities.
3. The grant action occupies roughly 596 lines before imports. Preserve its reconnect, callback and emission flow; extract cohesive preparation or state-update responsibilities if needed for clarity or the size limit. Do not introduce a generic dependency container or rewrite its timing to simplify a move.
4. Reuse an existing signed-mutation helper rather than copying claim construction or key lookup. Share only behavior-equivalent logic; do not unify superficially similar identity or message-reference paths with different semantics.
5. Prefer supported modern JS/TS syntax in changed code without semantic changes. Remove imports and helpers made unused by this phase, checking compatibility entry points and consumers before removal.

## Preserve

- Current send/edit encryption, recipient and block filtering, authoritative actor ID and server room ID, exact signed claims and payloads, and identity trust send gate.
- Draft/reply/edit resets, message version selection/decryption and state updates.
- Access-request/grant lookup, original-author checks, reconnect listeners/timeouts, ordering and existing notifications. This phase is not a redesign of existing error handling or async behavior.

## End-loaded verification

Review tests early; add targeted characterization for uncovered moved access-grant or version-selection behavior rather than broad coverage work. Batch most testing and iteration after extraction and phase-caused unused-code cleanup.

Run home-action, home action hook, two-user plaintext and socket-auth tests together. Exercise send/edit claims and draft changes, denied sends, grant reconnect behavior and version state where moved. Then run relevant type-check/build/lint and **all client, all Go, and the complete E2E suite**. Fix phase-caused failures and rerun affected checks until passing; never mark unavailable or failing suites complete.

## Acceptance

All required suites/checks pass on the final implementation. Original and new files, including characterization tests, are each below 800 formatted physical lines. Public callers remain compatible; no duplicate helpers or code made unused by this phase remain. Record reuse decisions, results and sizes before [Phase 05](./phase-05-refactor-message-thread.md).
