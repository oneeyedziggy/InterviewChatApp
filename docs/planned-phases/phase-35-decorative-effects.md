# Phase 35: Opt-in decorative effects

> **Depends on:** [phase 34](./phase-34-portable-custom-themes.md). **Unblocks:** [phase 36](./phase-36-expressive-theme-validation.md).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.

## Opt-in decorative effects (original 2C)

- Extend the schema with a vetted effect registry: restrained grain/pattern layers, shallow bevels/3D edges, decorative filters, multicolor accents, and controlled animation.
- Review one expressive treatment at a time in the actual workspace. Effects can decorate controls and text (for example a bevel on a button or a moving highlight on a separate decorative layer) without changing the usable label, pointer target, or input behavior. Use motion for clear feedback by default; optional ambient effects must remain controllable.
- Keep semantic text/caret/selection readable and hit boxes stable. Filters and moving layers must not obscure focus, reorder layout, intercept pointers, or distort the only readable text.
- Provide global Disable effects, reduced-motion equivalents, and pause/stop/hide controls where required. Avoid hazardous flashing entirely.
- Mark motion-sensitive curated themes and unverified imports honestly. Warnings do not excuse contrast/keyboard/flashing violations.
- Validate worst-case composited backgrounds and every state/frame range; prefer opaque backing or constrained recipes when proof is otherwise unreliable.
- Lazy-load optional effect assets and ensure decoration does not interfere with message-list measurement/virtualization or typing responsiveness.

### Accessibility policy

**Baseline access cannot be waived by an "experimental" label.**

- Normal text at least 4.5:1; qualifying large text at least 3:1; meaningful control/state graphics at least 3:1 against relevant adjacent colors.
- Validate actual contrast against worst-case patterned/gradient/animated backgrounds and all interaction states. Use opaque semantic backing when verification is otherwise unreliable.
- Preserve keyboard access, readable fields, stable caret/selection, focus visibility, zoom/reflow, and semantic names in every theme.
- Respect `prefers-reduced-motion`, forced colors, and explicit user settings. Provide Disable effects / Pause where appropriate; automatic movement lasting more than five seconds needs pause/stop/hide unless genuinely essential.
- Do not ship hazardous flashing. A warning is not an exemption from flashing/non-interference requirements.
- Label curated themes by relevant capabilities: static, motion-sensitive, reduced-motion available, contrast validated. Imported themes are **unverified**, not self-certified "AA".
- An opt-in "motion-sensitive" label describes residual usability sensitivity even when baseline requirements are met. Never claim overall accessibility from a palette validator alone.
