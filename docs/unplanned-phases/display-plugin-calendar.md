# Display plugin: calendar

Explore a calendar display plugin for organizing and viewing events.

Status: Unplanned; scope and design are open. Follow the [plugin isolation plan](../planned-phases/INDEX.md#phase-20) and its open gates.

## Accepted product scope

The calendar work should cover:

- Viewing a simple shared event schedule.
- Creating and editing shared events.
- Recurring events and time-zone handling.
- Personal/private events alongside shared events.

This is broader than the small calendar contract fixture in phase 22. Keep the fixture focused on validating the generic document contract; implement the product calendar in a separate plugin phase.

## Boundaries and decisions

- Run as an isolated, host-mediated plugin under phase 20. The host retains consent, identity, authorization, security indicators, and mutation delivery state.
- Preserve phase 22's stable event IDs, ownership-aware edits, explicit deletion, recurrence/time-zone representation, range-based reads, and visible concurrent edit/delete conflicts.
- Define the data boundary between personal/private and shared events before designing sync, admission baselines, or plugin projections. A shared current-state baseline must not disclose private events or excluded history.
- Full scheduling, reminders/notifications, invitation workflows, and external calendar integrations are not implied by the accepted scope; specify them separately before adding them.

## Open decisions

- Define event visibility and edit rights for shared events versus personal/private events.
- Specify recurrence edits, timezone changes, deletion/tombstone behavior, and conflict recovery.
- Decide whether calendar scope is room-bound or can aggregate authorized scopes without leaking event metadata.
