# Phase 13c: Ownership visibility preferences

Status: Planned; scope and visibility decisions below require approval before implementation.

## Goal

Let an owner independently opt out of displaying ownership badges and of
preferential ranking in the People list. The preferences affect presentation,
not ownership, permissions, authorization, or audit history.

## Decisions and implementation

- Decide whether each preference applies per server or per room, how it follows
  co-ownership and transfers, and whether it is shared with other members or
  only affects the owner's own view.
- Define how a hidden owner is presented in role-sorted lists without revealing
  the preference indirectly, and how authorized ownership-management and
  security surfaces identify owners when necessary.
- Add accessible owner-controlled settings, persist them with an appropriate
  privacy and synchronization model, and handle failures explicitly.
- Verify badge visibility, ranking, changes across sessions and devices,
  co-owners, transfers, and authorization with both settings independently set.
  Do not claim anonymity if ownership is still discoverable elsewhere.

Coordinate with [ownership](INDEX.md#phase-12),
[roles](INDEX.md#phase-13), and the
[menu system](INDEX.md#phase-11).
