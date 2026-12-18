# Phase 37: Governance and voting workshop

## Status and prerequisites

This is agreed direction, not an implementation-ready specification. Implement proposals, ballots, threshold evaluation, and approved-action execution only after The foundational [ownership](INDEX.md#phase-12), [permissions](INDEX.md#phase-13), [membership](INDEX.md#phase-16), [temporary access](INDEX.md#phase-17), and [recovery](INDEX.md#phase-18) work, plus the [role-history log](INDEX.md#phase-14) for electorate/eligibility-at-time questions, and a separate specification and approval.

Earlier work may prepare a small typed allow/deny policy seam that can later represent `requiresApproval` and a policy reference; do not build proposal tables, voting controls, or a generic workflow engine before approval.

## UI prerequisites before implementation

- Coordinate the separately specified UI in [phase 37a](INDEX.md#phase-37a) with this feature's release.
- A separate approved specification must define proposal creation, eligible-voter display, ballots, interim visibility, deadlines, cancellation, option/tie/quorum states, results, and execution failure surfaces.
- UI must distinguish pending proposal approval from successful action execution and never represent a passed vote as a completed protected action.
- Hidden-room proposals and eligible voters must not leak room identity or membership through server-wide surfaces.

## Agreed direction

- Support proposals at server and room scope. Selected actions, such as posting or inviting, may require approval, including actions by owners.
- The electorate is all permanent members with the relevant voting permission, online or offline. Announced temporary administrator access never grants a vote. Required affirmatives use `ceil(N * percentage / 100)` once the percentage policy is democratically established; a single negative is not an automatic veto.
- Owners should be able to configure which administrator/moderator permission grants or revokes can require proposal approval. Vote type (binary or multiple choice where relevant) and approval threshold should be set through democratic governance rather than unilaterally dictated. The policy for changing these governance rules is itself an open specification decision.
- Multiple-option proposals use a ballot mode selected by the approved governance policy; ties apply no change. Keep action approvals and option votes distinct from message reactions.
- Protected ownership continuity and emergency server deletion require separately specified treatment.

## Candidate architecture

Use explicit typed policies, separate request/propose/approve/vote/configure capabilities, and immutable scoped pending actions with actor, payload digest, policy revision, and authorization context. Persist stable proposal/ballot IDs and idempotent resolution/execution. Candidate states include pending, approved, rejected, expired, cancelled, executing, executed, and failed.

Recheck actor authority, target existence, deletion, ownership continuity, and recipient policy at execution. A passed vote is not a successful action until execution commits; report execution failures. Scope signed events to eligible audiences and never namespace-broadcast hidden-room details.

## Decisions to resolve before implementation

- Electorate snapshot and consequences of later member removal, voting-permission revocation, transfer, or account deletion; proposer voting, abstention, ballot changes/visibility, interim totals, and zero-voter behavior. Consider freezing IDs and policy at creation; zero voters should not automatically approve.
- Approval bounds and exact rounding, how democratic policy changes select the threshold and ballot mode, deadlines, cancellation, cooldowns, duplicate proposals, offline reminders, early resolution, option quorum and winning-share rules, abstentions, ties, and status-quo/rerun handling.
- Governable actions and protected powers; whether governance policy changes themselves require approval; emergency deletion and inherited room-owner authority.
- Exact approved action binding: recipient-bound invites and post digests, stale encryption recipients, author availability, verified proposal summaries, typed option payloads, and policy revision effects.
- Proposal/notification rate limits and visibility of descriptions, ballots, results, targets, and eligible voters. Approval cannot manufacture old encryption keys.

## Validation and cleanup

After specification approval, test rounding, offline electorate, temporary-administrator exclusion, zero voters, ties/quorum, tampered/replayed ballots, restart, expiry, concurrent and exactly-once execution, protected owner actions, stale authority/recipients, failure reporting, and private-event isolation. Run focused and full affected suites, update docs, and remove code made obsolete by this phase only after migrating callers and confirming compatibility; preserve unrelated changes.
