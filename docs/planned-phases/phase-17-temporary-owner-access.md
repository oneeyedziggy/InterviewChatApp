# Phase 17: Temporary server-wide administrator room access

## Prerequisites

Build on [ownership](./phase-12-ownership-and-notifications.md), [permissions](./phase-13-permissions-and-roles.md), [private rooms](./phase-16-invite-only-rooms-and-membership.md), and [scoped block policy](./phase-15-account-blocking-and-admin-recipients.md). Server owners and explicitly designated server-wide moderators may administer scoped private rooms using minimum necessary metadata; ownership does not silently grant message access or bypass DM participant checks.

## Behavior

- Before entry, a restricted administrative listing may disclose private-room existence and scope; separately encrypted name-only metadata may show the real name. Neither grants message keys or member-list access. Metadata-only settings/deletion actions may be taken without entry when separately authorized and must be attributed and announced.
- A nonmember server owner or designated server-wide moderator explicitly enters a room. Commit an attributed room announcement before serving room metadata or ciphertext and before adding that person to message recipients. Show a distinct temporary-access indicator; do not conflate active presence with permanent membership.
- Aggregate sessions per user/room across tabs and sockets. Announce first entry. Access ends one hour after first entry, on final-tab exit/disconnect, or loss of the relevant authority. Opening another tab does not extend the deadline; closing one tab does not terminate other active tabs. Re-entry after expiry or final exit requires a new committed announcement. A client clock alone does not establish expiry.
- Do not infer entry from initial data, pagination, background refresh, subscriptions, or opening settings. Temporary entry is not permanent membership, ownership-transfer eligibility, or governance voting eligibility.
- A room-scoped designated moderator is permanently added as a member when assigned and does not use this nonmember entry path. Server-wide owners/moderators receive no private-room message keys before membership or announced entry. After entry, eligible future messages may include them, subject to the sender's protected-scope block rule; do not grant historical keys automatically.
- Rooms where administrators are present without permanent membership announce that temporary presence and distinguish it accessibly from membership.
- Explicitly fail stale, unauthorized, or expired requests and synchronize revocation with in-flight reads/deliveries. No entry path may bypass DM participant checks.

## Verification

Test pre-announcement denial, transaction failure, multi-tab first/last semantics, the fixed one-hour deadline, expiry/disconnect/reconnect, loss of authority, no implicit entry, recipient admission only after entry, no retroactive keys, private metadata minimization, accessibility, and DM isolation. Use disposable fixtures; run focused then affected Go/client suites. Preserve unrelated changes.
