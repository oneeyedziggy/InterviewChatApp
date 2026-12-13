# Phase 24: Reaction contract and projection

> **Sequencing (decided):** all reaction work (phases 24–32) happens after [phase 23 (chat sync on Automerge)](./phase-23-chat-sync-on-automerge.md), so it is built once. Where these phases cite msg-v2, module events, or the legacy event transport as the delivery mechanism, re-plan them onto the Automerge document engine ([phase 22](./phase-22-automerge-document-engine.md)) and the envelope from [phase 21](./phase-21-message-envelope-and-blocking-crypto.md) before implementation. Blocking is account-wide ([phase 15](./phase-15-account-blocking-and-admin-recipients.md)). There is no legacy-data compatibility requirement, so deterministic legacy-ID clauses apply only to whatever chat message ID scheme phase 23 defines.

**Prerequisite:** None. Follow the [shared gate](#standard-phase-completion-gate). Deliver domain logic and tests; do not expose an incomplete UI.

## Implement

- Inspect [message types](../../src/types/types.ts), [message identity and merge](../../src/utils/homeSocket/messageState.ts), [identity mapping](../../src/utils/identityMap.ts), and nearby tests. Define a versioned event with an encrypted stable room/message target, validated emoji sequence, operation identity, actor, and explicit desired contribution state (`on`/`off`), not a non-idempotent wire-level toggle. Bind tenant/server identity, room ID, target, actor, version and operation ID to the recipient-verifiable signature.
- Use the authoritative account `userId`; reject mismatched signatures, malformed/oversize events, wrong scope, unsupported versions and unknown target identities. For legacy messages reuse the existing deterministic room/timestamp/user identity; do not generate random replacements. Avoid conflating different messages or allowing an ID to cross rooms.
- Define deterministic reducer behavior from a **complete, authenticated** ordered stream: at most one contribution per `(message, emoji, actor)`; repeated identical events are harmless; last accepted ordered desired state wins across a user's devices; duplicate operation IDs cannot change data. Define pending/error behavior and serialization so quick local toggles do not invert after acknowledgements or retries.
- On the first active contribution assign the emoji its sequence position. Preserve it until its last global contribution is removed; a later re-add gets a new position. Blocked-user filtering affects only the local projection, not the underlying global ordering. Derive counts and current-user state after filtering; show no button if no visible contributors. Deleted/system messages are ineligible.
- Account for events arriving before message history and for undecryptable or missing events. Do not claim a complete global count or order from a partial stream. Specify a visible unavailable/synchronizing state, retry and recovery rather than silently dropping a sequence or inventing a count.

## Tests and cleanup

Test add/remove and duplicate/replayed events; two users, multiple emoji, counts and order; last removal/re-add; concurrent devices and delayed acknowledgements; target/scope collisions; unknown versions and invalid signatures; block/unblock including all contributors blocked; deleted posts and deterministic legacy IDs; incomplete history. Test public behavior, not constant values.

Remove only logic or adapters made obsolete by this phase after checking consumers. Run focused reducer/identity tests and relevant client type-check/lint. **Done:** deterministic projection matches the contract for complete history, incomplete history is explicit, and all required checks pass.

## Reactions product contract

Applies to phases 24–32.

These are implementation plans, not shipped features. Phases 24–28 deliver reactions for ordinary text-chat posts; phases 29–32 are a separate shared-policy feature. Work through each track in order and complete each phase's tests and cleanup before proceeding.

### Product contract

- Each eligible post, including nested replies and DMs, has an emoji-only, neutral add-reaction button at the bottom right. Its accessible name is “Add reaction”; the words are not the visible icon. Exclude deleted posts and server-generated system notices.
- A searchable local emoji dialog shows recently used emoji in its top row, scoped to this device and account. Choosing an emoji toggles the current user's contribution. The picker, reaction model, and UI should be reusable by other plugins where appropriate, without adding an unrequested public plugin API.
- Render a button for each emoji in order of its first currently active contribution. When everyone removes an emoji, a later re-add puts it last. Show a count only when greater than one; identify the current user's contribution. Hover lists unblocked reactors, with equivalent keyboard/focus and touch access.
- Filter blocked users locally from names, counts, and visible buttons; blocking or unblocking recalculates the display. Hiding every contribution to an emoji does not remove shared state. An emoji's global position does not change just because one viewer blocks someone.
- Encrypt the emoji, message target, and contribution state; never send plaintext user, room, or server names. The server necessarily sees the existing opaque IDs, authenticated acting account, room, timing, event IDs, and sequencing metadata. Recipient encryption and recipient-verifiable signatures do not hide information from authorized recipients, nor do they alone defeat a malicious or equivocating relay.
- Shared future rules narrow the permitted emoji set at each layer: **server → category → regular room → message**, or **server → DM → message**. An attempt to allow an ancestor-blocked emoji explains its source. Authorized server/category/room admins control their scopes; authors control their own message policy. Either DM participant may add restrictions and loosen only their own restrictions; the other participant's restrictions and ancestors remain in force. Disallowed existing reactions are hidden, not deleted, and return when allowed again.
- Clients verify that shared changes were signed by an actor authorized at the relevant point in verifiable history. The relay stores opaque policy/history rather than inspecting or validating policy contents. Shared emoji restrictions are enforced by compliant clients; malicious clients can bypass them locally. Clearly state remaining trust and consistency limitations.

Ordinary user messages are encrypted: the current [message handler](../../server-go/internal/server/socket_handlers_messages.go) rejects nonempty plaintext body content. “Plaintext” in some client tests means text after decryption. Server-generated notices are separate. Normal chat currently uses `msg-v2`; the [experimental MLS path](./%5BDEFERRED%5D%20mls-implementation-status.md) is not production chat.

**Reminder:** Revisit and adjust phases 29–32 against [phase 14 (role-history log)](./phase-14-role-history-log.md) once it is finalized. It, plus the required ownership/permissions implementation, is a prerequisite—not an existing capability. In particular, the existing [permissions and roles plan](./phase-13-permissions-and-roles.md) is a plan, and current [category storage](../../server-go/internal/server/category_store.go) does not by itself establish category-admin authority. Reaction phase 29 integrates that authority history and fills reaction-specific gaps, rather than inventing a second role system.

### Architecture and invariants

Start at [MessageThread](../../src/components/home/MessageThread.tsx), its [home panel](../../src/components/home/HomeCenterPanel.tsx), [plugin surface](../../src/modules/RoomPluginSurface.tsx), [message state](../../src/utils/homeSocket/messageState.ts), [identity map](../../src/utils/identityMap.ts), and [message handler](../../server-go/internal/server/socket_handlers_messages.go). Preserve signed mutation envelopes, authoritative `keys.userId` and server room IDs, deterministic legacy message IDs, DM participant/visibility checks, recipient selection, and fail-closed server-signature verification.

The existing [module event cryptography](../../src/modules/moduleEvents.ts), [transport](../../src/modules/moduleTransport.ts), and [Go persistence](../../server-go/internal/server/plugin_events.go) are prior art, not a proven drop-in: events are display/digest-bound and expose actor/kind, use quotas, and have recipient/filter and history assumptions. Assess these explicitly before reuse. An encrypted target prevents the relay from checking which message is referenced; room-level checks and client validation cannot be mislabeled as server-side per-message enforcement.

History encryption, key availability and visibility can differ across recipients. Specify what a client does with undecryptable or missing ordered events, and never infer an empty complete state from incomplete history. Preserve account, tenant and room isolation; never synthesize an unknown room ID. Snapshot shared Go state while locked, release locks for I/O, and publish success only after durable commit.

### Standard phase completion gate

1. Reinspect current code, nearby tests, existing worktree changes and prior art. Read applicable `node_modules/next/dist/docs/` guidance before client code changes. Keep behavior changes scoped and do not revert unrelated work.
2. Implement the phase and its focused tests; explicitly report errors and preserve inaccessible encrypted data. When altering interfaces, migrate callers and compatibility paths before cleanup.
3. Remove imports, helpers, files, temporary adapters and code made obsolete **by that phase** only after checking consumers. Do not remove unrelated code or runtime state.
4. Run focused tests first, then applicable client and Go suites, build/type-check/lint and browser tests as warranted by the change and repository workflow. Use disposable databases and the isolated E2E runner. Record exact commands, results, limitations and any blockers in that phase; failures or unavailable required validation prevent claiming completion.
5. Verify the phase's explicit acceptance conditions, privacy, error states, and final diff. Update directly related documentation. A future phase must not be used to excuse a broken or exposed partial feature.
