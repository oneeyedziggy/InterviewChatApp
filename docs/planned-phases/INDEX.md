# Stable plan references

This registry is the only source of phase file paths and referenced section fragments.
Read the [ordered overview](./README.md) or the [routing skill](../../.github/skills/plan-index/SKILL.md) to select relevant IDs, then resolve them here.

### Reference rules

- Link to this file's permanent phase or section ID, never to a phase filename. The headings below are immutable IDs, not display titles.
- For a phase ID, open its File link. For a section ID, follow its Phase ID to the File link, then find the named Fragment in that file. Markdown does not automatically redirect through this index.
- Each phase has exactly one File mapping. A section stores only its owning Phase and current Fragment, not another copy of the file path.
- On rename or move, change only the File mapping. On section rename, change only its Fragment mapping. Keep existing IDs even if the display number, title, or status changes.
- Completed phases live in `docs/complete/` without a filename prefix. Move the file and update its File mapping and Status; preserve its content except necessary link maintenance. Deferred phases retain their existing deferred status.
- New phases and referenced sections get unique IDs. Never recycle an ID. For retirement, retain the entry with `Retired: reason; follow [replacement](#replacement-id)` instead of silently reassigning it. For splits/merges, retain the old entry with explicit successor links and instructions; readers must choose the relevant successor.
- Keep execution order and dependency edges in the overview, not in the permanent IDs. Update routing when scope changes.
- Validate with `node scripts/check-plan-links.mjs`. The deploy build checks once before install/cleanup and may offer consented repairs of missing phase links using `docs/complete/`; it never silently edits documentation.

## mls-status

Status: deferred
File: [MLS implementation status](%5BDEFERRED%5D%20mls-implementation-status.md)

## phase-01a

Status: complete
File: [Phase 1a: Category contract and persistence](../complete/phase-01a-category-contract-and-persistence.md)

## phase-01b

Status: complete
File: [Phase 1b: Category mutations and synchronization](../complete/phase-01b-category-mutations-and-sync.md)

## phase-01c

Status: complete
File: [Phase 1c: Category management UI](../complete/phase-01c-category-management-ui.md)

## phase-01d

Status: complete
File: [Phase 1d: Initial category validation](../complete/phase-01d-category-validation.md)

## phase-01e

Status: complete
File: [Phase 1e: Advanced category management](../complete/phase-01e-advanced-category-management.md)

## phase-02

Status: complete
File: [Phase 02: Remove obsolete servers and Next.js-only code](../complete/phase-02-remove-obsolete-servers.md)

## phase-03

Status: complete
File: [Phase 03: GPG responsibilities](../complete/phase-03-refactor-gpg.md)

## phase-04

Status: complete
File: [Phase 04: Home actions](../complete/phase-04-refactor-home-actions.md)

## phase-05

Status: complete
File: [Phase 05: Message thread](../complete/phase-05-refactor-message-thread.md)

## phase-06

Status: complete
File: [Phase 06: Login page](../complete/phase-06-refactor-login.md)

## phase-07

Status: complete
File: [Phase 07: SQLite store](../complete/phase-07-refactor-sqlite-store.md)

## phase-08

Status: complete
File: [Phase 08: Socket handler infrastructure](../complete/phase-08-refactor-socket-handlers.md)

## phase-09

Status: complete
File: [Phase 09: Design brief and tokens](../complete/phase-09-design-brief-and-tokens.md)

## phase-10

Status: complete
File: [Phase 10: Accessible primitives](../complete/phase-10-accessible-primitives.md)

## phase-11

Status: complete
File: [Phase 11: Menu and list systematization](../complete/phase-11-workspace-and-menu-organization.md)

## phase-12

Status: complete
File: [Phase 12: Ownership and durable notifications](../complete/phase-12-ownership-and-notifications.md)

## phase-12a

Status: complete
File: [Phase 12a: Ownership foundation](../complete/phase-12a-ownership-foundation.md)

## phase-12b

Status: complete
File: [Phase 12b: Co-ownership, transfers, and notifications](../complete/phase-12b-ownership-transfers.md)

## phase-12c

Status: complete
File: [Phase 12c: Ownership UI](../complete/phase-12c-ownership-ui.md)

## phase-12d

Status: complete
File: [Phase 12d: Settings shell](../complete/phase-12d-settings-shell.md)

## phase-12e

