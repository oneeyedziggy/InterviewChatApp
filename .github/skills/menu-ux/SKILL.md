---
name: menu-ux
description: Keeps menus, action placement, and navigation consistent across the app. Use when adding, moving, renaming, or removing any button, menu item, context menu, dialog entry point, settings item, or navigation control.
---

# Menu and action placement

Source of truth: [phase 11 ? menu organization](../../../docs/planned-phases/phase-11-workspace-and-menu-organization.md#menu-organization-and-layout-plan). If you change placement, update that section in the same change.

## Placement

- **Server rail:** Servers + collapse/expand control; server tabs with per-server actions (Server settings, including permissions/roles and member/invite management; Leave server; Delete server ? owner only); Add a server.
- **Rooms panel:** Rooms + one Add room entry; rooms/categories/DMs; per-room actions (Room settings, including permissions/roles, members/invites, and open/invite-only visibility; Hide room; Delete room ? eligible rooms only); Hidden rooms with Restore.
- **Conversation header:** room/server context; one workspace Invite people entry (create invite is an explicit action; also view/manage/copy). Room invitations remain in that room's membership/settings surface.
- **Right panel top:** System | Light | Dark (always visible, never duplicated in Settings); people, presence, user actions, join requests/votes.
- **Right panel bottom (anchored, outside scrolling):** Settings ? Appearance (family, density, accessibility, effects, import/export), About/diagnostics, Sign out.

## Rules

- Actions live with their object: room actions on rooms, server actions on servers, user actions on users. No duplicate entry points in the same view.
- Keep server-role and room-role editors separate; show inherited policy without silently editing it. Read access is derived from server/room membership, not a configurable deny. See the [phase 11 menu plan](../../../docs/planned-phases/phase-11-workspace-and-menu-organization.md#permission-and-membership-controls) and [phase 13 editor contract](../../../docs/planned-phases/phase-13-permissions-and-roles.md#administration-ui).
- Distinguish private status, permanent membership and announced temporary administrator presence. Nonmember administrative discovery does not imply access to messages or member lists.
- Hide ? leave ? delete; never relabel one as another. Destructive actions are permission-checked server-side; hiding a control is not authorization.
- Menus: keyboard navigable, Escape closes one level and restores focus, no hover-only access, open toward available space. Dialogs from menus contain and restore focus; destructive dialogs focus Cancel first.
- Selected server tab shares the room-list surface and touches it (right edge desktop, bottom edge mobile), with a non-color current-state cue.
- Shared bottom-inset token for composer and footers; preserve internal scrolling and flex `min-height: 0`.
- Verify with the assertions in phase 11 and extend `e2e/responsive-server-controls.spec.ts` rather than duplicating it.
