# Phase 16a: Membership and invitation foundation

> **Overview:** [phase 16](./phase-16-invite-only-rooms-and-membership.md). **Depends on:** [13a capability foundation](./phase-13a-capability-foundation.md) and [14a authority proof](./phase-14a-authority-proof.md).
> **Does not release private rooms:** public behavior waits for [phase 16b](./phase-16b-private-room-release.md).

## Scope

- Persist permanent room membership separately from tab/presence state. Closing a tab is not leaving. Record authorized open-room participation durably for later open-to-private conversion.
- Invitations address one existing server member by authoritative user ID; are single-use, revocable, and expire exactly 24 hours after creation. The server enforces expiry, and acceptance requires a signed recipient action. Pending invitations disclose only deliberately addressed metadata and confer no room read/write access.
- The inviter may revoke their own pending invite; scoped owners or users with member-management permission may revoke any; the recipient may decline their own. Losing invite authority automatically revokes that inviter's pending invites; later restoration does not reactivate them. Serialize accept/revoke/authority-loss races. Temporary-entry expiry alone does not revoke underlying invitation authority.
- Accepted private-room members receive permanent membership and derived room-read access; write defaults to allowed but remains separately permission-checked. Reject role/policy changes that would leave a private member without read. Deliberate leave/removal remains available subject to owner continuity.
- Deliberately assigning a designated room-scoped moderator role or granting explicit room ownership to an existing server member atomically adds permanent room membership. Adding a nonmember through a moderator assignment requires both role-grant and invitation authority. Direct moderation overrides and non-designated roles do not auto-add.
- Record membership provenance. Independent members stay members after authority loss. Authority-derived membership lasts while any effective ownership or moderation authority covers that room and ends when none remains. Never silently remove or demote an owner seat.
- Removing/leaving from the server reconciles room membership, pending invitations, active entries, and ownership continuity atomically.

## Acceptance

- Test the 24-hour boundary, recipient binding, single use, issuer/manager revocation, inviter authority loss, restoration without reactivation, recipient decline, replay, restart, and concurrent acceptance.
- Test open-room history of participation, private-room derived read, moderation/ownership auto-membership, independent and authority-derived membership, multiple authorities, server departure, and owner continuity.
- Use disposable fixtures; do not reset user data.
