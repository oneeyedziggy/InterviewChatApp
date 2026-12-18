# Phase 37a: Governance UI

Status: Planned with [phase 37](INDEX.md#phase-37); implementation details remain open and require the separately approved governance specification.

Plan proposal creation, eligible voters, ballots, deadlines, cancellations, interim visibility, tie/quorum/results, execution outcomes, and hidden-room privacy only after a separate approved governance specification exists.

## Accepted priorities and direction

- Prioritize votes on invite creation and, if a user-kick/removal capability exists, user removal. A targeted source search did not identify a clear member-kick action; verify this in the full feature audit before treating it as an existing feature.
- Owners should be able to configure which administrator/moderator permission grants or revokes can be placed under proposal/vote requirements.
- Vote type (binary or multiple choice where relevant) and approval threshold should be democratically selectable, rather than unilaterally dictated. This includes deciding how governance-policy changes themselves are authorized.
- Keep proposals and ballots distinct from message reactions. A passed vote is not successful execution; revalidate authority and commit the approved action before reporting success.

## Decisions still required

- Define the electorate and voter eligibility at proposal creation and resolution, including offline members, permission changes, temporary administrators, and private-room visibility.
- Specify how a community proposes and approves changes to voting rules, permission-to-vote configuration, threshold, and ballot type.
- Define quorum, ties, abstentions, ballot visibility/changes, deadlines, cancellation, and execution failures before planning UI implementation.
- Preserve phase 37's protections for ownership continuity, emergency server deletion, recipient-bound invitations, and hidden-room privacy.

## Verification

After specification approval, test proposal, ballot, eligibility, deadline, tie/quorum, cancellation and execution-failure states across authorized and unauthorized viewers. A successful vote must not appear as a committed action before execution succeeds.

Related: [Phase 37](INDEX.md#phase-37).
