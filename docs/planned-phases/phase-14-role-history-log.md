# Phase 14: Role-history log

> **Depends on:** [phase 13a](./phase-13a-capability-foundation.md). **Unblocks:** [phases 15b](./phase-15b-scoped-moderator-policy.md) and [15c](./phase-15c-consented-block-notes.md), [phase 17](./phase-17-temporary-owner-access.md), [phase 29](./phase-29-reaction-policy-authority-history.md), [phase 37](./phase-37-governance-and-voting.md), and moderation actions generally.

## Goal

Record every role change in an append-only log, so clients and the server can answer "did user U hold role R in scope S at time T?" without relying on current state.

## Requirements

- **Entries:**
  - grant, revoke, scope change and ownership transfer;
  - subject user ID, role, scope (server or room ID), acting user ID, server-assigned sequence and time;
  - the signed request reference when one exists.
- **Append-only:** entries are never edited or deleted. A correction is a new entry. Deleting a room or server ([phase 18](./phase-18-deletion-and-recovery.md)) retires its entries with the resource; it does not rewrite them.
- **Atomic:** the role mutation and its history entry commit in the same SQLite transaction. Broadcast only after commit. Follow the existing snapshot-under-lock, I/O-outside-lock store pattern.
- **Authoritative IDs:** keys are authoritative user IDs and server-assigned room IDs. Do not put plaintext labels or message content in the log. The server may retain and evaluate the minimum role, scope, revision, and membership metadata required for authorization; clients verify signed transitions and content remains encrypted.
- **Queries:**
  - role-at-time for one subject, scope and time;
  - current holders of scoped ownership and designated moderator authority (feeds [phase 15](./phase-15-account-blocking-and-admin-recipients.md)'s scope- and entry-dependent recipient calculation);
  - paged history for an admin UI.
- **Client verification:** clients receive actor-signed, revisioned control records and validate transitions against the previous authorized policy and delegation ceiling. Keep enough history to validate actions at the relevant point in time. A server signature alone does not establish that the group authorized a change.
- **Visibility:** scope history to users authorized for the server or room. A private room's role/member history must not be broadcast to unrelated server members. Governance ballots are separately scoped and are not ordinary role-history entries.

## Verification

- Tests cover:
  - grant/revoke/transfer sequences;
  - rejection of out-of-order or forged entries;
  - transaction rollback on injected persistence failure (no role change without history, and no history without a role change);
  - restart persistence;
  - role-at-time boundary cases (exactly at grant or revoke time).
- Existing signed-envelope and authoritative-identity tests still pass.
