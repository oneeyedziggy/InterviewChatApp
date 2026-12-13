# Phase 15c: Consented encrypted block notes

> **Overview:** [phase 15](./phase-15-account-blocking-and-admin-recipients.md). **Depends on:** [14a authority proof](./phase-14a-authority-proof.md), [15a recipient metadata](./phase-15a-recipient-metadata.md), [13b permission editors](./phase-13b-permission-editors.md), and [16a membership foundation](./phase-16a-membership-foundation.md).
> **Required before:** ordinary moderation/co-owner assignment previews in [12b](./phase-12b-ownership-transfers.md) and [16b](./phase-16b-private-room-release.md).

## Scope

- On a new block, offer an explicit, optional choice to share a short encrypted fact such as “Alice blocked Bob.” Existing blocks are not auto-prompted or disclosed; provide a deliberate manual sharing path.
- Consent may cover the user's current and future verified shared servers. Explain scope, authorized viewers, possible visibility to the blocked subject if independently authorized, and withdrawal. Never infer a block from ciphertext or solicit a new report during promotion.
- Encrypt note contents end-to-end to people authorized to grant the corresponding moderation authority; authenticate the consenting account. Do not expose plaintext target identities in server-readable routing or logs. Disclose unavoidable timing/sender/audience metadata.
- Server-wide grantors may see applicable server notes. Room-scoped grantors see notes only from blockers who currently belong to that room. A blocked subject sees their note only if their independent authority otherwise qualifies.
- Show named, currently available notes above the relevant role/co-owner assignment controls. Clearly state that notes are voluntary and incomplete; absence is not evidence that no block exists. Allow the authorized grant with the warning; notes are not a veto.
- Handle offline recipients, future servers, room membership changes, grantor changes, stale/unavailable notes, withdrawal, and unblocking. Revocation prevents future authorized delivery but cannot erase information already read or copied.

## Acceptance

- Test consent, manual sharing, future-server consent, withdrawal, authenticated authorship, encrypted contents, authorized viewers, room-member filtering, subject visibility, and offline/stale states.
- Ensure no plaintext note content or target identity reaches the server or unauthorized users.
- Verify permission and ownership editors never present “no blockers” based on missing notes and never treat a note as a moderation veto.
