# Client-only processing plugins

Explore plugins that process data only on the client, including their capabilities and privacy boundaries.

Status: Unplanned; scope and design are open. Follow the [plugin isolation plan](../planned-phases/INDEX.md#phase-20) and its open gates.

## Accepted direction

Processing permissions should be selectable by the user at room, category, or server scope. Broader scopes may need separate sub-phases; do not assume one grant or one plugin capability covers all three.

## Required boundary

- Plugins remain isolated and untrusted under phase 20. The host owns consent, scope selection, authorization, keys, transport, and security UI.
- Scope grants must be explicit, revocable, and limited to the data and actions authorized for that scope. A plugin cannot widen a room grant to a category/server grant or enumerate other scopes on its own.
- The current phase 20 projection is narrower than category- or server-wide processing. Treat those broader scopes as host-contract work, not as permission implied by running client-side.
- Do not send profile data, credentials, key material, or data from unselected scopes to a plugin.

## Decisions still needed

- Identify the first concrete processing use case and its minimum input/output contract.
- Define whether category/server scopes aggregate rooms, how hidden/private rooms are excluded or admitted, and how scope changes revoke cached plugin state.
- Define capability, consent, data-retention, and failure behavior for each scope before implementation.
