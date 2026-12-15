# Phase 15c: Consented encrypted block notes

> **Overview:** [phase 15](INDEX.md#phase-15). **Depends on:** [14a authority proof](INDEX.md#phase-14a), [15a recipient metadata](INDEX.md#phase-15a), [13b permission editors](INDEX.md#phase-13b), and [16a membership foundation](INDEX.md#phase-16a).
> **Required before:** ordinary moderation/co-owner assignment previews in [12b](INDEX.md#phase-12b) and [16b](INDEX.md#phase-16b).

## Scope

- On a new block, offer an explicit, optional choice to share a short encrypted fact such as “Alice blocked Bob.” Existing blocks are not auto-prompted or disclosed; provide a deliberate manual sharing path.
- Consent may cover the user's current and future verified shared servers. Explain scope, authorized viewers, possible visibility to the blocked subject if independently authorized, and withdrawal. Never infer a block from ciphertext or solicit a new report during promotion.
- Encrypt note contents end-to-end to people authorized to grant the corresponding moderation authority; authenticate the consenting account. Do not expose plaintext target identities in server-readable routing or logs. Disclose unavoidable timing/sender/audience metadata.
- Server-wide grantors may see applicable server notes. Room-scoped grantors see notes only from blockers who currently belong to that room. A blocked subject sees their note only if their independent authority otherwise qualifies.
- After an eligible target is selected, show named, currently available notes above the relevant role/co-owner assignment controls only when applicable reports/notes exist. Clearly state that notes are voluntary and incomplete; missing or stale notes are not evidence that no block exists. Do not show a generic “no reports” placeholder or require acknowledgment when no report is available. Allow the authorized grant with the warning; notes are not a veto.
- Handle offline recipients, future servers, room membership changes, grantor changes, stale/unavailable notes, withdrawal, and unblocking. Revocation prevents future authorized delivery but cannot erase information already read or copied.

## Acceptance

- Test consent, manual sharing, future-server consent, withdrawal, authenticated authorship, encrypted contents, authorized viewers, room-member filtering, subject visibility, and offline/stale states.
- Ensure no plaintext note content or target identity reaches the server or unauthorized users.
- Verify permission and ownership editors never present “no blockers” based on missing notes and never treat a note as a moderation veto.

## Ownership UI handoff

- Replace the temporary `OwnershipDialog` unavailable-note state added by [phase 12c](INDEX.md#phase-12c), but preserve its server/room placement and final-owner/transfer behavior.
- Add the real encrypted note preview above ordinary server and room co-owner/transfer controls. Show named, currently available consenting identities and their voluntary/incomplete warning; show no “no notes” implication when notes are missing or stale.
- The interim placeholder may use locally known block status only to decide whether to show an unavailable-note notice for the selected target. Label that status as metadata, reveal no blocker identity, and never present it as encrypted note content.
- When a selected target has an applicable report but its encrypted note is unavailable or coverage is incomplete, require explicit acknowledgment of that limitation before add/transfer. When no report is available for the selected target, show no note placeholder or acknowledgment and do not imply that no block exists. 15c does not make notes a veto or block the grant; after the warning, the current owner may continue.
- Remove the current placeholder fallback only after authenticated note delivery and withdrawal/stale handling are implemented. Do not silently substitute block state, plaintext IDs, or a server-derived note list for encrypted note contents.
- Integrate note consent into the existing block flow: optional prompt on a new block, deliberate manual sharing for existing blocks, scope/current and future-server explanation, withdrawal, and offline recipient handling.
- Preserve phase 12c pending, error, stale, retry, reconnect, and duplicate-neutralized mutation states. Note refresh must not report an ownership mutation until the durable ownership action succeeds.
