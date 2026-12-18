# Phase 22: Automerge document engine

> **Depends on:** [phase 20](INDEX.md#phase-20) and [phase 21](INDEX.md#phase-21).
> **Unblocks:** [phase 23](INDEX.md#phase-23).
> **Merged source:** `automerge-plan.md` (removed). Its framework is retained below with corrections.

## Goal

Build a generic, client-authoritative, end-to-end encrypted Automerge document engine:

- scoped containers;
- host-authored changes;
- a pre-merge gatekeeper;
- verified checkpoints and admission baselines.

Plugins (chat, chatGame, wiki and calendar fixtures) use it through the [phase 20](INDEX.md#phase-20) host contract. Chat traffic itself moves onto the engine in [phase 23](INDEX.md#phase-23).

The engine wraps Automerge changes in the [phase 21](INDEX.md#phase-21) msg-v3 envelope and honors account-wide cryptographic blocking.

## Original framework retained with corrections

The original plan described:

- one `@automerge/automerge` (3.5+) document per `Scope` holding `Item`s or `Block` sequences;
- a `SignedEnvelope` with the canonical header as AEAD AAD;
- a pre-merge gatekeeper that clones, applies, diffs and evaluates policy before committing;
- snapshot-based late-join sync;
- admin `include`/`exclude` directives with checkpoint rollback;
- chat, wiki and calendar adapters over one engine;
- a proposed module layout of `src/sync/{crypto,gatekeeper,scopeEngine,policies}.ts` and `src/adapters/{chat,wiki,calendar}.ts`.

Keep that shape, applying these corrections:

### Corrections to the Automerge framework

| Framework assumption | Required correction |
| --- | --- |
| One Automerge document per scope | Separate authorization/encryption container from documents, sections, and storage shards. Keep documents bounded; allow several documents inside one authorized container. |
| App kind is chat/wiki/calendar | Use versioned data schemas and capabilities, not a closed application enum. Game and later plugins must not require a new transport. |
| Clone/apply/diff guarantees policy enforcement | A visible diff is insufficient. Missing-dependency changes may be buffered; losing conflict values and intermediate operations can hide unauthorized writes. Inspect complete operations, causal context, object ownership, and conflicts before canonical acceptance. |
| Validate against whatever state arrived first | Authorization must be evaluated against authenticated policy revisions and the declared causal basis, not arrival-order-dependent current values. Admission/cutoff rules must be deterministic. |
| Actor ID proves author | Automerge actors are not cryptographic identities. Bind actor registrations and sequences to authenticated devices; reject equivocation. |
| A peer signature proves a safe snapshot | It proves who signed the bytes, not the validity/completeness of the underlying changes. Require local replay or explicitly trusted state attestation with provenance and a declared trust model. |
| `save()` is current-state compaction | Serialization/compression does not establish historical erasure. Treat saved Automerge state as potentially containing prior values/operations. Create a deliberate fresh baseline when history must not be shared. |
| Exclude an operation, replay everything else | Descendants may depend on the excluded operation. Define descendant quarantine and explicit rebase; do not inject missing dependencies or silently rewrite signed changes. |
| Admin `include` can restore anything | No directive bypasses signatures, schemas, immutable identity, or permission checks. Moderation is an authorized application operation, not an authenticity override. |
| Optional quorum of matching heads establishes trust | Matching peers/heads do not prove authorization or an honest majority. Quorum design is separate governance work. |
| Scope key rotation supplies MLS-like security | Static/reusable group keys do not supply FS/PCS and can undermine sender-specific blocking. Select an explicit protection profile before making release promises. |
| Client clocks establish creation/order/revocation | Signed timestamps are claims, not trusted clocks. Use causal references and authenticated admission/cutoff records; separate author time from relay receipt time. |

### Existing implementation anchors

- [Automerge framework](INDEX.md#phase-22--original-framework-retained-with-corrections): useful scope/item/block concepts, signatures, verification-before-merge intent, offline convergence, adapters.
- [Current plugin plan](INDEX.md#phase-20--release-requirements-carried-over): QuickJS, bounded data render tree, per-room consent, ciphertext-only module transport, unresolved late-member semantics and atomic room/display persistence.
- [Plugin developer contract](../plugin-developer-spec.md): actual synchronous JSON ABI and resource limits. The older [room module spec](INDEX.md#phase-20--release-requirements-carried-over) contains stale iframe/status statements; current code and the developer contract take precedence.
- [MLS comparison/status](INDEX.md#mls-status): normal chat still uses msg-v2; plugins are not MLS-backed; identity, delivery, security UI improvements are separable from MLS.
- [Existing permissions/ownership plan](INDEX.md#phase-12): shared typed authorization, server/room roles, deny precedence, no escalation, co-ownership, private-room membership, announced temporary server-wide administrator entry, and no DM bypass.
- [msg-v2 implementation](../../src/utils/gpg.ts): AES-256-GCM body encrypted once, random 32-byte content key, one OpenPGP key envelope per distinct recipient key, opaque numeric envelope indexes; no application-context AAD in this format.
- [Normal chat sender](../../src/utils/homeActions.ts): signed transport requests, but not the recipient-verifiable author envelope required here.
- [Plugin event proof](../../src/modules/moduleEvents.ts): recipient-verified OpenPGP signature binding tenant, room, plugin/release, sender, nonce, kind, persistence, and payload. Server-assigned event ID/sequence/time are separate from that author proof.
- [Ordered module receiver](../../src/modules/moduleTransport.ts) and [tests](../../src/modules/moduleTransport.test.ts): contiguous replay, nonce deduplication, bounded queues. Cursor state is currently instance-local.
- [Go event store](../../server-go/internal/server/plugin_events.go) and [HTTP handler](../../server-go/internal/server/plugin_events_http.go): ciphertext-only storage, transactional operation-key deduplication, room-global sequence, visibility checks, one currently selected display/digest per room.
- [Runtime](../../src/modules/restrictedRuntime.ts) and [room surface](../../src/modules/RoomPluginSurface.tsx): no guest host functions or browser globals; render/actions are JSON. State, consent, runtime, and transport are currently tied closely to the selected display.
- chatGame documentation (sibling `chatGame` repo: `README.md`), simulation (sibling `chatGame` repo: `src/client/simulation.ts`), and mutation reducer (sibling `chatGame` repo: `src/shared/mutations.ts`): lazy deterministic terrain, sparse overlays, inventory consumption, ordered replay, ephemeral movement, checkpoints compared against independent replay. No authoritative server anti-cheat.
- [MLS ownership](../../src/utils/mls/owner.ts), [state store](../../src/utils/mls/stateStore.ts), and [device session](../../src/utils/mls/deviceSession.ts): reusable design patterns for exclusive ownership, fenced persistence, atomic protocol/application writes, and unusable-state handling after an unsaved mutation. These are not already generic or finished non-MLS services.
- Isolation references reviewed: `\\wsl.localhost\fedoraremix\home\oneeyedziggy\linuxCodeStuff\codeIsolationTest\docs\child-sdk.md`, `sandbox-document-routing-plan.md`, and `sandbox-follow-up-plan.md`. Navigation/services there are proposals; the MessagePort is explicitly a bearer capability, not document authentication.
- On re-reading `codeIsolationTest/src/host.js`, it already performs bootstrap-only window messaging and application RPC over a port. That is implemented reference behavior to port, not an outstanding window-to-port migration there. The SDK's module ordering is not yet a synchronous security prelude.
- `codeIsolationTest/server.mjs` presently has `sandbox allow-scripts`, `script-src data:`, `connect-src 'none'`, `frame-src 'none'`, `style-src 'self' 'unsafe-inline'`, broad localhost parent/frame allowlists, and no explicit `worker-src`. Unknown host/path fallback in the demo is not the production routing model.
- The user reports testing that confined iframe navigation to its own otherwise empty subdomain. Treat that as configuration-specific positive evidence. Prior warnings in docs are historical reports, not a fresh reproduction against that configuration.
- [Existing app isolation probe](../../scripts/check-plugin-isolation.mjs) uses a `srcdoc` frame and child CSP, but its parent response sets **no parent `frame-src` CSP**. Its self-navigation result does not establish a bypass of the requested parent-constrained isolated-subdomain design. Retain it only as a control with explicitly different policy.
- [Outbound block filtering](../../src/utils/gpg.ts) excludes blocked user IDs/display names/key entries before generating recipient slots. This is the existing feature to preserve and test, not permission to assume every history-grant path already enforces it.

Historical validation claims in the docs are not fresh tests of this proposal. No tests or builds were run for this planning-only task.

## Layered architecture

```text
Server-served untrusted plugin HTML/JS
  isolated subdomain + sandbox/CSP + bootstrap-only window messaging
        |
MessageChannel SDK
  bounded typed requests, subscriptions, receipts; plugin renders its own DOM
        |
Trusted host capability broker and shared authorization evaluator
  authenticated session/grant generation; authorized document handles
        |
Host data engine
  Automerge documents | ordered commands | ephemeral signals
        |
Recipient-verifiable application envelope and receipt evidence
        |
Selected encryption/key-delivery profile
  encrypt-once/key slots preferred; sender blocking mandatory; FS/PCS decision open
        |
Existing signed HTTP/WebSocket transport
        |
Go authorization + opaque durable storage + sequence/outcomes
```

These are responsibilities, not a requirement to create one subsystem/file per box. Extract shared helpers only when there is a real second caller.

### Containers, documents, items, and hierarchy

- A collaboration scope is an independently authorized data container anchored initially to `(serverAudience, tenantId, serverAssignedRoomId, scopeId)`.
- Scope IDs below a room are host-created, registered, and bound to that room; they cannot synthesize unknown room IDs or broaden room visibility.
- A document is a bounded synchronization unit within a scope, with stable ID, schema/version, baseline generation, policy reference, and causal heads.
- An item/block is a stable entity inside a document. Shared tree/ordered-block support is useful to wiki sections, threaded chat, game entities, and calendar groupings.
- Use one wiki document with section IDs and ordered/nested blocks initially. All members can read it, so separate encryption keys per section are unnecessary. Section ACLs are authenticated control records, not freely editable text fields.
- A generic child/order representation does not guarantee a valid tree. Validate parent references, cycles, deletion/move semantics, and concurrent moves; expose unresolved placement conflicts rather than silently treating arbitrary CRDT conflict winners as the intended hierarchy.
- If readership differs in the future, move the boundary into a separately authorized/encrypted scope. A filtered UI is not access control. Cross-boundary links/indexes must not disclose hidden IDs/titles.
- Plugin release identity, persistent data-schema identity, and document identity are different. A display update must not make existing content unreadable merely because an artifact digest changed.

### Server and application authority

The relay is untrusted for plaintext and cannot forge participant signatures. It can drop/reorder/withhold data. Server signatures prove server statements, not honest delivery.

Administrative authority is a separate trust relationship:

- Reuse explicit server/room ownership, server-wide moderators, room-scoped moderators, per-member overrides, inherited policy, and no-escalation rules from the ownership plan.
- Bind founding owner/trust records to the accepted server/account identities. First contact remains TOFU or an explicit out-of-band trust decision; the server must not silently mint a new authoritative owner.
- Membership, roles, section permissions, protocol requirements, history grants, and baseline transitions form a signed, revisioned control plane outside collaborative content.
- An authorized actor signs a transition against the previous policy hash/revision. The server admits it transactionally and signs its outcome. Clients validate actor authority against the prior policy, including delegation ceilings and protected ownership.
- Pin control-plane heads locally; detect conflicting same-revision transitions or rollback and halt affected publishing until reconciled. The server is still trusted for the chosen admission order/freshness service; signatures alone do not prove that it has disclosed the latest transition.
- Server/room scope precedence and mandatory membership boundaries stay consistent on client and Go. Plugin consent is an additional local restriction, not a replacement for membership or server authorization.
- Moderator content deletion is an attributed tombstone/visibility operation. A moderator cannot sign an edit as the original author or revive an invalid operation with `include`.
- The permission plan supports explicit room owners/co-owners as well as inherited server ownership. Reuse that model if implemented; do not create conflicting ownership state in the sync engine.

**Announced access compatibility:** a nonmember server owner or designated server-wide moderator must commit an attributed entry announcement before private-room metadata/content is served or they are added to future message recipients. Access aggregates across tabs and ends on final exit/disconnect, authority loss, or the one-hour cap; it never bypasses DM participant checks. Apply the scoped block exception from [phase 15](INDEX.md#phase-15). Entry does not grant historical keys; any separately authorized baseline/history grant must come from a reader who holds the content. The server cannot manufacture keys. A room-scoped designated moderator is added as a permanent room member when assigned, rather than receiving temporary nonmember access.

## Automerge acceptance and synchronization

### MLS-feature coverage without MLS

| Improvement from the MLS status comparison | Proposed coverage and limit |
| --- | --- |
| Recipient-verifiable sender/context | Signed application statements, trusted device identity, authenticated routing/context checks; unsigned records are rejected |
| Explicit trust/device attribution | Account-authorized distinct devices, pinned manifests, enrollment/revocation, cross-tab warnings and receipt-time evidence; TOFU does not authenticate first contact |
| No pre-join history/future exclusion | Authenticated admission/cutoffs, eligible-device fan-out, explicit selected-history/current-baseline grants; already disclosed keys/plaintext cannot be revoked |
| Forward secrecy | Profile decision open: static PGP recovery slots do not provide strong FS for stored bodies; a reviewed ratcheted profile can offer bounded transport/key-delivery FS with deletion limits |
| Post-compromise recovery | Profile decision open: needs fresh uncompromised protocol updates and recovery tests, not static rotation or merely stopping current compromise |
| Key-distribution scaling | Prefer encrypt-once body plus per-recipient key delivery; still O(recipient devices) slots, not MLS tree scaling; review ratcheted-slot composition before adopting it |
| Ordered catch-up/idempotency/gaps | Durable per-stream outcomes/cursors, stable operation identities, author commitments and peer discrepancy reports; no proof of an undisclosed tail or Byzantine ordering |
| Failure/retry/Security info | Host-owned offline/outbox/rebase/recovery UX and persisted receipt-time verification details; never turn a server label into author verification |

The result aims to match authenticity, explicit recipient exclusion, device isolation and delivery; conditional FS/PCS depends on the selected profile. It does not claim MLS-equivalent group guarantees or scaling.

### Selective audiences versus CRDT dependencies

Cryptographic blocking means room membership is not necessarily a document's actual decryption audience. Do not require every room member to decrypt every room event.

- Chat messages and author revisions should be independent items/records or audience-coherent documents. Bob's inability to decrypt Alice's blocked message must not prevent him reading a later Carol message.
- A single Automerge document whose raw changes depend on withheld ancestors cannot promise transparent convergence to excluded readers. Causal references/heads or later text edits can also expose content indirectly. Re-encrypting the same dependency/state to Bob would defeat the block.
- Use an explicit audience boundary: separate audience-coherent documents/branches or stop shared publishing with a clear policy conflict. Do not invent a CRDT merge across unknown encrypted operations or make UI filtering the security mechanism.
- For collaborative wiki/calendar state and game commands, unequal audiences can imply unequal canonical state, inventory or text histories. Initially recommend **blocking the conflicting shared mutation** with a host-visible explanation rather than overriding the sender's block or silently diverging. Whether to fork/subdivide collaboration is an open product decision before those cases ship.
- Current-state baselines are not a free bypass: they can disclose contributions excluded from the recipient. Carry provenance/grant policy or require an explicitly authorized export; otherwise admission fails or uses a genuinely separate state boundary.
- Track a transport cursor separately from readable operation sets and accepted Automerge heads. A legitimate not-addressed record is not an invalid signature, missing causal ancestor to auto-grant, or a gap requiring the sender to unblock someone.
- Authenticate routing/slot completeness and the relevant audience assertion before classifying a record as not addressed. Failed unwrap alone could also mean stripped slots, stale keys or corruption; it is not permission to silently advance as success.
- Other authorized humans/plugins may deliberately reshare data they can read; this architecture cannot provide DRM or prevent collusion. The requirement is that the host does not undo the sender's exclusion automatically.

### Host-authored local changes

Plugins submit typed intents such as create item, update permitted fields, edit text/marks, reorder block, tombstone, or an ordered domain command. They do not submit executable mutators, select actors, receive raw canonical documents, or choose signing/encryption identities.

The host validates effective grants, document schema, immutable ID/author/creation fields, target/write/admin rights, and causal basis. It authors the Automerge change and signs it. For chat, content is author-only editable; collaborative character merging between different chat authors is not allowed.

Remote clients remain potentially malicious and can construct arbitrary changes. Host-controlled local authoring is not a substitute for receive-side verification.

### Receive pipeline

1. Validate routing/schema/size and crypto-device context; process bounded protocol state through the selected library.
2. Verify the signed application statement and its user/device trust evidence.
3. Resolve authenticated policy/baseline references and the operation's admission interval.
4. Decode bounded change metadata and require exact matches between signed commitments, actor, dependencies, and raw change.
5. Keep missing dependencies in a bounded quarantine outside canonical Automerge state. Fetch only authorized predecessors; canonical acceptance never relies on Automerge's implicit buffering of unverified changes.
6. Build the declared causal view. Inspect every low-level operation, object ancestry, deletes, replacements, text/marks, counters, and conflict alternatives against trusted schema/ACL rules.
7. Apply to isolated staging state and check resulting invariants/conflicts as a second check, not the sole authorization test.
8. Persist protocol advancement, envelope evidence, acceptance/quarantine outcome, canonical changes, and cursors transactionally. Publish canonical projections only after commit.

For ratcheted profiles, protocol advancement and application acceptance are distinct: a cryptographically valid packet may need protocol-state persistence even when the application mutation is rejected. Design this with the selected library so malformed application data cannot cause key reuse or replay of consumed packets. For every profile, distinguish a record intentionally not addressed to this reader from corrupted addressed ciphertext.

Validation must not depend on unrelated concurrent changes arriving first. ACL/control records are not mutable collaboration fields. Reserve authenticated authority stamps outside user-editable content.

**Automerge feasibility gate:** prove the selected version exposes sufficient supported operation/dependency inspection for this validator. If not, do not ship the clone/diff shortcut. Narrow the accepted operations/documents, or use a reviewed typed-operation representation and trusted projection; any departure must preserve native collaborative text semantics rather than introduce a homemade text CRDT.

Use Automerge core first; do not introduce a default plaintext Automerge Repo/network adapter that bypasses verification. Change requests, dependency exchange, snapshots, and heads all traverse the same authenticated encrypted core.

### Rejection, moderation, and progress

- Advance the transport receipt cursor after a durably recorded reject/quarantine; do not pretend that cursor equals accepted CRDT heads.
- Missing dependencies, invalid operations, stale policy, unknown schemas, and cryptographic failures have distinct visible outcomes. Do not skip an unknown required game operation and continue divergent simulation.
- A rejected change cannot become a canonical ancestor. Descendants are blocked/quarantined with an explicit repair/rebase path.
- Prefer moderation tombstones/redaction projections over removing CRDT history. True contaminated-state recovery needs a trusted clean baseline and explicit descendant policy; it is separate from ordinary message deletion.
- Security failures isolate the affected stream/document where safe; no account-wide silent fallback to unsigned/legacy processing.

## Late join, baselines and retention

### Two different snapshot concepts

1. Verified local checkpoint: cached Automerge state backed by the client's verified accepted log. Speeds reload; does not establish history erasure or trust for another user.
2. Authorized admission baseline: current-state export deliberately admitted into a fresh document/baseline generation, with minimal necessary tombstones, schema/policy, accepted frontier commitments, and signed state-attestor provenance.

Do not send `Automerge.save(oldDoc)` to a no-history joiner and call it current-state-only. Reconstruct selected current values into a fresh Automerge document, using native text/block APIs, and audit the exported bytes for prior content exposure.

All peers following the new generation use the same approved baseline; old-generation writes do not automatically merge into it. Revalidate/rebase outstanding work explicitly. Baseline rotation is an authenticated transition, not a per-joiner independently generated genesis.

Any reader may propose a baseline. Acceptance requires independent replay or an explicitly policy-authorized reader attestor whose state authority is visible to the recipient. Server signatures or ordinary peer signatures alone are insufficient. A content-blind moderator cannot attest semantic state without a reader's evidence.

This is a deliberate trust tradeoff: a late joiner cannot independently prove a fully pruned opaque history without extra proofs or a trusted attestor. Quorum/proof machinery is deferred. If acceptable attestation cannot be arranged, retain replay or refuse fast admission rather than pretend heads prove correctness.

### Per-plugin history

| Plugin | Admission data | Retained state |
| --- | --- | --- |
| Chat | No history by default; optional explicit bounded selection grant | Mostly full message history, revisions/tombstones and reply relationships according to retention policy; partition/bucket rather than one unbounded document |
| Wiki | Verified current section/block tree and text | Current collaborative state; historical revisions only if separately authorized/retained |
| Calendar | Verified current events plus necessary deletion/recurrence state | Current event set, timezone/recurrence metadata, tombstones; not a full chat-style log |
| chatGame | Verified generator parameters, overlays, inventories and ordered frontier | Regenerable terrain excluded; enough provenance to replay/attest accepted state |

Explicit history grants disclose retained content through the chosen profile's authorized delivery mechanism. PGP key-slot grants may remain part of a PGP-recoverable profile; a strong profile must not silently gain a permanent static recovery slot. Preserve original author proofs. Grant authority, original author exclusion, limits, recipients and audit records must be explicit.

Baseline generation/fencing prevents purged tombstones or stale clients resurrecting deleted content. Audit-log retention, document compaction, crypto-secret erasure, and server ciphertext retention are separate policies.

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

## Contract fixtures

### Wiki/calendar contract fixtures

- Wiki: one document, ordered/nested sections/blocks, collaborative text/marks, all-member read, section-specific write/admin grants, concurrent edits/reorders/deletes, and immutable policy boundaries.
- Calendar: stable event IDs, event-owned versus shared edits, recurrence/timezone representation, explicit tombstones, concurrent edit/delete conflicts, and range-based projected reads.
- Calendar time-range correctness and tree integrity are domain invariants, not properties supplied automatically by Automerge.
- Include small fixture plugins/host harness cases demonstrating these needs. Do not build full scheduling, notifications, rich wiki authoring, or multi-page routing.

## Go persistence and routing

Extend existing stores incrementally, without making the Go server decrypt CRDT or game data:

- Registered room/scope/document/stream metadata with minimal visibility-safe fields.
- Signed control records and revision-checked membership/permission/baseline admission.
- Opaque device-targeted protocol packets and application envelopes, with durable operation outcomes and conflict checks.
- Per-stream delivery cursors/frontiers and existing room-level routing where appropriate.
- Authorized baseline chunks/manifests, ciphertext quotas, encrypted history-grant records, and retirement/tombstone metadata.
- Device prekeys/session setup delivery if required by the selected protocol, with atomic claim semantics.

Do not reuse experimental MLS tables/event names for non-MLS records or make them depend on MLS enablement. Reuse storage/auth patterns, not mislabeled state.

Room creation, display/data binding, initial policy, and required announcements/outcomes commit atomically. Avoid the existing compensation-only rollback pattern. Policy/role checks and append admission must be atomic with the controlling revision so revocation cannot race into an unauthorized accepted send.

Keep server locks short; snapshot under lock, release before I/O using existing store patterns. Publish in-memory state/broadcast only after durable commit. Add migrations and injected-failure/restart tests against disposable fixture databases; never reset the user's runtime state.

The plugin-document serving surface belongs to [phase 20](INDEX.md#phase-20--go-serving-surface).

## Host-visible conflict UI

- Coordinate conflict-specific interaction and verification with [phase 22a](INDEX.md#phase-22a); do not defer required recovery beyond the feature release.
- When a shared mutation conflicts with recipient blocking or another open authorization boundary, explain the scope, prerequisite, and whether the mutation was buffered, blocked, forked, or needs rebase.
- Do not silently substitute UI filtering for failed cryptographic or authorization boundaries.
- Keep rejected/out-of-date operations available for retry or recovery only after the user can understand the current policy and causal prerequisites.
- Identify incomplete or unequal collaboration state without inventing recipient completeness or a falsely complete canonical history.
- Distinguish same-audience concurrent edits from blocked recipient/policy mutations. A deterministic best-guess projection may be evaluated for semantically safe conflicts, but must preserve/reveal alternatives where possible and never imply that the losing value was accepted.
- Present conflict outcomes promptly and transparently to affected collaborators. Design undo/redo and copy/paste recovery so they do not overwrite unrelated collaborator work or bypass current authorization.
- Research references: [Figma's multiplayer design](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/) documents optimistic local updates, server-order conflict handling, and collaborative undo; [Automerge conflict documentation](https://automerge.org/docs/reference/documents/conflicts/) describes retaining concurrent values for inspection; [Yjs UndoManager](https://docs.yjs.dev/api/undo-manager) describes scoped selective undo/redo. These are references, not authority to replace phase 22's security gates.

## Verification

#### Authorization/convergence

- Two/three-peer permutations of concurrent wiki/calendar/chat operations converge to the same accepted heads/projection for the same admitted policy/log.
- Reject hidden losing conflict writes, missing-dependency Trojan changes, object replacement/deletion/reparenting, unauthorized marks/counters, actor forks, mutable author/creation metadata, multi-target mutations outside the declared grant, and stale permission changes.
- Membership/private-room/DM checks on create, send, fetch, snapshot, receipt, grants, subscriptions and metadata paths.
- Server/room moderator scopes, section write/admin rights, inherited denies and no escalation; explicit announcement before temporary access and removal on authority loss, final exit, disconnect or expiry.
- No fabricated admin `include`, arbitrary peer snapshot, or matching-heads shortcut admits unauthorized state.
- Game simultaneous pickup/placement, inventory consumption, duplicated commands, gaps, unrelated streams, incompatible operations, baseline/replay mismatch, and relay-order conflicts.

#### Persistence/delivery/history

- Crash at every protocol-state/outbox/cursor/canonical-commit boundary; uncertain response and repeated identical operation; changed-content same ID rejected.
- Concurrent tabs, stale owner lease/generation, account/server/room/grant changes, reload, storage quota/failure and recovery.
- Join with no history, limited chat history, fresh state baseline, removal/reinvite, device enrollment/revocation and unread pre-cutoff delivery.
- Exported fresh baseline contains no excluded historical message/text values; baseline transitions do not silently merge stale generations or resurrect tombstones.
- Go transaction/approval/persistence failures and server restart yield no partial room/display/policy records or broadcast of uncommitted state.

- **Original framework tests, still required:**
  - two offline peers converge to identical heads after reconnect;
  - the gatekeeper rejects tampered policy headers, non-author edits, `createdAt` changes, multi-target Trojan changes and non-writer writes;
  - an authorized moderation `exclude` restores identical heads across honest peers.

## Deferred follow-ups and conflicts

### Navigation and multi-document plugins: deferred

Revisit host-registered logical URLs such as `sandbox://<registered-plugin>/<document-route>`, exact canonicalization, permitted route context, source/destination grants, user-intent policy, history/back behavior and multi-document wiki.

These are logical identifiers, never filesystem/network URLs. Navigation permission must not imply document/service access. Retain per-generation teardown and visible failures. The future contract should support a multi-document plugin without forcing one room per wiki page.

The iframe document/MessageChannel serving foundation is in scope, but cross-document navigation is still deferred. Do not implement `sandbox:` routing, browser custom protocols or automatic cross-plugin loading now. Child links remain subject to browser policy and host-mediated privileged requests; their handlers are not a security guarantee against scripted navigation.

### Cross-plugin services: deferred

Later evaluate host-mediated registered virtual RPC, caller/target consent, schemas, limits, timeout/cancel versus side effects, idempotency, cycles/reentrancy and information-flow risks. No arbitrary `fetch`, HTTP proxy, credentials, external headers, or shared plugin realm. Local document APIs in this plan are host capabilities, not cross-plugin services.

### Governance: separate work

Owner/moderator/delegated permissions use explicit authenticated authority now. Reserve a typed policy-decision seam for later approval-required operations, without implementing ballots/quorums.

Conflicting choices to resolve later:

- Single admitted transition order versus multi-signer/quorum finality and fork reconciliation.
- Server/room co-owner actions versus quorum requirements for membership, moderation, upgrades, baseline acceptance and recovery.
- Voting-permission inheritance and electorate changes after a proposal begins; announced temporary administrator access is excluded from voting by direction.
- State attestation by an authorized reader versus independently verifiable history or a genuine quorum trust model.
- Whether a server operator controls the authoritative owner bootstrap or only hosts a client-pinned owner policy.

Do not declare a universally trusted admin, trust arbitrary agreeing peers, or retroactively treat ordinary moderator approval as consensus.

### Other unresolved gates

- Approval of encryption profile and whether FS/PCS is app-wide, selected-profile/transport-only, or deliberately not a release requirement for PGP-recoverable scopes.
- Non-MLS protocol/library, browser and licensing feasibility if a ratcheted profile is selected.
- Per-author blocking versus shared-state convergence, snapshot/history/moderator grant precedence, and acceptable collaboration audience boundaries.
- Agreed iframe threat model/plaintext-release policy, exact parent/child CSP, worker denial, standard-header/prelude implementation and supported-browser evidence.
- Exact chosen compromise model with local history, PGP recovery and backup retention.
- Supported Automerge operation-inspection API and resource thresholds on realistic documents.
- Admission-baseline attestor authority and retained verification evidence.
- Exact stream partitioning, history-selection limits, key-retention windows, migration payload sizes and benchmark-derived quotas.

These are explicit implementation prerequisites or later decisions, not permission to choose insecure defaults.
