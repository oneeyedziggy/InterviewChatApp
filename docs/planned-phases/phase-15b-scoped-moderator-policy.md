# Phase 15b: Scoped moderator and read-only policy

> **Overview:** [phase 15](INDEX.md#phase-15). **Depends on:** [13a capability foundation](INDEX.md#phase-13a), [14a authority proof](INDEX.md#phase-14a), and [15a recipient metadata](INDEX.md#phase-15a).

## Scope

- Preserve account-wide block preferences. Standard clients suspend key exclusion and local hiding only for the subject's active protected scope, then restore both when that authority ends. Do not turn block state into room membership.
- Protect scoped owners and explicitly designated moderator roles, not anyone with an arbitrary raw moderation permission. A room designation protects only that room; server-wide authority protects only that server.
- Keep any user-facing explanation of the block exception aligned with the explicit scope labels in [phase 13b](INDEX.md#phase-13b): a room-moderator indicator does not imply DM protection, and a server-moderator indicator applies only on that server. In a DM, explain the exception only when the owner/moderator is already a participant.
- Keep room-only moderators blockable in DMs. A server-wide owner/moderator block exception in a DM applies only if that person is already a participant. Never add a third DM participant or allow individual-message moderation of another participant's DM.
- In an open room marked read-only, effective `message.moderate` and scoped owner authority may write if they have read access; unrelated settings, invite, removal, role, or deletion powers alone do not qualify. Explicit write denies still apply to moderators. Ordinary member exceptions must be room-scoped; a server-only writer grant does not defeat the room default. Private-room policy remains separately configurable.
- Protect moderator removal/demotion across direct membership removal, role edits, overrides, and role-definition changes: a moderator can act only on a strictly lower, contained authority scope. Equal, higher, or unrelated scopes are protected; appropriately scoped owners may intervene subject to owner-seat invariants.
- Never automatically rewrap historical message keys on promotion or entry. A modified client can omit a recipient; no server or vote can force a client to encrypt to someone.

## Acceptance

- Test room/server scope, explicit denies, local-hide and cryptographic behavior, demotion/restoration, multi-authority overlap, DM participation, and direct signed sends.
- Test equal/higher/lower/unrelated moderator scopes and indirect demotion attempts.
- Test read-only exceptions for message moderators, scoped owners, ordinary room-specific writers, server-only writers, unrelated administrators, and explicit denies.
