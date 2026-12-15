# Phase 13b: Permission and role editors

> **Overview:** [phase 13](INDEX.md#phase-13). **Depends on:** [phase 11 menu placement](INDEX.md#phase-11), [13a capability foundation](INDEX.md#phase-13a), and [14a authority proof](INDEX.md#phase-14a).
> **Menu placement:** [phase 11](INDEX.md#phase-11--permission-and-membership-controls).

## Scope

- Provide separate server-settings and room-settings permission editors. Editing room roles must not silently change server roles.
- Support custom role create/rename/delete, assignments, tri-state per-member overrides, role-delegation limits, affected-assignment previews, and confirmation before deleting an assigned role.
- Show each effective decision and its source: role, member override, inherited server setting, owner authority, room visibility/membership, or mandatory boundary. Show `room.read` as derived rather than offering an independent grant/deny control.
- Reuse the owner labels and status pattern established in [phase 12c](INDEX.md#phase-12c), while keeping owner seats distinct from designated moderator roles. Identify scope in the text (Server owner, Room owner, Server moderator, Room moderator); distinguish inherited server authority from explicit room authority, and allow both owner and moderator indicators when both apply. Do not infer moderator designation from a raw capability grant or use color as the only distinction.
- Let users inspect their own eligible effective permissions. Restrict other users' roles/authority details to the authorized scope; keep private membership and role details out of unauthorized views.
- Submit each edit independently and immediately. Show success only after durable commit; expose stale-policy and persistence failures and prevent duplicate submissions. No global staged save.
- Granting moderation or explicit co-ownership requires the applicable [phase 15c block-note preview](INDEX.md#phase-15c). Until that feature is ready, gate those assignment paths; the accepted initial creator bootstrap is exempt.
- Keep controls keyboard/touch accessible, labeled, responsive, and usable with assistive technology. Place actions according to phase 11; do not create a duplicate workspace invite entry.

## Acceptance

- Test server and room editors, source-of-permission explanation, inherited state, three-state overrides, stale revision, failure states, role deletion, and private-data visibility.
- Test owner versus moderator indicators, server versus room scope, inherited versus explicit room authority, and users who hold both an ownership seat and a moderator designation.
- Verify a moderator grant cannot be completed through a hidden alternate path before required note previews are available.
- Test keyboard, touch, screen-reader status, and narrow-screen operation.
