# Phase 11: Menu and list systematization

## Completion record

- Added and maintained a representative inventory of menus, context actions, settings, disclosures, navigation, and content lists.
- Moved workspace invite create/manage/copy actions to the conversation header as the sole workspace invite entry.
- Kept theme selection at the People-panel top and retained anchored secondary settings behavior.
- Added focused menu/dialog tests and preserved the server-tab edge-contact and list-geometry checks.

> **Depends on:** [phase 10](../planned-phases/INDEX.md#phase-10). **Unblocks:** [phase 13b](../planned-phases/INDEX.md#phase-13b), [phase 16b](../planned-phases/INDEX.md#phase-16b), and [phase 18](../planned-phases/INDEX.md#phase-18) (deletion UI).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). The existing [`menu-ux` skill](../../.github/skills/menu-ux/SKILL.md) summarizes this phase for day-to-day changes; keep them in sync.

## Goal and boundaries

Post-completion user-directed change: workspace invite creation and management
are in the People panel beside Users, above the list. The mobile conversation
uses its navigation header instead of a second conversation header. Earlier
completion notes describing the conversation-header placement are historical.

Establish a coherent, accessible system for menus throughout the app, including contextual actions, settings, popovers and nested menus. Start from actual tasks and existing behavior, not a particular screenshot or a prescribed catalog of menu items. Audit other list displays for consistency appropriate to their purpose, without treating every list as a menu or forcing unrelated interactions into the same component.

The [workspace visual brief and conceptual mockup](../planned-phases/INDEX.md#phase-09--workspace-reference-and-composition) belong to phase 09; [phase 10](../planned-phases/INDEX.md#phase-10) owns foundational accessibility primitives, and [phase 19](../planned-phases/INDEX.md#phase-19) verifies the integrated design. This phase consumes those foundations and owns the cross-app menu system and its application. Preserve chat behavior, navigation, security boundaries, categories, confirmations and supported actions; behavioral changes remain separate, explicitly approved work.

## Inventory and design decisions

### Current implementation inventory

| Surface | Semantics | Placement or exception | Shared behavior |
| --- | --- | --- | --- |
| Server tab overflow | Command menu | Per-server; add server remains a direct rail action | Context-menu styling plus shared close-event behavior |
| Room/category overflow | Disclosure-style or command controls | Object actions remain in the room/category rows | Domain mutations stay local; dialogs own confirmation |
| Message overflow | Command menu | Object actions remain on the message | Shared context-menu surface and confirm popover |
| People user overflow | Command menu | Object actions remain on the user row; ownership badges and user-target co-owner actions live here | Shared context-menu surface, ownership dialog and confirm popover |
| Invite create/manage/copy | Workspace action surface | People panel beside Users, above the list | Invite domain component owns create, list, copy and revoke |
| Theme mode | Segmented selection | Top of People panel; never duplicated in Settings | Shared theme controller and system/light/dark persistence |
| Settings, architecture diagnostics, sign out | Anchored secondary actions | Bottom of the independently scrolling People panel | Preserve secondary placement and sign-out confirmation behavior |
| Room/category list and People list | Ordinary navigation/content lists | Not ARIA menus; preserve distinct selection and content semantics | Shared layout and density tokens, with context-specific virtualization and actions |

The inventory favors incremental reuse: shared overlay focus/dismissal and a shared menu surface where the interaction is genuinely a command menu, while ordinary lists and disclosures retain navigation/content semantics.

- Inventory existing menus, context actions, settings surfaces, popovers and their triggers across the application, not only the workspace. Record their purpose, scope, trigger, input methods, focus/dismissal, states, existing implementation, and any inconsistencies or inaccessible behavior. Include current and planned surfaces without implementing future features early.
- Also inspect navigation, people, rooms, messages, settings and other list displays. Compare labeling, row anatomy, density, selection, truncation, scrolling, status, empty/loading/error states and actions in context. Record which similarities warrant shared tokens or components and which differences are intentional; do not convert navigation or content lists into ARIA menus.
- Establish a compact set of patterns for action menus, context menus, selection controls, disclosures, settings surfaces and ordinary lists. Choose semantics and keyboard behavior according to the actual task; a popup is not automatically a menu, and selection is not necessarily a command. Avoid listbox options containing interactive buttons or links.
- Apply consistent naming, grouping, ordering, icon usage, separators and destructive-action treatment. Prefer recognition over recall, clear object scope, visible state and recovery; avoid hover-only discovery and unnecessary nested flyouts. Explain intentional exceptions when context demands them.
- Identify repeated anatomy and behavior that genuinely share a contract. Reuse phase 10 primitives and shared tokens, and extract common menu/row/trigger helpers where they reduce duplication without erasing semantics, state ownership, permissions, performance, virtualization or distinct functionality. Keep domain actions and mutations with their owners; do not create a universal component merely because surfaces look alike.
- Document the inventory, chosen patterns, reuse decisions, exceptions and migration priorities alongside the implementation. Preserve public interfaces and migrate incrementally, with focused tests for changed behavior.

## Menu organization and layout plan

Status: agreed action-placement constraints, not a pixel-perfect layout or a requirement to use flyouts for every grouping. Evaluate new surfaces using the principles above; changes to these agreed placements need explicit approval. The [workspace composition brief](../planned-phases/INDEX.md#phase-09--workspace-reference-and-composition) owns broader layout details.

- Keep actions with their object: server actions on servers, room actions on rooms, and user actions on users. Avoid duplicate entry points in the same view.
- Server settings contain server permissions/roles and member/invite management; leave and owner-only delete remain distinct. Room settings contain room permissions/roles, members/invites and visibility; hide and eligible-room delete remain distinct, with discoverable hidden-room restore. Server authorization remains mandatory.
- Keep workspace invite creation and management in the People panel beside Users, above the list, and one Add room entry. Opening invite management does not itself create an invite. Room-specific invitations remain in that room's membership/settings surface.
- Keep System / Light / Dark visible at the top of the People panel, including mobile. Settings is anchored below its scrolling content; Appearance contains family, density when supported, accessibility overrides, opt-in effects and theme import/export, but not a duplicate mode selector. About/diagnostics and sign out remain secondary settings actions.
- Retain existing capabilities and confirmations; do not invent account-management operations or alter key transfer. New permanent deletion remains separately permission-checked work in [phase 18](../planned-phases/INDEX.md#phase-18).

### Permission and membership controls

- Separate server-role administration from the selected room's role editor; show inherited server decisions and their source without silently changing them. Room read is derived from server/room membership, not an editable read-deny control. See the [editor contract](../planned-phases/INDEX.md#phase-13--administration-ui).
- Place member lists and room-specific invite/accept/manage actions in the selected room's membership surface, without another workspace-level invite entry.
- Before ordinary grants of moderation or explicit co-ownership, show applicable consented encrypted block notes and warn that reports are voluntary and incomplete, not a veto. The first-owner/room-creator bootstrap is the documented exception.
- Distinguish private status, permanent membership and announced temporary administrator presence. Nonmember name-only discovery does not grant access to messages or member lists; temporary entry is separately attributed ([phase 17](../planned-phases/INDEX.md#phase-17)). Server-side permission checks, not hidden controls, enforce access.

## Interaction and accessibility contract

- **Post-completion stylesheet ownership:** menu/list geometry, viewport bounds, responsive panels, independent scrolling and server-tab attachment belong to [neutral defaults](../../src/styles/defaults/index.css). [Theme families](../../src/styles/themes/blue-ink/index.css) keep contextual colors separate from cosmetic shapes and typography; they inherit defaults without depending on blue-ink. Preserve the active tab's matching panel color through the shared semantic variables. File extraction must preserve cascade, supported states and existing interactions; see the [phase 09 ownership addendum](../planned-phases/INDEX.md#phase-09--stylesheet-ownership-addendum).
- Follow the appropriate phase 10 primitive and WAI-ARIA pattern, including correct roles, names, state, focus movement and keyboard navigation. Provide pointer, touch and keyboard access; do not require hover. Open overlays toward available space and keep them reachable at narrow widths, zoom and short heights.
- For actual menus, Escape closes the current level and restores focus appropriately, including the root trigger when the root closes. Dialogs opened from menus have distinct names, contain focus, prevent background interaction and return focus to an appropriate surviving trigger; destructive dialogs initially focus Cancel.
- Keep dialog titles and section headings concise and non-redundant. Use an accessibly named header close icon rather than a separate Close footer row, and keep task actions together in one clear row. At narrow widths, preserve usable targets and reachability without clipping or obscuring actions.
- Keep adjacent names, labels, and status markers visibly separated using shared spacing; do not rely on accidental whitespace or allow text to run together.
- Expose selected, checked, disabled, expanded and pending states as appropriate, including a non-color cue. Preserve explicit error reporting, existing confirmation semantics and duplicate-submission protection.
- Keep lists usable with long labels and empty, populated and changing data; preserve independent scrolling, virtualization and context-specific navigation. Do not imply that different list types share keyboard semantics merely because they share styling.
- Follow phase 09 tokens and phase 10 accessibility requirements across themes, including visible focus, contrast, target sizes, forced colors and reduced motion. Personal accessibility overrides outrank decoration.

## Skill deliverable and indices

The menu `SKILL.md` already exists as [`menu-ux`](../../.github/skills/menu-ux/SKILL.md); extend it rather than creating a parallel skill. As part of phase implementation, update it to guide inventory, pattern selection, consistency, appropriate reuse and list-specific exceptions, linking back to this phase for detail. Keep the skill concise and actionable, not a copy of the full plan.

Ensure the skill remains discoverable in [AGENTS.md](../../AGENTS.md) and the [`plan-index` routing table](../../.github/skills/plan-index/SKILL.md), including menu and relevant list work. Update these indices and the [phase index](../planned-phases/README.md) whenever the scope or routing changes. Keep existing placement and safety guidance synchronized.

## Verification and delivery

1. Inventory all relevant surfaces and demonstrate at least representative context, settings and nested-menu flows plus distinct list use cases. Record justified non-shared patterns as well as reuse; no arbitrary target for component consolidation.
2. Test keyboard, pointer, touch and screen-reader semantics for the pattern used, including submenu dismissal, dialog focus restoration, inaccessible/disabled actions, pending and error states, and existing confirmation/mutation behavior.
3. Exercise long labels/lists, empty and populated states, narrow screens, short viewports, 200% zoom, supported themes, forced colors and reduced motion. Verify no obscured or unreachable controls and preserve scrolling/virtualization.
4. Verify the agreed placement constraints, including single invite/add-room entry points and no invite creation on opening. Extend existing relevant tests rather than duplicating coverage; [phase 19](../planned-phases/INDEX.md#phase-19) checks integrated workspace geometry and accessibility.
5. Deliver inventory and pattern decisions first, then reuse/migration in reviewable increments. Update the skill and indices as the system is established; do not mix permanent deletion, ownership or unrelated behavioral changes into the refactor.

## References

- [WAI-ARIA Authoring Practices: menu and menubar](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/) and [menu button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/): behavior for actual command menus.
- [WAI-ARIA Authoring Practices: listbox](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/): selection semantics and limitations around interactive content in options.
- [Nielsen Norman Group: 10 usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/): consistency, recognition, feedback, error prevention and user control as design heuristics, not substitutes for accessibility requirements.