Status: complete
File: [Phase 12e: Codebase feature audit](../complete/phase-12e-codebase-feature-audit.md)

## phase-12f

Status: complete
File: [Phase 12f: Error handling and user privacy](../complete/phase-12f-error-handling-and-user-privacy.md)

## phase-12g

Status: complete
File: [Phase 12g: Server menu adjustments](../complete/phase-12g-server-menu-adjustments.md)

## phase-12h

Status: complete
File: [Phase 12h: Zero-server onboarding](../complete/phase-12h-zero-server-onboarding.md)

## phase-13

Status: planned
File: [Phase 13: Permissions and roles](phase-13-permissions-and-roles.md)

## phase-13a

Status: planned
File: [Phase 13a: Capability foundation and enforcement](phase-13a-capability-foundation.md)

## phase-13b

Status: planned
File: [Phase 13b: Permission and role editors](phase-13b-permission-editors.md)

## phase-13c

Status: planned
File: [Phase 13c: Ownership visibility preferences](phase-13c-ownership-visibility-preferences.md)

## phase-14

Status: planned
File: [Phase 14: Role-history log](phase-14-role-history-log.md)

## phase-14a

Status: planned
File: [Phase 14a: Revisioned authority history and proof](phase-14a-authority-proof.md)

## phase-14b

Status: planned
File: [Phase 14b: Role-history UI decision](phase-14b-role-history-ui-decision.md)

## phase-15

Status: planned
File: [Phase 15: Scoped account blocking and encrypted block notes](phase-15-account-blocking-and-admin-recipients.md)

## phase-15a

Status: planned
File: [Phase 15a: Recipient metadata privacy](phase-15a-recipient-metadata.md)

## phase-15b

Status: planned
File: [Phase 15b: Scoped moderator and read-only policy](phase-15b-scoped-moderator-policy.md)

## phase-15c

Status: planned
File: [Phase 15c: Consented encrypted block notes](phase-15c-consented-block-notes.md)

## phase-16

Status: planned
File: [Phase 16: Invite-only rooms and membership](phase-16-invite-only-rooms-and-membership.md)

## phase-16a

Status: planned
File: [Phase 16a: Membership and invitation foundation](phase-16a-membership-foundation.md)

## phase-16b

Status: planned
File: [Phase 16b: Invite-only room release](phase-16b-private-room-release.md)

## phase-17

Status: planned
File: [Phase 17: Temporary server-wide administrator room access](phase-17-temporary-owner-access.md)

## phase-17a

Status: planned
File: [Phase 17a: Temporary owner access UI](phase-17a-temporary-owner-access-ui.md)

## phase-18

Status: planned
File: [Phase 18: Deletion and recovery](phase-18-deletion-and-recovery.md)

## phase-18a

Status: planned
File: [Phase 18a: Local notes and aliases](phase-18a-local-notes-and-aliases.md)

## phase-19

Status: planned
File: [Phase 19: Design foundation verification](phase-19-design-foundation-verification.md)

## phase-20

Status: planned
File: [Phase 20: Plugin iframe isolation](phase-20-plugin-iframe-isolation.md)

## phase-20a

Status: planned
File: [Phase 20a: Plugin consent UI](phase-20a-plugin-consent-ui.md)

## phase-21

Status: planned
File: [Phase 21: Message envelope and blocking crypto (msg-v3)](phase-21-message-envelope-and-blocking-crypto.md)

## phase-21a

Status: planned
File: [Phase 21a: Encryption and trust UI](phase-21a-encryption-trust-ui.md)

## phase-22

Status: planned
File: [Phase 22: Automerge document engine](phase-22-automerge-document-engine.md)

## phase-22a

Status: planned
File: [Phase 22a: Shared-document conflict UI](phase-22a-shared-document-conflict-ui.md)

## phase-23

Status: planned
File: [Phase 23: Chat sync on Automerge](phase-23-chat-sync-on-automerge.md)

## phase-23a

Status: planned
File: [Phase 23a: Notification and mute settings](phase-23a-notification-mutes.md)

## phase-23b

Status: planned
File: [Phase 23b: Room and user references and pings](phase-23b-room-user-references-and-pings.md)

## phase-23c

Status: planned
File: [Phase 23c: Room sub-tabs](phase-23c-room-subtabs.md)

## phase-23d

Status: planned
File: [Phase 23d: Server-independent experience exploration](phase-23d-server-independent-exploration.md)

## phase-24

