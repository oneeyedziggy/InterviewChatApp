# Phase 12d: Settings shell

**Depends on:** [phase 10](../planned-phases/INDEX.md#phase-10) and [phase 11](../planned-phases/INDEX.md#phase-11). This is the first actionable phase; it can proceed independently of later role and platform work.

## Scope

- Add an accessibly named Settings gear in the People/right-panel footer beside the existing Logout action. Open a functional, dismissible settings surface with clearly identified future sections; do not present placeholders as working settings.
- Temporarily keep Logout as a separate, single action with its existing behavior. Consolidating it into Settings is a later decision, not part of this phase. This is a temporary exception to phase 11's intended final action placement.
- Keep System/Light/Dark at the top of the People panel without duplication. Preserve the footer, independently scrolling sections, chat state, responsive navigation and existing actions.
- Reuse appropriate shared primitives; choose semantics for the actual interaction, not an ARIA menu role by default. Support keyboard, touch, accessible name and state, Escape/close and focus restoration; make the surface reachable at narrow/short sizes and zoom.

## Decisions and verification

Choose concise section labels and the surface's interaction pattern before implementation. Do not invent account-management operations or enable unimplemented settings. Test the gear and surface, focus and dismissal, mobile/desktop layouts, theme control, independent scrolling and unchanged Logout behavior. Include the surface in [phase 19](../planned-phases/INDEX.md#phase-19) verification.
