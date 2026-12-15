# Display plugin: wiki and documents

Explore a wiki/document display plugin for creating and viewing shared content.

Status: Unplanned; scope and design are open. Follow the [plugin isolation plan](../planned-phases/INDEX.md#phase-20) and its open gates.

## Accepted direction

- Start with one shared document containing sections.
- Treat multi-document navigation as a later sub-phase, not a requirement for the initial document model.

## Boundaries and open decisions

- Use the isolated plugin/host contract from phase 20 and the document, authorization, baseline, and conflict rules from phase 22.
- Keep collaborative content and control-plane permissions separate. Do not treat section text or plugin UI as authorization.
- Define initial editing roles, section organization, and the user-visible response to concurrent edits before implementation.
- Preserve the per-scope history policy: a current-state admission baseline must not be a disguised export of excluded history.
- Rich authoring, multi-document navigation, and cross-plugin services remain separate decisions; the later navigation design must use host-registered logical routes, not arbitrary URLs.
