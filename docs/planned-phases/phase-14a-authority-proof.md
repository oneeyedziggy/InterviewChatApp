# Phase 14a: Revisioned authority history and proof

> **Overview:** [phase 14](./phase-14-role-history-log.md). **Depends on:** [13a capability foundation](./phase-13a-capability-foundation.md).
> **Unblocks:** moderator policy, consented-note distribution, temporary access, governance history, and Automerge policy verification.

## Scope

- Persist append-only role, ownership, delegation, membership-authority, and scope transitions with authoritative IDs, actor, previous revision/hash, and stable ordering. Correct mistakes with new entries, never edits.
- Commit each policy mutation and its history transition atomically; broadcast only after commit. Follow snapshot-under-lock and I/O-outside-lock persistence rules.
- Require the authorized actor to sign revisioned transitions against the previous policy. Clients validate actor authority and delegation ceilings from the prior state. A server signature alone does not establish group authorization.
- Store/evaluate the minimum role, scope, revision, and membership metadata required by server handlers. Do not put plaintext labels or message contents into the history. Scope private-room history to authorized audiences.
- Provide current and historical authorization queries needed for block scope, entry, moderation, ownership, and later electorate checks.
- Define recovery for gaps, replay, stale clients, offline catch-up, key changes, and conflicting transitions. Fail closed for affected operations when proof is unavailable or invalid.

## Acceptance

- Test grant/revoke/transfer ordering, authority at a specified revision, replay/forgery, rollback/equivocation detection limits, restart, concurrent writes, and transaction rollback.
- Verify private scope history is not disclosed to unrelated server members and the server receives only metadata required for authorization.
- Do not claim a malicious relay cannot withhold the newest policy without a separately verified freshness/witness mechanism.
