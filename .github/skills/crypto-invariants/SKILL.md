---
name: crypto-invariants
description: Guardrails for encryption, signing, identity, blocking, DM visibility, recipient selection, and server blindness. Use when editing gpg/crypto utilities, message send/receive, socket auth envelopes, block lists, key transfer, room/DM access, or Go handlers that see message data.
---

# Crypto and server-blindness invariants

High-risk invariants are also listed in `.github/copilot-instructions.md`; this skill adds the planned direction. Details: [phase 15](../../../docs/planned-phases/phase-15-account-blocking-and-admin-recipients.md), [phase 21](../../../docs/planned-phases/phase-21-message-envelope-and-blocking-crypto.md).

## Never break

- **Server blindness:** the server may store/route ciphertext, authoritative IDs and the minimum authorization/routing metadata needed for access enforcement. It must not learn plaintext messages, room names, block-note contents, recipient fingerprints or block lists. When additional metadata is required, document its purpose and residual risk.
- Canonical client signing + detached server verification for WebSocket mutations; strict signature mode stays fail-closed.
- Prefer authoritative `keys.userId`; never mint identity fallbacks. Server-assigned room IDs only; deterministic message IDs.
- DM participant checks on create/send/fetch, client and server. Never add an administrator as a DM participant; the scoped server-wide block exception applies only when that person is already a participant.

## Blocking (account-wide preference, scoped cryptographic effect)

- Outside an applicable protected scope, a block omits every known key for the blocked identity from body-key delivery; hiding in UI is not enough. Protected owners/designated moderators suspend that preference only within the scope of their authority, then restore it when the authority ends.
- A private-room nonmember receives no message keys before permanent membership or announced temporary entry. A server-wide role alone does not grant message access. Room-scoped moderator protection does not apply to DMs.
- Recipient completeness is not server-verifiable from opaque slots. Do not require administrator slots in every non-DM message or claim receivers can detect omitted recipients without a separately approved proof mechanism.
- Never introduce a shared room/sender key, snapshot or fallback that silently restores a blocked user's access.

## Planned direction

- msg-v3 replaces msg-v2 with no legacy lane (test data is wiped). Reuse OpenPGP identity/signing/wrapper machinery; preserve the PGP-wrapper's one-body/independent-key-slot/async-recovery value unless phase 21's open FS/PCS gate deliberately trades it away.
- Don't select an encryption profile, homegrown primitive, or MLS dependency outside phase 21's decision.
