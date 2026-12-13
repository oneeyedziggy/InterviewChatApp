# Phase 11: Workspace and menu organization

> **Depends on:** [phase 10](./phase-10-accessible-primitives.md). **Unblocks:** [phase 13b](./phase-13b-permission-editors.md), [phase 16b](./phase-16b-private-room-release.md), and [phase 18](./phase-18-deletion-and-recovery.md) (deletion UI).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.
> The `menu-ux` skill summarizes this phase's rules for day-to-day UI changes. Update both together.

## Single desktop visual proposal

[View the rough light-mode mockup](./assets/rough-desktop-mockup.png), generated from the supplied current-state screenshot. It retains the server rail, rooms, empty conversation, composer, and people panel, while adding a room header, clearer empty state, room action menus, hidden-room access, and a quieter settings entry. This is a conceptual reference, not a working interface or an accessibility assessment.

The generated image has artifacts that are **not** part of the proposal: duplicate invite controls and room-creation controls, a dark active server tab that does not share the adjacent workspace surface, and invented subtitle/user text. Use one discoverable invite action and one room-creation entry, preserve the existing server-tab attachment and matching surface, and use actual application data and copy. Assess contrast, interaction, responsiveness, and alternate themes in the existing verification work.

## Confirmed menu and layout corrections

These are systematization requirements, not a broader redesign:

- Keep System / Light / Dark visible at the top right. Settings stays anchored to the bottom right, outside scrolling content.
- Use Settings > Appearance for theme family, effects, and accessibility preferences; do not duplicate the top-level mode selector inside it.
- Give composer and footers consistent token-based bottom insets, removing the mockup's uneven spacing.
- Match the selected server tab's background exactly to the room-list panel and preserve their edge attachment.
- Keep one Invite people entry in the conversation header, with both create and manage flows reachable, and one Add room entry.
- Make the existing collapsible server rail explicit with a visible collapse/expand control, accessible state, and a usable compact mode.

## Workspace composition and action hierarchy (original 1D)

- Add useful no-server and empty-conversation states, a desktop conversation context header, and clearer create/join affordances.
- Group server administration, people, and personal appearance/account settings intentionally. Demote build/architecture details and sign-out from primary-task prominence.
- Follow the confirmed menu plan: mode selector at top right, bottom-anchored Settings > Appearance, one workspace invite entry, shared bottom spacing, and an explicit collapsible-server-rail affordance.
- Replace room X ambiguity with explicit Hide room, Undo, and discoverable Hidden rooms recovery. Keep hide, leave, and delete distinct.
- Make typography/density/row shapes consistent; improve selected/unread indicators without relying solely on color.
- Keep the mobile panel model initially, but provide destination-labelled navigation and predictable keyboard/focus behavior. Preserve internal scrolling and visible composer.
- Preserve friendly server labels across switching/unlocking; address this observed continuity issue in a separate focused behavior patch rather than hiding it in token migration.
- Use plain-language encryption help and consistent authentication vocabulary without silently changing authentication behavior.

Owning files: [server rail](../../src/components/ServerTabsPanel.tsx), [rooms](../../src/components/home/HomeLeftPanel.tsx), [conversation](../../src/components/home/HomeCenterPanel.tsx), [people/settings](../../src/components/home/HomeRightPanel.tsx), [user rows](../../src/components/UserListPanel.tsx), [invites](../../src/components/InviteDialog.tsx), [message rendering](../../src/components/home/MessageThread.tsx), [login](../../src/pages/login.tsx), [server membership persistence](../../src/utils/serverRegistry.ts).

## Audit requirements addressed here

