# Phase 12a: Ownership foundation

> **Overview:** [phase 12](../planned-phases/INDEX.md#phase-12). **Unblocks:** [phase 13a](../planned-phases/INDEX.md#phase-13a).
> **Prerequisites:** structural refactors [03–08](../planned-phases/INDEX.md#phase-08); follow the repository persistence rules in the [phase index](../planned-phases/README.md#global-invariants).

## Scope

- Persist owner seats separately from roles, keyed by authoritative user IDs and server-assigned resource IDs.
- Atomically make the authenticated server creator the initial server owner during registration and the room creator the initial explicit room owner during room creation. Never assign ownership to the first later visitor or fall back to a display-name/identity-map guess.
- Represent explicit room ownership separately from inherited server ownership. Establish the last-effective-owner invariant and fail closed on missing, inconsistent, or ownerless state.
- Sign and authorize ownership mutations using existing canonical client signing and detached server verification. Persist atomically before broadcast.
- Do not implement co-owner grants, transfers, private-room access, governance, or migration/backfill in this phase. Those behaviors belong to phases 12b and 16.
- Do not reset runtime data. Test only with disposable fixtures.

## Acceptance

- Registration and room-creation success atomically establish exactly the correct initial owner.
- Injected persistence failures leave neither a partial resource nor an owner assignment.
- Concurrent creator/bootstrap operations cannot assign an unauthorized owner.
- Restart preserves ownership; invalid signatures and stale owner state fail closed.
- Focused client and Go tests pass without changing current room or DM visibility.
