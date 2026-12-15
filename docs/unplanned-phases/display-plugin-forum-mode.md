# Display plugin: forum mode

Explore a forum-style alternative display for a text channel.

Status: Unplanned; scope and design are open. Follow the [plugin isolation plan](../planned-phases/INDEX.md#phase-20) and its open gates.

## Accepted direction

- Begin as a presentation-only reorganization of existing chat messages.
- A distinct post/thread data model may be considered later, but is not part of this initial display mode.

## Boundaries and open decisions

- Preserve existing message identity, signing, encryption, replies, edits, deletes/moderation, unread state, and transport semantics from the chat contract.
- The isolated display plugin does not own the composer, signing, security controls, or message delivery; those remain in the trusted shell.
- Decide which presentation features (for example topic grouping, sorting, or filters) are needed before implementation. Do not imply that filtering changes authorization or message visibility.
- Any later change to message/thread semantics needs a separately reviewed protocol and storage plan.
