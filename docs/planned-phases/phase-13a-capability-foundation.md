# Phase 13a: Capability foundation and enforcement

> **Overview:** [phase 13](./phase-13-permissions-and-roles.md). **Depends on:** [12a ownership foundation](./phase-12a-ownership-foundation.md) and the existing [category feature](./%5BCOMPLETE%5D%20phase-01e-advanced-category-management.md).
> **Unblocks:** [14a authority proof](./phase-14a-authority-proof.md), [13b permission editors](./phase-13b-permission-editors.md), and [16a membership foundation](./phase-16a-membership-foundation.md).

## Scope

- Define one typed capability registry, persisted server/room roles and bindings, per-member Allow/Deny/Inherit overrides, revisions, and one shared server-side evaluator. Enforce at owning handlers; UI hiding is not authorization.
- Seed ordinary member and explicitly designated moderator roles. Keep ownership separate and protected. Model server-wide and room-scoped moderator designation distinctly.
- Defaults: active server members can read every ordinary open room; ordinary members can write open rooms and use `server.invite` and `category.manage`; private-room members receive derived read and default write after admission. `room.create` defaults to server owners and designated server-wide moderators only; other grants must be explicitly server-scoped.
- Model `room.read` as derived access, not an editable role/member deny: active server membership grants open-room read; permanent private-room membership grants private-room read. An authorized temporary entry is a distinct, time-bounded exception. Require read alongside write or message moderation. Do not let a role allowance create private membership or override sender blocks, history limits, or deletion.
- Keep category management server-scoped. Categories organize rooms and never grant room membership or visibility.
- For configurable capabilities, same-scope explicit denies win; explicit room policy overrides inherited server policy, otherwise the server decision applies. Owners bypass ordinary role denies only within scope. Delegates cannot self-escalate, broaden scope, edit protected owner seats, or exceed their delegation ceiling.
- Define distinct capabilities for own-message edits/deletes, moderating another user's room messages, invites, member removal, room settings/visibility, room creation/deletion/restoration, category management, roles, and server operations. Moderation never authorizes impersonated edits.
- Server owners and designated server-wide moderators have individually configurable moderation powers. Room-only moderation never implies server-wide `room.create`.
- Do not expose governance policies or implement a generic workflow engine. Reserve a typed policy seam for the later [phase 37 workshop](./phase-37-governance-and-voting.md); a requested room creation still needs a real `room.create` grant.

## Acceptance

- Test direct signed mutations and an authorization matrix across server/room inheritance, explicit denies, owner scope, defaults, category management, and room creation.
- Test no self-escalation and all role-definition changes against every affected user.
- Test that private nonmembers cannot obtain read access by a role/override and that private members cannot lose derived read through a policy edit.
- Confirm each denied/stale request reports an explicit error and no partial state/event commits.
