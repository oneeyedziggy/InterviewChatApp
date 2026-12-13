---
name: ux-design-standards
description: Standing visual design and accessibility principles for any UI change. Use when creating or restyling components, choosing colors/typography/spacing, adding empty states or copy, building themes or effects, or reviewing UI screenshots.
---

# UX design standards

Details: [phase 09](../../../docs/planned-phases/phase-09-design-brief-and-tokens.md) (brief, tokens, audit findings), [phase 10](../../../docs/planned-phases/phase-10-accessible-primitives.md), [phase 19](../../../docs/planned-phases/phase-19-design-foundation-verification.md), themes [33?36](../../../docs/planned-phases/phase-33-alternate-theme-families.md).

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
