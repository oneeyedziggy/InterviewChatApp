# Phase 14: Role-history log

> **Depends on:** [phase 13a](INDEX.md#phase-13a). **Unblocks:** [phases 15b](INDEX.md#phase-15b) and [15c](INDEX.md#phase-15c), [phase 17](INDEX.md#phase-17), [phase 29](INDEX.md#phase-29), [phase 37](INDEX.md#phase-37), and moderation actions generally.

## Goal

Record every role change in an append-only log, so clients and the server can answer "did user U hold role R in scope S at time T?" without relying on current state.

## Requirements

- **Entries:**
  - grant, revoke, scope change and ownership transfer;
  - subject user ID, role, scope (server or room ID), acting user ID, server-assigned sequence and time;
  - the signed request reference when one exists.
- **Append-only:** entries are never edited or deleted. A correction is a new entry. Deleting a room or server ([phase 18](INDEX.md#phase-18)) retires its entries with the resource; it does not rewrite them.
- **Atomic:** the role mutation and its history entry commit in the same SQLite transaction. Broadcast only after commit. Follow the existing snapshot-under-lock, I/O-outside-lock store pattern.
- **Authoritative IDs:** keys are authoritative user IDs and server-assigned room IDs. Do not put plaintext labels or message content in the log. The server may retain and evaluate the minimum role, scope, revision, and membership metadata required for authorization; clients verify signed transitions and content remains encrypted.
- **Queries:**
  - role-at-time for one subject, scope and time;
  - current holders of scoped ownership and designated moderator authority (feeds [phase 15](INDEX.md#phase-15)'s scope- and entry-dependent recipient calculation);
  - bounded internal history reads for proof validation and authorization queries. Do not expose a browsable user-facing history log.
- **Client verification:** clients receive actor-signed, revisioned control records and validate transitions against the previous authorized policy and delegation ceiling. Keep enough history to validate actions at the relevant point in time. A server signature alone does not establish that the group authorized a change.
- **Visibility:** scope history to users authorized for the server or room. A private room's role/member history must not be broadcast to unrelated server members. Governance ballots are separately scoped and are not ordinary role-history entries.

## User-facing history UI

No browsable user-facing history UI is planned. The primary consumer of the log is system authorization/proof evaluation, such as determining whether an actor held a capability at the time of a specific action.

Keep role-at-time and revision-proof queries available internally to authorized handlers. Do not expose the underlying log as a paged server/room list. A future requirement for a user-facing audit lookup needs separate approval and must preserve scope authorization and private-room visibility.

## Verification

- Tests cover:
  - grant/revoke/transfer sequences;
  - rejection of out-of-order or forged entries;
  - transaction rollback on injected persistence failure (no role change without history, and no history without a role change);
  - restart persistence;
  - role-at-time boundary cases (exactly at grant or revoke time).
- Existing signed-envelope and authoritative-identity tests still pass.
