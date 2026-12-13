# Phase 30: Layered policy model and storage

**Prerequisite:** [Phase 29](./phase-29-reaction-policy-authority-history.md). Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate). Do not enable editors or enforcement on an unverified partial model.

## Implement

- Define versioned, signed, encrypted policy documents/events with stable opaque scope IDs, actor, operation ID and verified authority-history reference. Encrypt category selections, exceptions and their content; never transmit plaintext names. Persist and synchronize through appropriate opaque storage, with durable commit, replay-safe retry and scope-limited delivery. Validate authorization client-side under phase 29.
- Represent each scope as an inherited restriction applied to its parent, with explicit allow-list or block-list modes, category checkboxes and per-emoji exceptions. Define exactly how category unions, overlaps, exceptions, variation selectors, skin tones and new Unicode versions map to a canonical complete emoji sequence. Empty/unconfigured rules inherit; a deliberate empty allow-list means no emoji. Never let a child widen its ancestor.
- Calculate effective sets and restriction provenance for server → category → regular room → message and server → DM → message. A message author may edit only their own message policy; verify authorship using trustworthy existing evidence and document any legacy limitations. Authorized scope admins control server/category/room policies. Categories are organizational, not permission grants.
- Model a DM restriction per participant. Either participant may independently add or loosen only their own restriction; the effective DM set is the intersection of both participant rules and the server rule. No participant may loosen the other's rule. Preserve DM visibility and don't expose DM policy or participants to outsiders.
- Define deterministic, revision-checked concurrent updates and history ordering; surface stale conflicts, avoid losing independent DM updates, and preserve signed authorization at the historical position. Recompute inheritance after category moves, category deletion/reassignment, rule changes and history recovery. Store forbidden reactions intact so later policy loosening restores them; do not reveal blocked contributors.
- Choose and version a locally available, licensed category taxonomy and enumerate its known limitations: flags, letter/number symbols, weapons, potentially offensive gestures and thumbs up/down are starting examples, not claims that offensive content can be exhaustively classified. Unknown emoji/taxonomy versions must not silently bypass an allow-list or inherited restriction.

## Tests and cleanup

Test intersection and source provenance, allow/block-list edge cases, overlapping categories and variants, explicit empty policy, parent changes and category moves, author/admin authorization, two DM participants' independent restrictions, concurrent/stale updates, restart/replay, malformed versions, key/history unavailability and plaintext sentinels. Verify unauthorized policy updates never affect compliant clients.

Remove model/storage shims made obsolete by this phase after checking consumers. Run focused reducer, cryptographic/authority, Go store and synchronization tests, then affected suites. **Done:** effective policies are deterministic and recoverable without exposing contents or letting a child widen a parent.
