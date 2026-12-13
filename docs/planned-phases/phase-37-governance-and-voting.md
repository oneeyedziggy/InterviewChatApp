# Phase 37: Governance and voting workshop

## Status and prerequisites

This is agreed direction, not an implementation-ready specification. Implement proposals, ballots, threshold evaluation, and approved-action execution only after the foundational [ownership](./phase-12-ownership-and-notifications.md), [permissions](./phase-13-permissions-and-roles.md), [membership](./phase-16-invite-only-rooms-and-membership.md), [temporary access](./phase-17-temporary-owner-access.md), and [recovery](./phase-18-deletion-and-recovery.md) work, plus the [role-history log](./phase-14-role-history-log.md) for electorate/eligibility-at-time questions, and a separate specification and approval.

Earlier work may prepare a small typed allow/deny policy seam that can later represent `requiresApproval` and a policy reference; do not build proposal tables, voting controls, or a generic workflow engine before approval.

## Agreed direction

- Support proposals at server and room scope. Selected actions, such as posting or inviting, may require approval, including actions by owners.
- Owners choose an approval percentage; the electorate is all permanent members with the relevant voting permission, online or offline. Announced temporary administrator access never grants a vote. Required affirmatives are `ceil(N * percentage / 100)`; a single negative is not an automatic veto.
- Owners may propose multiple options. Option voting is single-choice plurality with a minimum participation quorum; ties apply no change. Separate action approvals from option votes and existing message reactions.
- Protected ownership continuity and emergency server deletion require separately specified treatment.

## Candidate architecture

Use explicit typed policies, separate request/propose/approve/vote/configure capabilities, and immutable scoped pending actions with actor, payload digest, policy revision, and authorization context. Persist stable proposal/ballot IDs and idempotent resolution/execution. Candidate states include pending, approved, rejected, expired, cancelled, executing, executed, and failed.

Recheck actor authority, target existence, deletion, ownership continuity, and recipient policy at execution. A passed vote is not a successful action until execution commits; report execution failures. Scope signed events to eligible audiences and never namespace-broadcast hidden-room details.

## Decisions to resolve before implementation

- Electorate snapshot and consequences of later member removal, voting-permission revocation, transfer, or account deletion; proposer voting, abstention, ballot changes/visibility, interim totals, and zero-voter behavior. Consider freezing IDs and policy at creation; zero voters should not automatically approve.
- Approval bounds and exact rounding, deadlines, cancellation, cooldowns, duplicate proposals, offline reminders, early resolution, option quorum and winning-share rules, abstentions, ties, and status-quo/rerun handling.
- Governable actions and protected powers; whether governance policy changes themselves require approval; emergency deletion and inherited room-owner authority.
- Exact approved action binding: recipient-bound invites and post digests, stale encryption recipients, author availability, verified proposal summaries, typed option payloads, and policy revision effects.
- Proposal/notification rate limits and visibility of descriptions, ballots, results, targets, and eligible voters. Approval cannot manufacture old encryption keys.

## Validation and cleanup

After specification approval, test rounding, offline electorate, temporary-administrator exclusion, zero voters, ties/quorum, tampered/replayed ballots, restart, expiry, concurrent and exactly-once execution, protected owner actions, stale authority/recipients, failure reporting, and private-event isolation. Run focused and full affected suites, update docs, and remove code made obsolete by this phase only after migrating callers and confirming compatibility; preserve unrelated changes.