Findings 3 (empty states), 4 (hierarchy grouping), 5 (hide vs leave vs delete), 7 (mobile navigation) and 8 (authentication vocabulary); see the [full findings](./phase-09-design-brief-and-tokens.md#ux-audit-findings).

## Menu organization and layout plan

Status: agreed design direction, not implemented UI.

### Purpose and precedence

Systematize the existing interface rather than treat the [generated mockup](./assets/rough-desktop-mockup.png) as a redesign specification. The confirmed organization below overrides mockup omissions, duplicates, and spacing artifacts. Preserve existing chat behavior, security boundaries, categories, and navigation capabilities.

### Placement and hierarchy

```text
Server rail
  Servers / Collapse servers control
  Server tabs
    Actions for [server]
      Server settings
        Permissions and roles [phase 13b]
        Server members and invitations [phases 13b, 16a]
      Leave server
      Delete server [phase 18; owner only]
  Add a server
    Existing create/join flow

Rooms panel
  Rooms / Add room
  Existing room/category navigation and Direct Messages
  Actions for [room]
    Room settings
      Permissions and roles [phase 13b]
      Members and room invitations [phases 13b, 16a]
      Visibility: open / invite-only [phase 16b]
    Hide room
    Delete room [phase 18; eligible ordinary rooms only]
  Hidden rooms / Restore

Conversation header
  Current room and server context
  Invite people [one workspace entry point]
    Create invite [explicit action]
    View/manage existing invites
    View/copy a link and its existing metadata

Right panel, top
  Theme: System | Light | Dark
  People, presence, and existing user actions
  Existing join requests and voting controls

Right panel, bottom-anchored footer
  Settings
    Appearance
      Theme family [phase 33]
      Density [when supported by the shared component recipes]
      Accessibility overrides
      Decorative effects [phase 35; opt-in]
      Import/export theme [phase 34]
    About / diagnostics
      Build information
      Architecture diagrams
    Sign out
```

The tree specifies destinations, not a requirement to nest a separate flyout for every grouping. Appearance is a submenu under Settings; its controls may open a named settings surface rather than an unwieldy stack of flyouts. Do not invent account-management operations or change user/key-transfer behavior as part of this reorganization.

### Permission and membership controls

- Keep server-role administration in server settings and room-role administration in the selected room's settings. A room editor shows inherited server permissions without silently changing them. Link to the [capability contract and editor requirements](./phase-13-permissions-and-roles.md#administration-ui).
- Place member lists and room-specific invite/accept/manage actions in the selected room's membership surface. They must not create another workspace-level Invite people control; preserve the single server invite entry in the conversation header.
- Show effective permissions and their source. Room read access is derived from open-room/server membership or private-room membership, not an independently editable read-deny toggle.
- Before an ordinary action grants moderation or explicit co-ownership, show applicable consented encrypted block notes and a clear warning that reports are voluntary and incomplete. The warning is not a veto. The first-owner/room-creator bootstrap is the documented exception.
- Distinguish private status, permanent membership, and temporary administrator presence with accessible text/icons. A nonmember administrator's name-only discovery does not imply access to messages or member lists; announced temporary entry is a separate, attributed action ([phase 17](./phase-17-temporary-owner-access.md)).
- Keep permission, membership, and moderation controls contextual, accessible by keyboard and touch, and permission-checked by the server. Hiding an action is never authorization.

#### Theme selection

- Keep System / Light / Dark visible at the top right of the right-hand panel; do not hide this mode selector inside Settings.
- Appearance contains family and richer preferences, not another competing mode selector. Mode and family are independent settings.
- System follows the operating system. Explicit Light/Dark persists through the existing preference mechanism; changes apply to the entire interface, including open overlays, without remounting chat.
- The selected option is exposed programmatically and visually without color alone. Use one labelled, keyboard-operable selection pattern.
- On mobile, keep the selector at the top of the existing People panel rather than introducing a new overlay solely to make it globally visible.

#### Settings and bottom spacing

- Anchor Settings to the bottom of the right panel, outside the scrolling people/request content. It must not drift upward when content is sparse or be pushed below the viewport when lists grow.
- Open the footer menu toward available space and keep it within the viewport. Appearance remains reachable by keyboard, touch, and pointer.
- Use a shared bottom-inset spacing token for the composer and panel footers. Align their outer bottom edges where they share the desktop baseline; do not force unrelated controls to have equal heights.
- Use shared internal padding/gap tokens rather than arbitrary margins or empty spacer blocks. Preserve safe-area clearance on devices that need it.
- Retain independent list scrolling and working join-request controls; avoid an accidental full-page scrollbar or footer overlap at short heights and text zoom.

#### Server drawer and selection

- Show a persistent, explicit collapse/expand affordance at the server rail edge/header. Expanded labels include Servers and the direction cue; compact mode retains a visible expand control with an accessible name.
- Expose expanded/compact state and the controlled region accessibly; distinguish collapse from selecting a server or opening its actions.
- Preserve the existing compact-rail behavior rather than replacing it with a modal drawer. Server navigation must remain available.
- The selected server tab uses the exact same resolved surface as the adjacent room-list panel and touches it without a visible gap. Preserve desktop right-edge and mobile bottom-edge attachment.
- Selection also has a non-color cue and an accessible current-state indication. Keep the attachment in expanded and compact states, light/dark, and supported theme families.

#### Invites and other contextual actions

- Render only one Invite people entry in the active workspace, in its header; remove the mockup's duplicate sidebar invitation.
- Keep both invite creation and existing invite management reachable from that entry. Opening it does not itself create an invite; creation requires the explicit Create invite action.
- Mobile exposes the same entry in the active conversation header; do not render duplicate visible copies within that view.
- Keep room actions with rooms, server actions with servers, and user actions with users. Preserve current action capabilities and confirmations during component migration.
- New delete commands remain separate, permission-checked work. Do not relabel Hide room as Delete room or Leave server as Delete server.
- Keep one Add room entry rather than the mockup's simultaneous header action and permanent creation form.

### Interaction assertions

- Opening a menu exposes its relationship/state and moves focus appropriately. Menu keyboard navigation works; Escape closes the current submenu/menu level and restores focus appropriately, including the root trigger when the root closes.
- Pointer and touch operation do not require hover. A collapsed rail still exposes server names and their action triggers to assistive technology.
- Dialogs opened from menus have distinct names, contain focus, prevent background interaction, and restore focus to the appropriate surviving trigger.
- Pending operations prevent duplicate submissions and report failures explicitly. Menu refactoring must not silently change mutation or confirmation behavior except for the explicitly described invite entry flow.
- Personal accessibility overrides outrank theme decoration. Theme labels never waive contrast, keyboard access, or flashing safety.

### Verification assertions

1. The top-right mode selector remains visible with an empty and a long people list; Settings remains bottom-anchored in both.
2. Composer and footer bottom insets resolve from the shared spacing token; verify desktop alignment within one CSS pixel after layout settles.
3. Selected-tab edge contact remains within one CSS pixel and computed background matches the room-list surface in desktop/mobile, light/dark, and expanded/compact states. Extend the existing responsive server-control coverage rather than duplicate it.
4. Exactly one Invite people entry and one Add room entry are exposed per active workspace view. The invite entry reaches create, existing-list, view, and copy flows without creating an invite merely by opening.
5. Settings > Appearance is reachable by keyboard and touch; mode selection remains directly reachable outside Settings. Verify focus restoration, dismissal, and submenu behavior.
6. Expanded and compact server navigation have a visible toggle, correct state/name, accessible server actions, and unchanged navigation/unread behavior.
7. Test a short viewport, long lists/labels, 200% text zoom, narrow-screen reflow, and safe-area clearance. Footer/menu/composer must not overlap or become unreachable.
8. Check rendered contrast, focus visibility, target size/spacing, forced colors, and reduced motion. A static image is not evidence that these assertions pass.

### Delivery order

- Publish this organization and its assertions before workspace component migration.
- Apply shared tokens and accessible primitives, then implement the confirmed placements and remove duplicates.
- Validate the static light/dark foundation before adding alternate families, portability, or effects.
- Keep permanent deletion and durable ownership in their separately approved behavioral workstream.
