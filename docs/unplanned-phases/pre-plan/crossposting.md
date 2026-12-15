# Crossposting messages between rooms and servers

Status: Pre-plan; copy/link semantics and audience controls are open.

## Goal

Explore an explicit way to crosspost a user's own messages between rooms in one server and, at minimum for the user's own posts, between different servers.

## Initial direction

- Make crossposting a deliberate action with a destination preview and confirmation; do not silently mirror messages or create recursive crosspost chains.
- Start with the author's own posts. Reposting another person's message requires a separate decision about attribution, consent, edits, deletion, and audience expectations.
- Treat each destination as a new authorized publication. Validate current destination membership and write permissions, then encrypt for that destination's eligible recipients. Do not forward source ciphertext, source key slots, or source-room access as a shortcut.
- Make the difference between copying content and linking back to the original explicit. A cross-server link must not leak a private source room, server, or message to destination readers who cannot access it.
- Preserve author attribution and distinguish the new publication from the original. Apply current blocking, recipient, membership, and signing rules independently for every destination.
- Keep source and destination audiences visible before sending. A broader destination audience must never be treated as an implicit extension of the source audience.

## Decisions for the next planning round

- Choose copy, link, or both as the initial semantic model; define which edits/deletions/replies propagate, if any.
- Decide whether cross-server posting is limited to servers the author belongs to and rooms where they can currently send.
- Define attribution, source labels, preview contents, duplicate handling, and whether a crosspost can be edited independently.
- Decide how replies and future crossposts avoid loops and how recipient sets are recomputed when membership or block state changes.
- Define failure and retry behavior when some destinations accept a post and others reject it; never report an all-destinations success for a partial commit.
- Determine whether reposting other people's content is out of scope until there is an explicit consent/attribution model.

## Related phases

- [Phase 16: Invite-only rooms and membership](../../planned-phases/INDEX.md#phase-16) owns room membership and authorization boundaries.
- [Phase 21: Message envelope and blocking crypto](../../planned-phases/INDEX.md#phase-21) owns signing, encryption, recipient selection, and blocking policy.
- [Phase 23: Chat sync on Automerge](../../planned-phases/INDEX.md#phase-23) owns chat message operations, edits, replies, and durable outcomes.
- [Phase 28: Reactions end-to-end rollout](../../planned-phases/INDEX.md#phase-28) is a reminder that crossposting needs end-to-end coverage across clients, server, persistence, and privacy boundaries.
