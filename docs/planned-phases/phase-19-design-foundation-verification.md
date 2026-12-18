# Phase 19: Design foundation verification

> **Depends on:** [phase 18](INDEX.md#phase-18) (deletion UI and permissions), [phase 11](INDEX.md#phase-11), [settings shell](INDEX.md#phase-12d), [server menus](INDEX.md#phase-12g), and [zero-server onboarding](INDEX.md#phase-12h). **Unblocks:** expressive themes ([phase 33](INDEX.md#phase-33)).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.

## Document and verify the foundation (original 1F)

- Provide a small component showcase/state matrix; use Storybook only if justified by the component inventory.
- Document token ownership, supported DTCG types and alias rules, app-specific recipes, component anatomy/variants, accessibility behavior, theme lifecycle, and the distinction between hide/leave/delete.
- Verify that both modes resolve all required roles and generate deterministic CSS/runtime values from the same input. Cover invalid units, alias cycles, and missing references with focused fixtures.
- Run narrow colocated client tests first, then full client/Go suites as applicable. Use the existing root-mounted isolated Playwright fixture for browser workflows.
- Re-capture registration, no-server, create/join, rooms, invite create/view/manage/copy, hide/restore, permanent deletion and failures, server switching, mobile panels, light/dark, and collapsed navigation.
- Review before/after screenshots against the working prompt with the same viewport and comparable data. Preserve the active-tab contact and surface assertions in [responsive-server-controls.spec.ts](../../e2e/responsive-server-controls.spec.ts). Record where the layout, copy, or contrast was revised and why.
- Verify menu organization assertions: top-right mode selection, bottom-anchored settings with independently scrolling content, matched bottom insets, single invite/room-creation entries, and accessible collapse/expand state. Exercise keyboard/submenu focus and short/zoomed layouts.
- Verify the settings gear and its temporary separate Logout action as specified in [phase 12d](INDEX.md#phase-12d). Coordinate local notes and aliases with [phase 18a](INDEX.md#phase-18a) when available; do not imply that this verification delivers that independent feature.
- Verify workspace invite actions beside Users in the People panel and the single mobile conversation navigation header.
- Verify People ordering by role, display name, recent activity and server join order. Join ordering discloses relative order, not exact join timestamps, to authenticated server members.
- Verify the [phase 11 menu and list system](INDEX.md#phase-11--verification-and-delivery) across representative contexts, including appropriate semantics, reuse exceptions, focus restoration, errors and distinct list interactions. Verify the [phase 09 workspace brief](INDEX.md#phase-09--workspace-reference-and-composition) separately from the mockup: safe-area clearance, visible composer, mobile navigation, meaningful empty states and non-color selection/unread cues.
- Measure composer/footer baseline and active-tab edge contact within one CSS pixel after layout settles; verify the tab's computed surface matches the room-list panel on desktop/mobile, in light/dark and expanded/compact states.
- Verify normal text >=4.5:1, qualifying large text >=3:1, meaningful controls/state graphics >=3:1 using actual composited colors in all states. Do not round failing ratios up.
- Verify focus stays in dialogs, Escape/restore behavior, visible focus, keyboard-only completion, target-size/spacing requirements, 200% text zoom and reflow down to 320 CSS pixels, reduced motion, forced colors, and no accidental document overflow.
- Use existing crypto/identity/DM/deduplication regression coverage to confirm structural work did not change those invariants.

**Exit gate:** the existing static theme is cohesive across the full interface, the measured accessibility failures are fixed, destructive operations have real persisted permissions and recovery/error behavior, and theme switching preserves chat state.

**Exit gate:** the existing static theme is cohesive across the full interface, the measured accessibility failures are fixed, destructive operations have real persisted permissions and recovery/error behavior, and theme switching preserves chat state.

## Delivery notes

- Keep foundational refactoring, UX behavior changes, ownership migration and deletion operations in separate reviewable changes.
- Add only narrowly relevant tests. Do not use theme work to fix unrelated pre-existing issues.
