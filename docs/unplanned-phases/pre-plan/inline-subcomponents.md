# Inline subcomponents for chat and games

Status: Pre-plan; scope and component contract are open.

## Goal

Explore independently versioned, in-context components that can run inside or alongside different display contexts instead of being coupled to one room display. Examples include polls in chat, game mods, chat widgets, and other small utilities.

This is a pre-plan, not approval to add a generic plugin API or to ship every example.

## Initial direction

- Components should declare their required component class; display/plugins should declare which classes they support.
- A component may optionally name a preferred host component and version where it works best.
- Proposed default: the preferred host/version is a soft optimization hint. Express hard incompatibility separately as an explicit supported-version constraint rather than inferring it from a preference.
- Components should be independently iterated and released from the display context that hosts them.
- Treat polls, game mods, chat widgets, and other utilities as examples for requirements discovery, not as a finalized class taxonomy or first-release commitment.

## Security and protocol boundaries

- Preserve the phase 20 rule that all plugin code is untrusted and runs in the isolated plugin document. Never import plugin code into the app shell or grant it direct host DOM, credentials, keys, or sockets.
- A component class or compatibility declaration is descriptive metadata, not permission to read data, submit mutations, or bypass host consent and policy.
- The trusted host owns component discovery, compatibility checks, granted data projections, action authorization, lifecycle, and security indicators.
- Decide how a component is rendered and isolated when its host is another plugin. Cross-context reuse must not imply cross-plugin data access or allow one display plugin to invoke another's authority.
- Define component-owned state, event identity, persistence, and upgrade behavior against phases 21-23 before implementing interactive or durable components. Do not confuse polls with message reactions or add a new chat lane implicitly.

## Decisions for the next planning round

- Define the initial component-class vocabulary and whether declarations support version ranges, exact versions, or both.
- Define how hard compatibility constraints and unsupported combinations are represented and presented.
- Decide which classes can be supplied by first-party components, third-party plugins, or both, and how independently versioned artifacts are discovered, approved, upgraded, and revoked.
- Define placement, user interaction, data scope, permissions, accessibility, offline behavior, and fallback when a component is unavailable or incompatible.
- Select one bounded pilot (for example, a chat poll or a game extension) before designing a universal registry or execution API.

## Related phases

- [Phase 20: Plugin iframe isolation](../../planned-phases/INDEX.md#phase-20) owns plugin execution, consent, host capabilities, and trust boundaries.
- [Phase 21: Message envelope and blocking crypto](../../planned-phases/INDEX.md#phase-21) owns signed/encrypted operation context and recipient rules.
- [Phase 22: Automerge document engine](../../planned-phases/INDEX.md#phase-22) owns shared-document operations, validation, and admission.
- [Phase 23: Chat sync on Automerge](../../planned-phases/INDEX.md#phase-23) owns chat semantics and message synchronization.
- [Phase 24: Reaction contract](../../planned-phases/INDEX.md#phase-24) is related UI/model prior art, not a component API.
