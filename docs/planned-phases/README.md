# Planned phases

The single ordered plan series for this repository. Each file is self-contained. Read **only** the phases relevant to your change; the [`plan-index` skill](../../.github/skills/plan-index/SKILL.md) maps code areas to phases.

Filename prefixes: `[COMPLETE]` = done (content frozen); `[DEFERRED]` = parked, not scheduled. Numbering is execution order, not priority; parallel tracks are noted in "Depends on".

## Index

| # | Phase | Depends on |
| --- | --- | --- |
| 01a?01e | [COMPLETE] categories: [01a](./%5BCOMPLETE%5D%20phase-01a-category-contract-and-persistence.md), [01b](./%5BCOMPLETE%5D%20phase-01b-category-mutations-and-sync.md), [01c](./%5BCOMPLETE%5D%20phase-01c-category-management-ui.md), [01d](./%5BCOMPLETE%5D%20phase-01d-category-validation.md), [01e](./%5BCOMPLETE%5D%20phase-01e-advanced-category-management.md) | ? |
| 02 | [COMPLETE] [Remove obsolete servers and Next-only code](./%5BCOMPLETE%5D%20phase-02-remove-obsolete-servers.md) | ? |
| 03 | [Refactor: gpg (shared refactor rules live here)](./phase-03-refactor-gpg.md) | 02 |
| 04 | [Refactor: home actions](./phase-04-refactor-home-actions.md) | 03 |
| 05 | [Refactor: message thread](./phase-05-refactor-message-thread.md) | 04 |
| 06 | [Refactor: login](./phase-06-refactor-login.md) | 05 |
| 07 | [Refactor: SQLite store](./phase-07-refactor-sqlite-store.md) | 06 |
| 08 | [Refactor: socket handlers](./phase-08-refactor-socket-handlers.md) | 07 |
| 09 | [Design brief and tokens (+ UX audit findings)](./phase-09-design-brief-and-tokens.md) | 02 (parallel with 03?08) |
| 10 | [Accessible primitives](./phase-10-accessible-primitives.md) | 09 |
| 11 | [Workspace and menu organization](./phase-11-workspace-and-menu-organization.md) | 10 |
| 12 | [Ownership and notifications](./phase-12-ownership-and-notifications.md) (12a foundation, 12b transfers) | 08 |
| 13 | [Permissions and roles](./phase-13-permissions-and-roles.md) (13a foundation, 13b editors) | 12a |
| 14 | [Role-history log](./phase-14-role-history-log.md) (14a proof) | 13a |
| 15 | [Scoped blocking and encrypted notes](./phase-15-account-blocking-and-admin-recipients.md) (15a–15c) | 14a; 15a also follows 03 |
| 16 | [Invite-only rooms and membership](./phase-16-invite-only-rooms-and-membership.md) (16a foundation, 16b release) | 13a, 14a; 16b also follows 11, 12b and 15a–15c |
| 17 | [Temporary server-wide administrator access](./phase-17-temporary-owner-access.md) | 16b |
| 18 | [Deletion and recovery](./phase-18-deletion-and-recovery.md) | 12b, 16b, 17, 11 |
| 19 | [Design foundation verification](./phase-19-design-foundation-verification.md) | 18 |
| 20 | [Plugin iframe isolation (QuickJS ? LEGACY)](./phase-20-plugin-iframe-isolation.md) | 08 |
| 21 | [Message envelope and blocking crypto (msg-v3)](./phase-21-message-envelope-and-blocking-crypto.md) | 15a, 15b, 20 |
| 22 | [Automerge document engine](./phase-22-automerge-document-engine.md) | 20, 21 |
| 23 | [Chat sync on Automerge](./phase-23-chat-sync-on-automerge.md) | 22 |
| 24 | [Reactions: contract](./phase-24-reactions-contract.md) | 23 |
| 25 | [Reactions: transport and persistence](./phase-25-reactions-transport-persistence.md) | 24 |
| 26 | [Reactions: client sync and projection](./phase-26-reactions-client-sync-projection.md) | 25 |
| 27 | [Reactions: UI and picker](./phase-27-reactions-ui-picker.md) | 26 |
| 28 | [Reactions: end-to-end rollout](./phase-28-reactions-end-to-end-rollout.md) | 27 |
| 29 | [Reaction policy: authority and history](./phase-29-reaction-policy-authority-history.md) | 28, 14 |
| 30 | [Reaction policy: model and storage](./phase-30-reaction-policy-model-and-storage.md) | 29 |
| 31 | [Reaction policy: editors](./phase-31-reaction-policy-editors.md) | 30 |
| 32 | [Reaction policy: enforcement](./phase-32-reaction-policy-enforcement.md) | 31 |
| 33 | [Alternate theme families](./phase-33-alternate-theme-families.md) | 19 |
| 34 | [Portable custom themes](./phase-34-portable-custom-themes.md) | 33 |
| 35 | [Opt-in decorative effects](./phase-35-decorative-effects.md) | 34 |
| 36 | [Expressive-theme validation](./phase-36-expressive-theme-validation.md) | 35 |
| 37 | [Governance and voting](./phase-37-governance-and-voting.md) | 12, 13, 14, 16, 17, 18 |
| 38 | [WebRTC calls](./phase-38-webrtc-calls.md) | 20, 21 |
| ? | [Deferred: MLS implementation status](./%5BDEFERRED%5D%20mls-implementation-status.md) | ? |

## Tracks

