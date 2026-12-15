# Phase 12c: Ownership UI

> **Overview:** [phase 12](../planned-phases/INDEX.md#phase-12). **Depends on:** [phase 11](../planned-phases/INDEX.md#phase-11), [12b ownership transfers](../planned-phases/INDEX.md#phase-12b), [13b permission editors](../planned-phases/INDEX.md#phase-13b), and [15c consented block notes](../planned-phases/INDEX.md#phase-15c).

## Scope

- Expose authoritative server and room ownership status in server and room settings, using server-assigned IDs and stable local identity names.
- Distinguish explicit room ownership, inherited server ownership, and temporary administrator presence. Never imply that temporary entry is permanent ownership or membership.
- Add owner roster/list surfaces for authorized viewers, with explicit, inherited, and actor-attributed state. Keep private-room ownership and membership details hidden from unauthorized users.
- Add signed add-co-owner, transfer, and relinquish actions from the existing room/user/server action surfaces. Add permanent membership side effects visibly and confirm target scope.
- After a target with a known block report is selected for an ordinary co-owner or explicit room-owner grant, show applicable voluntary encrypted notes or a clearly marked unavailable-note placeholder and an explicit incomplete-coverage acknowledgment. Do not show a generic warning or require acknowledgment when no report is available; do not imply that missing notes mean no block exists.
- Never make a block note or warning a promotion veto. Keep first-owner bootstrap and initial room-creator ownership outside ordinary grant preview requirements.
- Render typed ownership notifications and ownership announcements as server/control records, never as forged user-authored chat. Provide pending, success, failure, stale-state, retry, reconnect catch-up, and duplicate-neutralized states.
- Provide offline notification retry and stable event identity without displaying success before durable commit.

## Acceptance

- Test server owner and room owner rosters, explicit versus inherited status, co-owner add, seat replacement transfer, final-owner rejection, room membership side effects, and account/server leave continuity.
- Test target selection, report-present/missing-note acknowledgment, no-report grants without acknowledgment, blocked subjects, authorized room/server scopes, and withdrawal/stale-note states.
- Test notification rendering, no self-DM, hidden-room audience filtering, reconnect replay, retry, and no partial-success display.
- Test keyboard, touch, screen-reader status, narrow layouts, stale ownership data, persistence failure, and duplicate submission.

## Implementation status

- Implemented: server and room ownership dialogs, explicit/inherited/effective status, owner rosters, owner badges in the People list, current-owner management and user-target co-owner actions, signed add/transfer/relinquish requests, server/room/user action placement, report-gated note placeholders and acknowledgment, pending/error states, and reconnect ownership-event projection.
- Remaining work is intentionally not part of 12c: encrypted named block-note delivery, withdrawal/stale handling, and consent/manual-sharing flows belong to [phase 15c](../planned-phases/INDEX.md#phase-15c). 12c is complete with the owner/status/action UI and an explicit unavailable/incomplete warning that remains active until 15c replaces it.
