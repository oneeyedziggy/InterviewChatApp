# Phase 15: Scoped account blocking and encrypted block notes

> **Subphases:** [15a recipient metadata](./phase-15a-recipient-metadata.md), [15b scoped moderator policy](./phase-15b-scoped-moderator-policy.md), and [15c consented notes](./phase-15c-consented-block-notes.md).
> **Depends on:** [phase 14](./phase-14-role-history-log.md). **Coordinates with:** [phases 16](./phase-16-invite-only-rooms-and-membership.md) and [21](./phase-21-message-envelope-and-blocking-crypto.md).
> **Owning code today:** [userSettings.ts](../../src/utils/userSettings.ts) (block storage), [gpg.ts](../../src/utils/gpg.ts) (outbound recipient filtering), [useHomePageActions.ts](../../src/hooks/home/useHomePageActions.ts) and [UserListPanel.tsx](../../src/components/UserListPanel.tsx) (block UI).

## Goal

Preserve account-wide block preferences while applying a narrowly scoped exception for protected authority. A block never changes room membership, and privileged status alone never adds a user to a private-room recipient set. The server does not receive plaintext block identities or message content.

## Decisions

1. **Account-wide preference, scope-aware effect.** A block remains stored as an account-wide preference. Outside a protected authority's applicable scope, the sender omits every known account, device, recovery, and fallback key for the blocked identity from body-key delivery, and the receiving client's local hide behavior remains active.
2. **Protected designation.** Scoped owners and explicitly designated moderator roles receive the exception only in the scope their authority covers. A raw moderation capability, an unrelated role, or server-wide administrator status outside its server does not create a broader exception. Explain the exception when a user sets a block and when a role is granted.
3. **Future content and membership.** A compliant sender suspends both cryptographic exclusion and local hiding only while the protected authority is active in that scope. The preference is restored automatically when the authority ends. A private-room nonmember is not added as a message recipient and receives no room message keys before becoming a permanent member or completing announced temporary entry. Once entry is announced, only subsequently eligible content is included; do not automatically rewrap historical messages or keys.
4. **No DM expansion.** Room-scoped moderator protection does not apply to DMs. The server-wide owner/moderator exception applies in a DM only if that person is already a participant. Never add a third participant; preserve DM participant checks on create, send, and fetch.
5. **Client-side limit.** The server cannot see block identities or opaque recipient slots. An honest client follows current signed policy and recipient rules, but a modified client can omit a recipient or share plaintext. Do not claim server-enforced recipient completeness or display a “missing required recipient” warning without an independently designed, verifiable proof.
6. **Optional consented notes, not reports.** On a new block, offer an explicit optional prompt to share an end-to-end-encrypted note. Existing blocks are not automatically disclosed; the user may manually choose to share them. Notes are not complaints, reasons, or inferred findings. Consent can cover current and future verified shared servers, with a clear explanation and withdrawal.
   - Only people authorized to grant the relevant moderation authority may decrypt a note. Room-scoped grantors see notes only from blockers who currently belong to that room; server-wide grantors see applicable server notes. A blocked subject sees a note about themselves only if their independent authority qualifies.
   - Notes are labeled as voluntary and incomplete, attributed to the consenting client, and shown before relevant role or co-owner grants. They do not delay a grant; promotion may continue after an explicit incompleteness warning.
   - Encrypt note contents end-to-end, authenticate the consenting identity, and avoid plaintext target identities in server-readable routing or logs. Transport metadata may still reveal sender, timing, or audience information.
7. **No historical access.** Promotion, announced entry, unblocking, or note sharing cannot recall plaintext already delivered or automatically grant old decryption keys. A modified client may still retain keys or omit recipients.

## Verification

- Test block persistence and recipient/local-hide behavior before, during, and after scoped ownership/moderator authority, including independent room scopes, server scopes, demotion, and preference changes.
- Confirm private-room nonmembers receive neither message keys nor content before announced entry. Re-entry and expiry re-evaluate recipient eligibility; history is not automatically rewrapped.
- Verify DM participant boundaries, room-only moderator blockability in DMs, and the server-wide exception only when an owner/moderator is already a participant.
- Test optional note consent, manually shared older blocks, future servers, withdrawal, eligible grantor filtering, room-membership filtering, subject visibility when independently authorized, encrypted contents, and incomplete/stale warnings.
- Confirm no plaintext block identities, message content, or recipient fingerprints are sent to the server. Do not test a client-generated required-recipient warning unless its proof mechanism has been separately designed and approved.

## Open gates

- How per-author block exceptions interact with dependent Automerge changes when a collaborator cannot decrypt a prerequisite; resolve the explicit divergence/conflict policy in [phase 22](./phase-22-automerge-document-engine.md).
- The phase 21 protection profile and any proof of recipient completeness remain separate cryptographic release decisions.