- **Cleanup and refactor:** 02 ? 03 ? 04 ? 05 ? 06 ? 07 ? 08.
- **Design foundation:** 02 ? 09 ? 10 ? 11, running in parallel with the refactors. It merges back at 18 (deletion UI), then 19.
- **Ownership, roles and blocking:** 08 -> 12a -> 13a -> 14a; then the subphase dependencies below. Phase 18 follows ownership transfer, private-room release, temporary access, and phase 11 UI.
- **Platform:** 08 -> 20 (iframe plugins); 15a + 15b + 20 -> 21 (msg-v3) -> 22 (Automerge) -> 23 (chat on Automerge).
- **Reactions:** 23 ? 24?28; then 28 + 14 ? 29?32.
- **Expressive themes:** 19 ? 33 ? 34 ? 35 ? 36.
- **Late phases:** 12 + 13 + 14 + 16 + 17 + 18 -> 37 (governance); 20 + 21 -> 38 (WebRTC).

### Ownership, permissions and private-room subphase order

The overview numbers remain unchanged. The following subphases express execution dependencies; use these edges instead of treating an entire overview as a prerequisite:

| Subphase | Depends on |
| --- | --- |
| [12a ownership foundation](./phase-12a-ownership-foundation.md) | 08 |
| [13a capability foundation](./phase-13a-capability-foundation.md) | 12a |
| [14a authority proof](./phase-14a-authority-proof.md) | 13a |
| [15a recipient metadata](./phase-15a-recipient-metadata.md) | 03; coordinate with 21 |
| [15b scoped moderator policy](./phase-15b-scoped-moderator-policy.md) | 13a, 14a, 15a |
| [13b permission editors](./phase-13b-permission-editors.md) | 11, 13a, 14a; gate moderation grants on 15c |
| [16a membership foundation](./phase-16a-membership-foundation.md) | 13a, 14a |
| [15c consented block notes](./phase-15c-consented-block-notes.md) | 13b, 14a, 15a, 16a |
| [12b ownership transfers](./phase-12b-ownership-transfers.md) | 12a, 15c, 16a |
| [16b private-room release](./phase-16b-private-room-release.md) | 11, 12b, 13a, 14a, 15a–15c, 16a |
| 17 temporary administrator access | 16b |
| 18 deletion and recovery | 11, 12b, 16b, 17 |

## Global invariants

These apply to every phase. Phase files may restate them but must not contradict them.

- **Server blindness.** The server may store/route ciphertext, authoritative IDs, and the minimum authorization/routing metadata needed for server-enforced access. It must not learn plaintext messages, room names, block-note contents, recipient fingerprints, or block lists. Encrypted name/note metadata remains ciphertext; do not describe it as plaintext disclosure.
- **Signed mutations.** WebSocket mutations use canonical client signing and detached server verification. Strict server-signature mode stays fail-closed.
- **Authoritative identity and IDs.** Prefer `keys.userId`. Server-assigned room IDs are authoritative; clients never synthesize them. Message IDs are deterministic.
- **Derived room read.** Every active server member can read every ordinary open room; permanent membership grants read in an invite-only room. Do not expose an editable read-deny control or leave a private-room member without read.
- **DM privacy.** Participant checks apply on create, send and fetch, on both client and server. Never add an administrator as a DM participant. The scoped server-wide block exception applies only when that administrator is already a participant.
- **Scoped account-wide blocking.** Block preferences are account-wide; compliant clients omit blocked identities' keys except for explicitly designated scoped owners/moderators within their authority. Private-room nonmembers receive no message keys before membership or announced entry. This is client-enforced; the server cannot verify opaque recipients. See [phase 15](./phase-15-account-blocking-and-admin-recipients.md).
- **History policy (per scope).** Chat: no pre-join history by default, plus optional explicit, bounded, authorized history grants. Wiki, calendar and game: a verified current-state admission baseline. Never send a full old document as a "current-state" baseline.
- **No new legacy lanes.** Persistent test data is wiped; do not add legacy read lanes, dual-write, or migration solely to support a replaced protocol. Remove only paths proven exclusive to retired behavior; preserve active account/key-transfer and current-format readers unless a separately approved replacement makes them obsolete.
- **Plugins are untrusted.** All plugin code, including first-party code, runs in isolated, server-served sandboxed iframe documents with MessageChannel bridges ([phase 20](./phase-20-plugin-iframe-isolation.md)). There is no QuickJS fallback.
- **Persistence discipline.** Snapshot under lock, do I/O outside the lock, commit before broadcast, and keep multi-record creates atomic.

## Open decision gates

These are tracked in the named phases. Do not pick a default silently.

| Gate | Phase |
| --- | --- |
| FS/PCS requirement and encryption-profile choice (PGP-wrapper value vs ratcheting) | [21](./phase-21-message-envelope-and-blocking-crypto.md#open-gates) |
| Iframe plaintext-release policy (accept residual risk vs withhold) | [20](./phase-20-plugin-iframe-isolation.md#open-gates) |
| Shared-document divergence when a block hides a prerequisite | [15](./phase-15-account-blocking-and-admin-recipients.md#open-gates), [22](./phase-22-automerge-document-engine.md#deferred-follow-ups-and-conflicts) |
| Optional proof of recipient completeness; no client warning without an approved proof | [15](./phase-15-account-blocking-and-admin-recipients.md#open-gates), [21](./phase-21-message-envelope-and-blocking-crypto.md#open-gates) |
| Automerge inspection API and resource thresholds; baseline attestor authority | [22](./phase-22-automerge-document-engine.md#deferred-follow-ups-and-conflicts) |

## Maintaining this series

- Add, renumber or re-scope phases here **and** in the `plan-index` skill in the same change.
- When a phase finishes, rename it with the `[COMPLETE] ` prefix and leave its content frozen.
- Phases 12–18 are overviews; keep their lettered subphase documents and dependency edges above in sync. Do not edit completed category phases.
