# Phase 23c: Room sub-tabs

Status: Planned; identity, access and exact prerequisites require a design decision before implementation.

## Goal

Allow a room to contain multiple selectable sub-rooms as tabs in the center
panel, such as a calendar, two text chats, and a game. A calendar plugin is a
separate prerequisite and is not included in this proposal.

## Decisions and implementation

- Define sub-room identity, naming, ordering, creation, deletion and access,
  including whether membership and visibility are inherited from the room.
- Specify independent plugin bindings, message and state isolation, unread
  indicators, persistence, synchronization and recovery for each sub-room.
- Design accessible tab selection and overflow for desktop and mobile, with
  clear current state and a usable composer for the selected sub-room.
- Preserve server blindness and existing authorization and plugin-isolation
  boundaries; decide what metadata may be exposed and how it is encrypted.
- Verify separate conversations and game state, permissions, navigation,
  persistence, device synchronization and accessibility.

Coordinate with [plugins](INDEX.md#phase-20),
[room membership](INDEX.md#phase-16), and
[workspace design](INDEX.md#phase-19). Before implementation, clarify whether the calendar prerequisite applies to all sub-tabs or only to the calendar example.
