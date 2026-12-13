# Phase 16b: Invite-only room release

> **Overview:** [phase 16](./phase-16-invite-only-rooms-and-membership.md). **Depends on:** [phase 11 menu placement](./phase-11-workspace-and-menu-organization.md), [12b ownership transfers](./phase-12b-ownership-transfers.md), [13a capability foundation](./phase-13a-capability-foundation.md), [14a authority proof](./phase-14a-authority-proof.md), [15a recipient metadata](./phase-15a-recipient-metadata.md), [15b scoped moderator policy](./phase-15b-scoped-moderator-policy.md), [15c consented notes](./phase-15c-consented-block-notes.md), and [16a membership foundation](./phase-16a-membership-foundation.md).

## Scope

- Release open and invite-only room visibility only after server enforcement, signed policy revisions, recipient filtering, membership cleanup, and privacy tests pass.
- Nonmembers must not receive private IDs, names, hashes, member lists, presence, content, vote records, directory data, or other room-scoped payloads. Scope-filter initial snapshots, pagination, replies, versions, refreshes, errors, invitations, access grants, and events.
- Preserve derived read rules: every active server member can read every ordinary open room; every permanent private-room member can read that room. A role grant cannot make a private nonmember a reader. A private room still requires invitation acceptance unless designated moderator/ownership assignment uses its atomic auto-membership exception.
- Carry an authoritative membership/recipient revision into signed mutations. Reject stale sends and race conditions after membership or role changes. Eligible message recipients are current authorized readers, subject to each sender's scoped block preference and separately announced administrator entry.
- Chat history defaults to no pre-join history. Explicit limited grants require a separate authorization consistent with the sender's block policy. Collaborative plugins use only a verified or explicitly attested authorized current-state baseline; serialization alone is not proof of history erasure.
- On membership loss, clear private room IDs/names, data and key caches, unread state, open tabs, and current selection. Never synthesize room IDs or fallback access.
- Keep categories organizational: use visibility-scoped revision-checked moves/reorders and never leak hidden room IDs, counts, occupancy, metadata, or activity through category operations.
- Explain that revocation cannot recall plaintext, keys, or metadata already received.

## Acceptance

- Run isolated three-user privacy tests over every initial, incremental, error, and stale-request path, including a nonmember administrator before and after announced entry.
- Test open-to-private conversion with offline participants, role/invitation revocation races, cryptographic recipient changes, no-pre-join history, category privacy, and DM isolation.
- Keep the feature gated until affected client and Go tests and end-to-end privacy checks pass.