Status: planned
File: [Phase 24: Reaction contract and projection](phase-24-reactions-contract.md)

## phase-25

Status: planned
File: [Phase 25: Encrypted transport and persistence](phase-25-reactions-transport-persistence.md)

## phase-26

Status: planned
File: [Phase 26: Client synchronization and local projection](phase-26-reactions-client-sync-projection.md)

## phase-27

Status: planned
File: [Phase 27: Reaction controls and picker](phase-27-reactions-ui-picker.md)

## phase-28

Status: planned
File: [Phase 28: End-to-end reaction rollout](phase-28-reactions-end-to-end-rollout.md)

## phase-29

Status: planned
File: [Phase 29: Historical authority integration](phase-29-reaction-policy-authority-history.md)

## phase-30

Status: planned
File: [Phase 30: Layered policy model and storage](phase-30-reaction-policy-model-and-storage.md)

## phase-31

Status: planned
File: [Phase 31: Layered policy editors](phase-31-reaction-policy-editors.md)

## phase-32

Status: planned
File: [Phase 32: Policy enforcement and rollout](phase-32-reaction-policy-enforcement.md)

## phase-33

Status: planned
File: [Phase 33: Alternate theme families](phase-33-alternate-theme-families.md)

## phase-34

Status: planned
File: [Phase 34: Portable custom themes and recommendations](phase-34-portable-custom-themes.md)

## phase-35

Status: planned
File: [Phase 35: Opt-in decorative effects](phase-35-decorative-effects.md)

## phase-36

Status: planned
File: [Phase 36: Expressive-theme validation](phase-36-expressive-theme-validation.md)

## phase-37

Status: planned
File: [Phase 37: Governance and voting workshop](phase-37-governance-and-voting.md)

## phase-37a

Status: planned
File: [Phase 37a: Governance UI](phase-37a-governance-ui.md)

## phase-38

Status: planned
File: [Phase 38: WebRTC calls (plugin extension)](phase-38-webrtc-calls.md)

## phase-38a

Status: planned
File: [Phase 38a: Calls UI](phase-38a-calls-ui.md)

## mls-status--enabling-mls

Phase: [mls-status](#mls-status)
Fragment: `enabling-mls`

## phase-03--shared-rules-for-phases-0308

Phase: [phase-03](#phase-03)
Fragment: `shared-rules-for-phases-0308`

## phase-09--stylesheet-ownership-addendum

Phase: [phase-09](#phase-09)
Fragment: `stylesheet-ownership-addendum`

## phase-09--ux-audit-findings

Phase: [phase-09](#phase-09)
Fragment: `ux-audit-findings`

## phase-09--workspace-reference-and-composition

Phase: [phase-09](#phase-09)
Fragment: `workspace-reference-and-composition`

## phase-11--inventory-and-design-decisions

Phase: [phase-11](#phase-11)
Fragment: `inventory-and-design-decisions`

## phase-11--menu-organization-and-layout-plan

Phase: [phase-11](#phase-11)
Fragment: `menu-organization-and-layout-plan`

## phase-11--permission-and-membership-controls

Phase: [phase-11](#phase-11)
Fragment: `permission-and-membership-controls`

## phase-11--verification-and-delivery

Phase: [phase-11](#phase-11)
Fragment: `verification-and-delivery`

## phase-13--administration-ui

Phase: [phase-13](#phase-13)
Fragment: `administration-ui`

## phase-15--open-gates

Phase: [phase-15](#phase-15)
Fragment: `open-gates`

## phase-20--go-serving-surface

Phase: [phase-20](#phase-20)
Fragment: `go-serving-surface`

## phase-20--open-gates

Phase: [phase-20](#phase-20)
Fragment: `open-gates`

## phase-20--release-requirements-carried-over

Phase: [phase-20](#phase-20)
Fragment: `release-requirements-carried-over`

## phase-21--open-gates

Phase: [phase-21](#phase-21)
Fragment: `open-gates`

## phase-22--deferred-follow-ups-and-conflicts

Phase: [phase-22](#phase-22)
Fragment: `deferred-follow-ups-and-conflicts`

## phase-22--original-framework-retained-with-corrections

Phase: [phase-22](#phase-22)
Fragment: `original-framework-retained-with-corrections`

## phase-24--standard-phase-completion-gate

Phase: [phase-24](#phase-24)
Fragment: `standard-phase-completion-gate`

