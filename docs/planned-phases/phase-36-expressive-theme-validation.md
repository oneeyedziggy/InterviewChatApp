# Phase 36: Expressive-theme validation

> **Depends on:** [phase 35](INDEX.md#phase-35).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.

## Validate and document expressive-theme capability (original 2D)

- Test portable round-trip, schema upgrades, malformed imports, unsupported effect IDs, explicit rejection, persistence failure, Undo, and recovery.
- Test user-preference precedence over server recommendations, light/dark resolution, cross-tab theme updates, disabled effects, forced colors, reduced motion, and keyboard navigation.
- Repeat actual conversation/invite/administration workflows across representative families, dense/long-text fixtures, and mobile/zoomed layouts.
- Test background/foreground contrast across pattern and animation extremes; record a reproducible performance baseline before setting effect budgets.
- Document supported capabilities and residual sensitivity without self-certifying whole-product accessibility.

**Exit gate:** multiple genuinely different themes and portable custom themes work through one system, with safe opt-in effects and accessible static recovery.

**Exit gate:** multiple genuinely different themes and portable custom themes work through one system, with safe opt-in effects and accessible static recovery.
