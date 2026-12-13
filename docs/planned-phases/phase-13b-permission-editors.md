# Phase 13b: Permission and role editors

> **Overview:** [phase 13](./phase-13-permissions-and-roles.md). **Depends on:** [phase 11 menu placement](./phase-11-workspace-and-menu-organization.md), [13a capability foundation](./phase-13a-capability-foundation.md), and [14a authority proof](./phase-14a-authority-proof.md).
> **Menu placement:** [phase 11](./phase-11-workspace-and-menu-organization.md#permission-and-membership-controls).

## Scope

- Provide separate server-settings and room-settings permission editors. Editing room roles must not silently change server roles.
- Support custom role create/rename/delete, assignments, tri-state per-member overrides, role-delegation limits, affected-assignment previews, and confirmation before deleting an assigned role.
- Show each effective decision and its source: role, member override, inherited server setting, owner authority, room visibility/membership, or mandatory boundary. Show `room.read` as derived rather than offering an independent grant/deny control.
- Let users inspect their own eligible effective permissions. Restrict other users' roles/authority details to the authorized scope; keep private membership and role details out of unauthorized views.
- Submit each edit independently and immediately. Show success only after durable commit; expose stale-policy and persistence failures and prevent duplicate submissions. No global staged save.
- Granting moderation or explicit co-ownership requires the applicable [phase 15c block-note preview](./phase-15c-consented-block-notes.md). Until that feature is ready, gate those assignment paths; the accepted initial creator bootstrap is exempt.
- Keep controls keyboard/touch accessible, labeled, responsive, and usable with assistive technology. Place actions according to phase 11; do not create a duplicate workspace invite entry.

## Acceptance

- Test server and room editors, source-of-permission explanation, inherited state, three-state overrides, stale revision, failure states, role deletion, and private-data visibility.
- Verify a moderator grant cannot be completed through a hidden alternate path before required note previews are available.
- Test keyboard, touch, screen-reader status, and narrow-screen operation.
