# Phase 12h: Zero-server welcome and onboarding

Status: Planned before [phase 19](../planned-phases/INDEX.md#phase-19) verifies the no-server state; scope and layout details are open.

## Goal

Make the first authenticated home state clear and welcoming when the user has joined zero servers. Explain what state they are in and guide them toward the two available next steps: create a server or join one with an invite.

The current home route always renders the server rail and the room, conversation, and people panels after authentication. With no server membership or selected room, those panels have little or no useful content. Explore a focused onboarding composition instead of showing the rigid multi-panel workspace in this state.

## Initial direction

- Treat this as the authenticated home after account registration/sign-in/unlock, not a replacement for the authentication form.
- When the account has zero joined servers, replace the empty workspace presentation with a purpose-built welcome/onboarding state. State plainly that the user is signed in but has not joined a server.
- Make the two next actions equally understandable: **Create a server** or **Join with an invite**. Explain that joining requires an invite link; do not imply that the app can search or browse public servers.
- Reuse the existing create-server and invite-join flows. Do not duplicate those actions in the normal workspace once the user has joined a server.
- Transition to the ordinary workspace after a successful create/join. Keep account/settings access and recovery from failed or cancelled actions available.
- Keep the design calm and product-specific: welcoming does not mean a marketing hero, decorative onboarding art, or a generic card dashboard.

## State boundaries

- Detect zero joined-server memberships explicitly; do not infer it from an empty room list, blank message history, or a loading/error state.
- Keep distinct states for loading membership, no joined servers, a joined server with no available rooms, an empty conversation, and membership/request failures. Each state needs its own accurate explanation and next step.
- The initial scope is the zero-server state. Decide separately whether the same flexible composition should be used for a joined server with no rooms or other empty content.

## Design and accessibility requirements

- Support desktop and mobile without forcing empty navigation panels to remain visible merely to preserve the populated workspace layout.
- Use clear hierarchy, concrete action labels, keyboard and screen-reader access, visible focus, non-color state cues, and the shared design tokens/accessibility requirements.
- Preserve safe-area handling, responsive navigation, and the active-tab/workspace treatment when the user transitions into a populated workspace.
- Make loading, create/join progress, invalid/expired invite, cancellation, and retry outcomes explicit; never display an empty state while membership is still unresolved.

## Decisions for the next planning round

- Decide whether the zero-server state fully replaces the server rail and three workspace panels or retains selected navigation controls around a dedicated welcome area.
- Decide what account/security/settings controls remain visible before the first server is joined.
- Determine whether to include a minimal empty-server/no-room state in this phase or keep it as a later extension.
- Confirm final explanatory copy and whether the invite action should accept pasted links inline or open the existing invite dialog.

## Verification

Test loading, failure, zero memberships, successful create/join, invalid invite, cancellation and retry without confusing a joined server with no rooms for the zero-server state. Verify account/settings access and keyboard, screen-reader, mobile and desktop behavior.

## Related phases

- [Phase 09: Design brief and tokens](../planned-phases/INDEX.md#phase-09) owns the calm workspace style and the useful no-server/create-join direction.
- [Phase 11: Menu and list systematization](../planned-phases/INDEX.md#phase-11) owns action placement and list semantics.
- [Phase 19: Design foundation verification](../planned-phases/INDEX.md#phase-19) verifies no-server, create/join, responsive, theme, and accessibility states.
