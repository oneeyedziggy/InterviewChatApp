# Phase 23d: Server-independent rooms and plugin experiences

Status: Planned exploration; product model and trust boundaries are undecided. A separate product decision is required before implementation.

## Goal

Explore room/plugin experiences that are not intrinsically tied to membership in one of this app's servers. Examples include a social feed, a client for an existing federated service such as Mastodon, or another standalone/federated utility.

This is a product and threat-model exploration, not approval to build a Twitter-like network, add arbitrary plugin networking, or promise end-to-end confidentiality to an unknown public audience.

## Initial framing

- Separate at least three models before choosing an implementation:
  1. An isolated client for an existing external service, with that service's own accounts, storage, visibility, and trust model.
  2. A public or federated space where content is intentionally available to a broad or unknown audience and is not described as confidential E2EE chat.
  3. An invite- or membership-controlled private space with an explicit recipient set and the app's applicable E2EE guarantees.
- A large, open audience is not equivalent to a private E2EE room. Authorized readers can copy or redistribute plaintext, and an unknown or changing roster changes the audience promise; do not use E2EE labels to imply secrecy from all other participants.
- Keep plugins untrusted and isolated per phase 20. A plugin's independence from a server does not grant it host keys, credentials, direct transport, arbitrary network access, or permission to expose data to an external service.
- If an external service client is explored, define what data leaves the app, which service receives it, what credentials are used, and what the host must disclose before connection.
- Compare this work with the [inline subcomponents pre-plan](../unplanned-phases/inline-subcomponents.md). A reusable in-chat widget is not automatically a server-independent room or a federated social service.

## Decisions for the next planning round

- Identify the primary user problem and choose which model above deserves a bounded prototype: external-service client, explicitly public/federated space, small private E2EE space, or no product implementation yet.
- Decide what “server-independent” means for discovery, identity, persistence, moderation, membership, and transport.
- Define the confidentiality promise for each candidate model, including who can read content, where plaintext exists, and what metadata external services or relays can observe.
- Decide whether an external service integration is display-only, can compose/post, or is out of scope; define credential, consent, data export, and revocation boundaries.
- Define what can be tested without committing to a first-party public social network, and what findings would stop the effort.

## Exploration outcome

Document the candidate trust/data flows, expected user consent and visibility, risks, bounded prototype if any, and a stop/go decision. Any implementation needs separately approved requirements and tests for the chosen model.

## Related phases

- [Phase 20: Plugin iframe isolation](INDEX.md#phase-20) owns plugin execution, consent, capabilities, and isolation.
- [Phase 21: Message envelope and blocking crypto](INDEX.md#phase-21) owns the app's E2EE and recipient-set guarantees.
- [Phase 22: Automerge document engine](INDEX.md#phase-22) owns shared-document admission and state synchronization if a candidate uses shared documents.
- [Inline subcomponents for chat and games](../unplanned-phases/inline-subcomponents.md) explores components hosted inside display contexts, a related but distinct scope.
