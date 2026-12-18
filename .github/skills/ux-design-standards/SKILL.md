---
name: ux-design-standards
description: Standing visual design and accessibility principles for any UI change. Use when creating or restyling components, choosing colors/typography/spacing, adding empty states or copy, building themes or effects, or reviewing UI screenshots.
---

# UX design standards

Details: [phase 09](../../../docs/planned-phases/INDEX.md#phase-09) (brief, tokens, audit findings), [phase 10](../../../docs/planned-phases/INDEX.md#phase-10), [phase 19](../../../docs/planned-phases/INDEX.md#phase-19), themes [33?36](../../../docs/planned-phases/INDEX.md#phase-33).

## Process (adapted from Anthropic's frontend-design skill, pinned in phase 09)

1. Ground the design in this product and real content (`UX Workshop`, `#design-lab`, invite expiry) ? not a landing page or generic dashboard.
2. Draft a compact system (palette, type scale, layout) before building; challenge generic defaults.
3. Build through shared tokens and components, never per-screen overrides.
4. Critique the implemented result in settled desktop + mobile, light + dark screenshots; record what changed and why. Remove treatments that hurt navigation, reading or recovery.

## Standing principles (from the UX audit)

- Calm blue-ink workspace: pale-blue/navy surfaces, one blue action accent, cyan only for focus/context, amber warnings, red danger. No decorative gradients, glass, glow, bento, or fake depth in the static theme. Optional themes may be expressive but keep intent and accessibility.
- Three token levels (foundation ? semantic ? component); typed tokens + CSS variables; styled-components + Radix unstyled primitives. No styled-system; no second theme source.
- Accent text tokens are separate from filled-action tokens; every state has matched foreground/fill/border.
- Body 15?16px, meta 13?14px, room heading ~20px; radii 4/6/10; 44px comfortable targets (never < 24px).
- Useful empty states with concrete actions ("Create server", "Join with an invite", "No messages yet"); concrete button copy; no all-caps decoration.
- Group by task: navigation, conversation, people, server admin, personal settings, diagnostics; demote sign-out and build info.
- Mobile: explicit Rooms / Chat / People navigation; visible composer.
- Auth vocabulary: "Sign in" / "Create account"; errors tied to fields with `aria-invalid`.
- WCAG 2.2 AA floor: text ? 4.5:1, large text and UI graphics ? 3:1 on actual composited colors; visible focus; dialogs trap focus and close on Escape; 200% zoom and 320px reflow; reduced motion and forced colors; no hazardous flashing. Never round failing ratios up or self-certify imported themes.
- Theme switching never remounts chat state or transport.

## Implementation guardrails

- Stylesheet entry: `src/styles/globals.css` imports `defaults/index.css` and the selected family under `themes/<family>/index.css`. Keep modules contextual and crosslinked through these imports; new families must not depend on blue-ink.
- Functional defaults own panel/composer sizing, scrolling, responsive navigation, attached-tab geometry, overlay bounds, hit targets and accessibility behavior. Keep coupled dimensions together; do not override these from a visual family.
- Family `colors/` files own palettes, fills and border/focus/shadow colors; `shape/` files own cosmetic borders, radii, spacing and elevation geometry; typography is separate. Split mixed declarations with semantic variables, not duplicate geometry.
- Structural stylesheet changes preserve selectors, specificity, effective cascade, breakpoints, modes and existing values. Compare computed styles and the existing responsive workflows; visual fixes are separate changes.
- Reuse [phase 10](../../../docs/planned-phases/INDEX.md#phase-10) for dialogs, validation, focus and overlay behavior; do not create another native-confirm or ad hoc modal contract.
- Reuse the shared theme controller and CSS variables rather than feature-level colors or duplicated mode state.
- Set theme/storage failures explicitly and visibly; do not silently fall back or discard the user's preference.
- Dialogs: contain focus, close on Escape when pending work allows, restore a surviving trigger, associate names/descriptions/errors, and initially focus Cancel for destructive confirmation.
- Targets: keep comfortable controls at 44px when practical and never below 24px; preserve visible focus and non-color state cues.
- Use shared spacing to distinguish adjacent elements and group related content; give interactive targets enough separation to avoid accidental activation at narrow widths and zoom. See [phase 11](../../../docs/planned-phases/INDEX.md#phase-11) and [WCAG target sizing](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).
- Give button labels deliberate breathing room: use at least 8px vertical and 12px horizontal padding for standard text actions, and a 44px minimum height when practical. Check computed padding and label-to-border clearance on both sides, including secondary buttons and adjacent actions; do not shrink padding to force a layout to fit. Reflow or shorten visible labels while retaining accessible names at narrow widths.
- Before completion, verify settled desktop/mobile captures and narrow/zoomed layouts in light/dark, with forced colors and reduced motion where supported.
