# Planned phases

The single ordered plan series for this repository. Each file is self-contained. Read **only** the phases relevant to your change; the [`plan-index` skill](../../.github/skills/plan-index/SKILL.md) maps code areas to phases.

The [stable registry](./INDEX.md) maps permanent phase and section IDs to current files. Follow an ID to its File link; for a section ID, resolve its Phase and then find its Fragment. Only the registry stores phase paths and referenced fragments.

Completed phases live in [../complete/](../complete/) without filename prefixes (content frozen except link maintenance); `[DEFERRED]` = parked, not scheduled. Numbering is execution order, not priority; parallel tracks are noted in "Depends on".

## Index

| # | Phase | Depends on |
| --- | --- | --- |
| 01a?01e | [COMPLETE] categories: [01a](INDEX.md#phase-01a), [01b](INDEX.md#phase-01b), [01c](INDEX.md#phase-01c), [01d](INDEX.md#phase-01d), [01e](INDEX.md#phase-01e) | ? |
| 02 | [COMPLETE] [Remove obsolete servers and Next-only code](INDEX.md#phase-02) | ? |
| 03 | [COMPLETE] [Refactor: gpg (shared refactor rules live here)](INDEX.md#phase-03) | 02 |
| 04 | [COMPLETE] [Refactor: home actions](INDEX.md#phase-04) | 03 |
| 05 | [COMPLETE] [Refactor: message thread](INDEX.md#phase-05) | 04 |
| 06 | [COMPLETE] [Refactor: login](INDEX.md#phase-06) | 05 |
| 07 | [COMPLETE] [Refactor: SQLite store](INDEX.md#phase-07) | 06 |
| 08 | [COMPLETE] [Refactor: socket handlers](INDEX.md#phase-08) | 07 |
| 09 | [COMPLETE] [Design brief and tokens (+ UX audit findings)](INDEX.md#phase-09) | 02 (parallel with 03?08) |
| 10 | [COMPLETE] [Accessible primitives](INDEX.md#phase-10) | 09 |
| 11 | [COMPLETE] [Menu and list systematization](INDEX.md#phase-11) | 10 |
| 12 | [COMPLETE] [Ownership and notifications](INDEX.md#phase-12) (12a foundation, 12b transfers, 12c UI) | 08 |
| 12d | [COMPLETE] [Settings shell](INDEX.md#phase-12d) | 10, 11 |
| 12e | [COMPLETE] [Codebase feature audit](INDEX.md#phase-12e) | none; early, repeatable |
| 12f | [COMPLETE] [Error handling and user privacy](INDEX.md#phase-12f) | none; early foundation |
| 12g | [COMPLETE] [Server menu adjustments](INDEX.md#phase-12g) | 11 |
| 12h | [COMPLETE] [Zero-server onboarding](INDEX.md#phase-12h) | 09, 11 |
| 13 | [Permissions and roles](INDEX.md#phase-13) (13a foundation, 13b editors) | 12a |
| 13c | [Ownership visibility preferences](INDEX.md#phase-13c) | 12; coordinate with 13b |
| 14 | [Role-history log](INDEX.md#phase-14) (14a proof) | 13a |
| 14b | [Role-history UI decision verification](INDEX.md#phase-14b) | 14; no browsable UI |
| 15 | [Scoped blocking and encrypted notes](INDEX.md#phase-15) (15a–15c) | 14a; 15a also follows 03 |
| 16 | [Invite-only rooms and membership](INDEX.md#phase-16) (16a foundation, 16b release) | 13a, 14a; 16b also follows 11, 12b and 15a–15c |
| 17 | [Temporary server-wide administrator access](INDEX.md#phase-17) | 16b |
| 17a | [Temporary access UI](INDEX.md#phase-17a) | 16b; deliver with 17 |
| 18 | [Deletion and recovery](INDEX.md#phase-18) | 12b, 16b, 17, 11 |
| 18a | [Local notes and aliases](INDEX.md#phase-18a) | 11; coordinate lifecycle with 18 |
| 19 | [Design foundation verification](INDEX.md#phase-19) | 18, 12d, 12g, 12h |
| 20 | [Plugin iframe isolation (QuickJS ? LEGACY)](INDEX.md#phase-20) | 08 |
| 20a | [Plugin consent UI](INDEX.md#phase-20a) | 08; deliver required consent with 20 |
| 21 | [Message envelope and blocking crypto (msg-v3)](INDEX.md#phase-21) | 15a, 15b, 20 |
| 21a | [Encryption and trust UI](INDEX.md#phase-21a) | 15a, 15b, 20; deliver relevant states with 21 and 23 |
| 22 | [Automerge document engine](INDEX.md#phase-22) | 20, 21 |
| 22a | [Shared-document conflict UI](INDEX.md#phase-22a) | 20, 21; deliver relevant recovery with 22 |
| 23 | [Chat sync on Automerge](INDEX.md#phase-23) | 22 |
| 23a | [Notification and mute settings](INDEX.md#phase-23a) | 23; coordinate with 23b |
| 23b | [Room and user references and pings](INDEX.md#phase-23b) | 23; coordinate with 23a |
| 23c | [Room sub-tabs](INDEX.md#phase-23c) | 16, 20, 19; calendar prerequisite scope open |
| 23d | [Server-independent experience exploration](INDEX.md#phase-23d) | none for exploration; implementation separately gated |
| 24 | [Reactions: contract](INDEX.md#phase-24) | 23 |
| 25 | [Reactions: transport and persistence](INDEX.md#phase-25) | 24 |
| 26 | [Reactions: client sync and projection](INDEX.md#phase-26) | 25 |
| 27 | [Reactions: UI and picker](INDEX.md#phase-27) | 26 |
| 28 | [Reactions: end-to-end rollout](INDEX.md#phase-28) | 27 |
| 29 | [Reaction policy: authority and history](INDEX.md#phase-29) | 28, 14 |
| 30 | [Reaction policy: model and storage](INDEX.md#phase-30) | 29 |
| 31 | [Reaction policy: editors](INDEX.md#phase-31) | 30 |
| 32 | [Reaction policy: enforcement](INDEX.md#phase-32) | 31 |
| 33 | [Alternate theme families](INDEX.md#phase-33) | 19 |
| 34 | [Portable custom themes](INDEX.md#phase-34) | 33 |
| 35 | [Opt-in decorative effects](INDEX.md#phase-35) | 34 |
| 36 | [Expressive-theme validation](INDEX.md#phase-36) | 35 |
| 37 | [Governance and voting](INDEX.md#phase-37) | 12, 13, 14, 16, 17, 18 |
| 37a | [Governance UI](INDEX.md#phase-37a) | approved governance specification; deliver with 37 |
| 38 | [WebRTC calls](INDEX.md#phase-38) | 20, 21 |
| 38a | [Calls UI](INDEX.md#phase-38a) | 20, 21; deliver with 38 |
| ? | [Deferred: MLS implementation status](INDEX.md#mls-status) | ? |

## Tracks

- **Immediate and cross-cutting:** 12d settings is first; 12e audit and 12f privacy-safe errors run early alongside independent tracks. 12g server menus and 12h onboarding precede their 19 verification.
- **Personal workspace:** 13c ownership visibility coordinates with 13b; 18a local notes and aliases coordinates with 18 lifecycle and 19 workspace work without blocking unrelated deletion.
- **Cleanup and refactor:** 02 ? 03 ? 04 ? 05 ? 06 ? 07 ? 08.
- **Design foundation:** 02 ? 09 ? 10 ? 11, running in parallel with the refactors. It merges back at 18 (deletion UI), then 19.
- **Ownership, roles and blocking:** 08 -> 12a -> 13a -> 14a; 11 + 12b + 13b + 15c -> 12c UI; then the subphase dependencies below. Phase 18 follows ownership transfer, private-room release, temporary access, and phase 11 UI.
- **Platform:** 08 -> 20 (iframe plugins); 15a + 15b + 20 -> 21 (msg-v3) -> 22 (Automerge) -> 23 (chat on Automerge).
- **Reactions:** 23 ? 24?28; then 28 + 14 ? 29?32.
- **Expressive themes:** 19 ? 33 ? 34 ? 35 ? 36.
- **Late phases:** 12 + 13 + 14 + 16 + 17 + 18 -> 37 (governance); 20 + 21 -> 38 (WebRTC).
- **User-facing release work:** 17a, 20a, 21a, 22a, 37a and 38a are coordinated with their owning phase and are release requirements where applicable, not reasons to ship an incomplete owner first. Phase 14b verifies an already-decided absence of browsable history UI.
- **Further workspace/chat:** 23a and 23b follow chat sync; 23c sub-tabs need a scoped calendar decision. 23d is exploration only and does not approve any server-independent product.

### Ownership, permissions and private-room subphase order

The overview numbers remain unchanged. The following subphases express execution dependencies; use these edges instead of treating an entire overview as a prerequisite:

| Subphase | Depends on |
| --- | --- |
| [12a ownership foundation](INDEX.md#phase-12a) | 08 |
| [13a capability foundation](INDEX.md#phase-13a) | 12a |
| [14a authority proof](INDEX.md#phase-14a) | 13a |
| [15a recipient metadata](INDEX.md#phase-15a) | 03; coordinate with 21 |
| [15b scoped moderator policy](INDEX.md#phase-15b) | 13a, 14a, 15a |
| [13b permission editors](INDEX.md#phase-13b) | 11, 13a, 14a; gate moderation grants on 15c |
| [16a membership foundation](INDEX.md#phase-16a) | 13a, 14a |
| [15c consented block notes](INDEX.md#phase-15c) | 13b, 14a, 15a, 16a |
| [12b ownership transfers](INDEX.md#phase-12b) | 12a, 15c, 16a |
| [COMPLETE] [12c ownership UI](INDEX.md#phase-12c) | 11, 12b, 13b, 15c |
| [16b private-room release](INDEX.md#phase-16b) | 11, 12b, 13a, 14a, 15a–15c, 16a |
| 17 temporary administrator access | 16b |
| 18 deletion and recovery | 11, 12b, 16b, 17 |

## Global invariants

These apply to every phase. Phase files may restate them but must not contradict them.

- **Server blindness.** The server may store/route ciphertext, authoritative IDs, and the minimum authorization/routing metadata needed for server-enforced access. It must not learn plaintext messages, room names, block-note contents, recipient fingerprints, or block lists. Encrypted name/note metadata remains ciphertext; do not describe it as plaintext disclosure.
- **Signed mutations.** WebSocket mutations use canonical client signing and detached server verification. Strict server-signature mode stays fail-closed.
- **Authoritative identity and IDs.** Prefer `keys.userId`. Server-assigned room IDs are authoritative; clients never synthesize them. Message IDs are deterministic.
- **Derived room read.** Every active server member can read every ordinary open room; permanent membership grants read in an invite-only room. Do not expose an editable read-deny control or leave a private-room member without read.
- **DM privacy.** Participant checks apply on create, send and fetch, on both client and server. Never add an administrator as a DM participant. The scoped server-wide block exception applies only when that administrator is already a participant.
- **Scoped account-wide blocking.** Block preferences are account-wide; compliant clients omit blocked identities' keys except for explicitly designated scoped owners/moderators within their authority. Private-room nonmembers receive no message keys before membership or announced entry. This is client-enforced; the server cannot verify opaque recipients. See [phase 15](INDEX.md#phase-15).
- **History policy (per scope).** Chat: no pre-join history by default, plus optional explicit, bounded, authorized history grants. Wiki, calendar and game: a verified current-state admission baseline. Never send a full old document as a "current-state" baseline.
- **No new legacy lanes.** Persistent test data is wiped; do not add legacy read lanes, dual-write, or migration solely to support a replaced protocol. Remove only paths proven exclusive to retired behavior; preserve active account/key-transfer and current-format readers unless a separately approved replacement makes them obsolete.
- **Plugins are untrusted.** All plugin code, including first-party code, runs in isolated, server-served sandboxed iframe documents with MessageChannel bridges ([phase 20](INDEX.md#phase-20)). There is no QuickJS fallback.
- **Persistence discipline.** Snapshot under lock, do I/O outside the lock, commit before broadcast, and keep multi-record creates atomic.

## Open decision gates

These are tracked in the named phases. Do not pick a default silently.

| Gate | Phase |
| --- | --- |
| FS/PCS requirement and encryption-profile choice (PGP-wrapper value vs ratcheting) | [21](INDEX.md#phase-21--open-gates) |
| Iframe plaintext-release policy (accept residual risk vs withhold) | [20](INDEX.md#phase-20--open-gates) |
| Shared-document divergence when a block hides a prerequisite | [15](INDEX.md#phase-15--open-gates), [22](INDEX.md#phase-22--deferred-follow-ups-and-conflicts) |
| Optional proof of recipient completeness; no client warning without an approved proof | [15](INDEX.md#phase-15--open-gates), [21](INDEX.md#phase-21--open-gates) |
| Automerge inspection API and resource thresholds; baseline attestor authority | [22](INDEX.md#phase-22--deferred-follow-ups-and-conflicts) |

## Maintaining this series

- Add, renumber or re-scope phases here **and** in the `plan-index` skill in the same change.
- Use permanent registry IDs for every phase/section reference. On rename/move, update only the registry File mapping; on section rename, update its Fragment mapping. Never change or recycle IDs; retain retired entries with explicit successor guidance.
- When a phase finishes, move it to `docs/complete/` without a filename prefix and update its registry File/Status. Preserve completed content except necessary link maintenance, including relative assets.
- Run `node scripts/check-plan-links.mjs` for reference integrity. The deploy build checks once before install/cleanup; it can offer consented completed-file repairs, never silent edits.
- Phases 12–18 are overviews; keep their lettered subphase documents and dependency edges above in sync. Completed category phases allow link-only maintenance under the same rule.
