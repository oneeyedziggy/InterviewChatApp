# Phase 29: Historical authority integration

**Prerequisites:** [Phase 28](./phase-28-reactions-end-to-end-rollout.md), implemented ownership/permissions ([phases 12](./phase-12-ownership-and-notifications.md)–[13](./phase-13-permissions-and-roles.md)), and the implemented [phase 14 role-history log](./phase-14-role-history-log.md). Revisit this phase and its dependents when phase 14 is finalized. Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate).

## Implement

- Integrate the future role-history mechanism rather than building a competing authorization system. Inspect the eventual specification and the existing [permissions plan](./phase-13-permissions-and-roles.md); identify missing category-specific administration and reaction-policy capabilities before use. Add only the reaction-specific proof, scope or integration gaps that the shared history does not cover.
- Define a trusted starting authority, signed role grants/revocations, delegation ceilings and client-verifiable policy-change evidence bound to opaque server, category, room/DM and message IDs. Determine whether an actor was authorized at the relevant historical position, not merely at the current time; a policy valid before later demodding remains valid unless superseded.
- Keep authorization records and message content opaque to the relay. It may enforce metadata-level room/DM access, current server-side capabilities, and signed request authentication; it cannot inspect encrypted content or independently validate client-signed policy history. Compliant recipients validate signatures, grants, scope, order and delegation before accepting changes.
- Require the shared history to define trustworthy ordering, gaps, rollback/equivocation detection, key rotation/revocation, checkpoints, offline recovery and initial trust. A signer-supplied timestamp or relay sequence alone does not establish authority-at-the-time against a malicious relay. Document whether protection is detection-only and what consistency assumptions remain; do not promise global equivocation detection without a trusted witness or equivalent mechanism.
- If role history, a key, trust root or necessary ordering proof is unavailable or invalid, mark policy verification unavailable and fail closed for affected policy operations and reaction display/selection under that policy. Preserve verified data and provide retry/recovery; do not silently assume unrestricted policy. Do not affect phase 24–28 reactions before this policy feature is enabled.

## Tests and cleanup

Test valid historical grants, policy before/after revocation, unauthorized or forged actor, scope/delegation mismatch, missing keys/history, replay, key rotation, concurrent role changes, rollback/fork evidence and offline catch-up under the chosen trust model. Verify the relay stores only opaque history and identifiers. Prove what remains undetectable in the documented threat model.

Remove superseded phase-owned proof adapters only after checking all history consumers. Run focused authority/client/server tests and applicable suites. **Done:** compatible role-history prerequisites exist, required historical decisions verify or explicitly fail closed, and no unverified trust guarantee is claimed.
