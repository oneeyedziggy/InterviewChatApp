# Phase 22a: Shared-document conflict UI

Status: Planned with [phase 22](INDEX.md#phase-22); implementation details are open. Deliver host-visible recovery with the corresponding conflict behavior.

Plan host-visible explanations for blocked or otherwise conflicted shared mutations. Cover buffered, blocked, forked, rebase, retry, unequal collaboration state, and stale/incomplete policy state without claiming server-verifiable recipient completeness.

## Accepted product direction

- Prefer distinct, transparent recovery by conflict type.
- Research how established real-time collaboration systems handle same-field conflicts, optimistic updates, convergence, and undo/redo before choosing an app policy.
- Investigate fast best-guess resolution with prompt visibility to all affected users, plus undo and copy/paste recovery.
- Separate ordinary concurrent edits from blocked recipient/policy mutations. No resolution strategy may cross an authorization/audience boundary, silently report a blocked change as delivered, or invent recipient completeness.

## Research references

- [Figma's multiplayer technology](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/) uses optimistic local edits and suppresses conflicting server values while a local edit is unacknowledged. Its property-level winner is based on server arrival order, and its own article notes that this does not merge simultaneous text edits semantically. It describes server rejection of invalid tree reparenting and a specialized undo/redo rule designed not to overwrite collaborators' later work.
- [Automerge conflict documentation](https://automerge.org/docs/reference/documents/conflicts/) describes deterministic convergence while retaining losing concurrent values in a conflicts object that a UI may expose.
- [Yjs UndoManager documentation](https://docs.yjs.dev/api/undo-manager) describes selective undo/redo scoped to shared types and transaction origins.

These are design references, not an instruction to copy their data model. Phase 22's policy checks, encrypted audience boundaries, and fail-closed rejection behavior remain authoritative.

## Verification

Test accessible distinct states and recovery for concurrent edits, blocked prerequisites, stale policy and retry/rebase; preserve drafts and alternative values without crossing audience boundaries or falsely reporting delivery.

Related: [Phase 22](INDEX.md#phase-22).
