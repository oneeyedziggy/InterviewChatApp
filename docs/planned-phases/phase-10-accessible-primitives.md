# Phase 10: Accessible primitives

> **Depends on:** [phase 09](./phase-09-design-brief-and-tokens.md). **Unblocks:** [phase 11](./phase-11-workspace-and-menu-organization.md).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.

## Accessible component contracts (original 1C)

- Consolidate Button/IconButton, Field/Input/TextArea, Dialog/AlertDialog, Menu/Popover, segmented selection, status/badge, and notification patterns.
- Use Radix selectively for overlay/focus/menu behavior; keep native semantic controls where sufficient. Preserve existing public props, event callbacks, element IDs, and directly dependent tests during migration.
- Replace divergent modal/native-confirm implementations with one accessible contract: unique names/descriptions, inert background, focus containment/restoration, keyboard navigation, Escape behavior, explicit pending/errors, and safe destructive initial focus.
- Associate validation errors with their controls; give icon-only controls names and adequate targets. Standardize focus rings.
- Keep CSS variables as the shared runtime interface for both styled-components and retained utility/layout CSS. Avoid a general arbitrary-style-prop abstraction unless real repeated use justifies it.

Owning files: [AppModal](../../src/components/AppModal.tsx), [in-page dialogs](../../src/components/InPageDialogHost.tsx), [confirm popover](../../src/components/ConfirmPopover.tsx), [Input](../../src/components/Input.tsx), [layout primitives](../../src/components/home/LayoutPrimitives.tsx), [context-menu styling](../../src/components/styled/ContextMenu.ts).

## Audit requirements addressed here

- **Modal behavior (audit finding 1):** focus currently escapes invite management, and Escape does not dismiss it. One dialog contract covers names and descriptions, an inert background, focus containment and restoration, and Escape. Destructive dialogs initially focus Cancel.
- **Density and shape (audit finding 6):** body text 15?16px and metadata 13?14px. Use 44px comfortable targets, never below the 24px minimum, and radii of 4/6/10.
- See the [full findings](./phase-09-design-brief-and-tokens.md#ux-audit-findings).
