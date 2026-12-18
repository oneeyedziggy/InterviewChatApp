---
name: menu-ux
description: Keeps menus, action placement, navigation, and shared list patterns consistent across the app. Use when changing buttons, menus, context menus, settings, navigation controls, dialog entry points, or shared list patterns.
---

# Menu and action placement

Source of truth: [phase 11 menu and list system](../../../docs/planned-phases/INDEX.md#phase-11). If you change placement, update its [agreed constraints](../../../docs/planned-phases/INDEX.md#phase-11--menu-organization-and-layout-plan) in the same change.

## Systematization

- Inspect existing menus and comparable lists before adding a pattern. Choose command, selection, disclosure, navigation or content semantics for the task; not every popup or list is an ARIA menu.
- Reuse phase 10 primitives and shared tokens or helpers for genuinely shared behavior and anatomy. Preserve context-specific state, permissions, interactions and virtualization; do not merge unrelated domain functionality for visual uniformity.
- Consider labels, grouping, states, row density, overflow and keyboard/touch behavior across similar surfaces. Document intentional exceptions; preserve distinct interaction models for different list types.

## Placement

- **Server rail:** Servers + collapse/expand control; server tabs with per-server actions (Server settings, including permissions/roles and member/invite management; Leave server; Delete server ? owner only); Add a server.
- **Rooms panel:** Rooms + one Add room entry; rooms/categories/DMs; per-room actions (Room settings, including permissions/roles, members/invites, and open/invite-only visibility; Hide room; Delete room ? eligible rooms only); Hidden rooms with Restore.
- **Conversation header:** room/server context on desktop; the mobile navigation header supplies the room title.
- **Right panel top:** System | Light | Dark (always visible, never duplicated in Settings); workspace invite create/manage actions beside Users, above people, presence, user actions, and join requests/votes. Room invitations remain in that room's membership/settings surface.
- **Right panel bottom (anchored, outside scrolling):** Settings ? Appearance (family, density, accessibility, effects, import/export), About/diagnostics, Sign out. The immediate [settings-shell phase](../../../docs/planned-phases/INDEX.md#phase-12d) temporarily retains the existing separate Logout action beside the gear; do not duplicate it inside Settings.

## Rules

- Actions live with their object: room actions on rooms, server actions on servers, user actions on users. No duplicate entry points in the same view.
- Keep server-role and room-role editors separate; show inherited policy without silently editing it. Read access is derived from server/room membership, not a configurable deny. See the [phase 11 menu plan](../../../docs/planned-phases/INDEX.md#phase-11--permission-and-membership-controls) and [phase 13 editor contract](../../../docs/planned-phases/INDEX.md#phase-13--administration-ui).
- Distinguish private status, permanent membership and announced temporary administrator presence. Nonmember administrative discovery does not imply access to messages or member lists.
- Hide ? leave ? delete; never relabel one as another. Destructive actions are permission-checked server-side; hiding a control is not authorization.
- Menus: keyboard navigable, Escape closes one level and restores focus, no hover-only access, open toward available space. Dialogs from menus contain and restore focus; destructive dialogs focus Cancel first.
- Dialogs: use concise, non-redundant titles and section headings; put an accessibly named close icon in the header instead of a separate Close footer row; keep task actions together in one clear row. Preserve reachability at narrow widths without clipping or obscuring actions.
- Keep adjacent labels and status markers visibly separated with shared spacing; do not let names, status text, or badges run together.
- Selected server tab shares the room-list surface and touches it (right edge desktop, bottom edge mobile), with a non-color current-state cue.
- Shared bottom-inset token for composer and footers; preserve internal scrolling and flex `min-height: 0`.
- Verify menu/list assertions in phase 11 and workspace geometry in phase 19; extend `e2e/responsive-server-controls.spec.ts` rather than duplicating it.

## Implementation guardrails

- Keep menu/overlay bounds, independent scrolling, usable targets and attached-tab geometry in `src/styles/defaults/`. Families under `src/styles/themes/` may change colors and cosmetic shapes, not these interaction/layout contracts.
- Start with the existing surface inventory and classify the control as command menu, selection, disclosure, navigation or content list before choosing markup.
- Menus expose `role="menu"` and `role="menuitem"` only for actual command menus; ordinary rows, navigation and settings remain native buttons, links or disclosures.
- Support Arrow Up/Down, Home/End, Escape and trigger-focus restoration for command menus. Do not rely on hover or pointer-only discovery.
- Open toward available space and keep short/narrow layouts reachable; contain dialog focus and restore the surviving trigger after the dialog closes.
- Preserve object ownership and permissions: server actions stay on servers, room actions on rooms, user actions on users, and no duplicate entry points.
