# Phase 13: Permissions and roles

## Overview, prerequisites and policy

The capability foundation and enforcement are in [phase 13a](INDEX.md#phase-13a); accessible administration UI is in [phase 13b](INDEX.md#phase-13b). Build on ownership bootstrap [phase 12a](INDEX.md#phase-12a) and the existing [category feature](INDEX.md#phase-01e). Use one typed capability registry and shared server-side evaluator, not arbitrary plugins or a general workflow engine.

Composable server/room roles and per-member Allow/Deny/Inherit overrides apply as follows: same-scope explicit deny wins; an explicit room decision overrides inherited server policy for room-scoped capabilities; otherwise inherit. Ownership bypasses ordinary role denies only within its scope. Mandatory membership, deleted-state, and temporary-access boundaries are not ordinary overrides, and DM participant checks are never bypassed.

Every active server member can read every ordinary open room; direct messages retain their participant checks. Normal members may write in open rooms and have `server.invite` and `category.manage` by default. Server owners and designated server-wide moderators have server-scoped `room.create` by default; other members need an explicit server-scoped grant. Room-only moderation does not imply server-wide room-creation authority. Designated moderators receive individually configurable moderation capabilities. Server deletion and retention administration are owner-only by default.

## Initial capability inventory

| Capability | Scope and initial default |
| --- | --- |
| `room.read` | Derived from server membership for an open room or permanent room membership for a private room; announced temporary access is a separate exception |
| `room.write` | Open-room member default with room override; private-room member default after accepted invitation |
| `room.invite`, `room.members.manage`, `room.settings.manage` | Room-scoped; owners and individually designated moderator permissions |
| `room.create` | Server; server owners and server-wide moderators by default |
| `server.invite` | Server; normal members by default |
| `category.manage` | Server only; normal members |
| `message.edit.own`, `message.delete.own` | Room; preserve own-message behavior |
| `message.moderate` | Room; owners/designated moderators; moderating others' messages, not impersonated edits |
| `room.delete`, `room.restore` | Room; owners |
| `server.delete`, `server.restore`, `server.retention.manage` | Server; server owners |
| `roles.manage` | Server or room; owners, safely delegatable |

Every grant/revoke of a role, ownership seat, or moderator capability must also append to the [phase 14 role-history log](INDEX.md#phase-14) in the same transaction once that phase lands. Design role records with stable IDs so the log can reference them.

Blocking exceptions and recipient eligibility are defined in [phase 15](INDEX.md#phase-15), not by role names alone. A stored block preference remains intact when its effect is suspended; the exception applies only within the protected authority's scope. A nonmember administrator does not receive private-room message keys before permanent membership or announced temporary entry. The role model distinguishes server-wide moderators, room-scoped moderators, and separate ownership seats.

Use repository-consistent final names. Do not expose future voting controls; deletion and private-room capabilities must not imply unimplemented features are available.

## Authorization and category integration

- Delegate role administration only with protected ceilings. Validate every affected capability and member before mutation; prevent broader scopes, ownership changes, self-escalation including removal of a deny, editing protected owner assignments, and expanding the delegate's own ceiling. Owners alone change protected ceilings.
- `room.read` is derived, not an independently editable per-role or per-member deny: active server members can read every ordinary open room, and every permanent member of an active private room can read it. Membership admission grants private-room read atomically. Reject role or policy edits that would leave a private-room member without read; explicit leave/removal remains a separate action. A read grant cannot create private-room membership, bypass a required invitation acceptance, restore history keys, or override a sender's block.
- Sending and moderating ordinary room messages require effective read plus the corresponding write or `message.moderate` permission. A read-only open room allows writing for effective message moderators and scoped owners, subject to explicit write denies; unrelated administrative permissions do not qualify. An ordinary writer exception must be room-scoped; a server-only writer grant does not defeat the room's read-only default.
- Gate category creation, rename/delete, shared ordering, and moving/ordering existing rooms using the single server-scoped `category.manage` evaluator. Selecting a category when creating a room requires `room.create`, not category management; personal sorting/collapse requires neither.
- Keep category organization separate from room ACLs and DMs. Persist configured allow/deny decisions, including stored owner denies even when ownership produces an effective allowance. If standalone stored category decisions exist, migrate them atomically and idempotently; never reset an explicit denial. The shared evaluator is the only authority after migration.
- When private rooms arrive, restricted managers must not receive hidden room IDs, names, ciphertexts, counts, activity, or membership. Category-wide deletion always requests a destination and may move unseen rooms without disclosing occupancy. Use revision-checked visibility-scoped moves/reorders merged server-side; direct moves require visibility.
- Persist policies, roles, bindings, overrides and revisions; serialize authorization-affecting writes, commit before publishing, and prevent stale sends/snapshots crossing a completed revocation. Signed mutations bind scope, target, revision and changed fields.

## Administration UI

Provide separate server-settings and room-settings editors. Server settings manage server roles and overrides; room settings manage room roles/overrides and display inherited decisions without silently changing server roles. Show read access as derived from visibility and membership instead of offering a read-deny control. Support custom role create/rename/delete, assignment, tri-state member overrides, and effective permission/source display, including owner bypass and mandatory boundaries. Link the entry points from [phase 11](INDEX.md#phase-11--permission-and-membership-controls).

Keep identity/status indicators consistent with [phase 12c ownership UI](INDEX.md#phase-12c), but distinct by authority type and scope. Use explicit owner and moderator labels (for example, Server owner, Room owner, Server moderator, Room moderator); never collapse them into a generic “admin” status. Ownership is a protected seat, while moderator status comes from an explicit designated role—not merely a raw capability grant. A person may hold both and should see both states. Identify inherited server authority in a room context, and do not rely on color alone.

Every user may inspect their own eligible effective permissions; only authorized administrators may inspect/edit others. Submit each committed edit immediately, show pending/error/success only after commit, handle stale policies, and confirm role deletion with affected assignments. Gate grants of moderation authority until [consented-note previews](INDEX.md#phase-15c) are ready. Enforce all protected-owner and delegation restrictions server-side. Accessible keyboard/touch controls, labeled tri-state choices, responsive layouts, and screen-reader status are required.

## Verification

Test authorization matrices, default grants, deny precedence, ownership and mandatory boundaries, role changes affecting multiple users, delegation ceilings, self-escalation, category decisions across restart, settings privacy, immediate writes, stale conflicts, tampering, and mobile/keyboard interaction. Run focused Go/client tests then affected suites; update current docs. Remove phase-obsolete code after caller migration and compatibility verification, preserving unrelated work.
