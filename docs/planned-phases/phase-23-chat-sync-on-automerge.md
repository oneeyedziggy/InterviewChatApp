# Phase 23: Chat sync on Automerge

> **Depends on:** [phase 22](INDEX.md#phase-22).
> **Unblocks:** reactions ([phase 24](INDEX.md#phase-24) onward).

## Goal

Move room and DM chat from msg-v2 message records onto the [phase 22](INDEX.md#phase-22) engine, using the [phase 21](INDEX.md#phase-21) envelope.

There is **no legacy lane, dual-write or data migration**, because data is wiped between test runs. Chat history follows the per-scope policy: no pre-join history by default, plus optional explicit bounded history grants ([global invariants](./README.md#global-invariants)).

## Chat semantics


Preserve replies, edits, deletes/moderation, votes/reactions where present, unread behavior, pagination, rich rendering, composer drafts, encryption visibility, and deterministic message-ID deduplication. Use immutable stable IDs, author creation metadata, append-mostly message items, and explicit revision/tombstone operations.

Keep human composition and sensitive/destructive confirmation in the shell. The Text plugin receives an authorized projection and narrow action intents; it does not sign messages or own identity.

Do not let server sequence overwrite signed author/context evidence.

- Partition chat into bounded buckets or streams rather than one unbounded document.
- Preserve server-assigned room IDs as authoritative, DM participant checks on create/send/fetch, and current-room reconciliation when encrypted metadata resolves a room name.

### Offline/outbox state machine

Show host-owned states: offline/local draft, unsynced local change, validating, submitting, accepted, outcome unknown, blocked by trust/policy, rejected/rebase required, and recovery pending.

- Persist local work encrypted where possible and warn if durable storage fails. Never display an offline mutation as delivered.
- On reconnect, refresh device trust, control-plane revisions, document generation, and recipient eligibility before publishing.
- Stale changes remain drafts until explicit revalidation/rebase. Game commands may fail against updated inventory/tiles; local speculative state is not canonical.
- Save exact attempted envelopes and protocol advancement before network submission. Retry uncertain outcomes by stable operation ID and unchanged committed content, subject to original/current recipient-policy checks.
- If acceptance is unknown after membership changed, query the durable outcome first. Do not blindly resubmit old-roster ciphertext or create a second logically identical operation.
- A pre-cutoff accepted record can remain legitimate delayed history. An author-supplied clock cannot prove that a new post-cutoff submission was created earlier. Use authenticated admission records and policy intervals.
- Define entitled unread-delivery intervals and pruning rules. Removed devices cannot pin unrelated future logs indefinitely; unread pre-cutoff ciphertext must not be prematurely pruned where retention promises it.
- Encrypt bodies/key slots only to the sender's currently eligible, nonblocked device set. A missing/untrusted eligible device must cause an explicit pending/error decision, not silently drop recipients; a deliberately blocked recipient is not an eligible-device error.

## Security and sync UI

- Show offline draft, unsynced, validating, submitting, accepted, outcome unknown, policy-blocked, rejected/rebase-required, and recovery-pending states in the trusted shell.
- Do not show an uncertain network mutation as delivered; require stable operation identity and durable outcome lookup before retry.
- Surface missing keys, incomplete history, stale membership/recipients, trust refresh, and rebase requirements explicitly and accessibly.

## Release strategy

1. Build nonshipping, feature-gated acceptance prototypes in disposable harnesses.
2. Switch chat to the engine behind an explicit platform flag. Uploads stay disabled.
3. Run security, compromise, convergence, resource and real-browser gates before enabling msg-v3 chat in production.

No silent downgrade: a new-format verification failure never falls through to an older parser. Rollback is a documented protocol-generation transition or a read-only mode, not replay into a weaker profile.

## Completion criteria

- Text uses Automerge-backed chat end to end in two- and three-user browser tests.
- Tests cover edits, deletes, replies, pagination, unread state, offline outbox, scoped block behavior (including private-room nonmember key exclusion, announced-entry admission, and DM participant boundaries) and history grants. Do not claim server-verifiable recipient completeness.
- msg-v2 chat send and read paths are removed.
