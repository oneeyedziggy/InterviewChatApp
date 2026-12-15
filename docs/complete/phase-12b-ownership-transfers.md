# Phase 12b: Co-ownership, transfers, and notifications

 **Depends on:** [12a ownership foundation](../planned-phases/INDEX.md#phase-12a), [16a membership foundation](../planned-phases/INDEX.md#phase-16a), and [15c consented notes](../planned-phases/INDEX.md#phase-15c).
> **Coordinates with:** [phase 16b private-room release](../planned-phases/INDEX.md#phase-16b).

## Scope

- Support multiple explicit owner seats for servers and rooms. Adding a co-owner does not replace existing owners.
- Transfer immediately replaces only the acting owner's seat. Validate the target's server membership; a deliberate room-owner grant or transfer may atomically establish permanent room membership.
- Preserve the final-effective-owner invariant. The last server owner cannot relinquish without a transfer. The last explicit room owner can relinquish only by atomically falling back to the current server-owner group; inheritance follows later server-owner changes.
- Preserve owner seats during leave, removal, role loss, and account deletion until a valid transfer/fallback commits.
- Before ordinary UI grants moderation or explicit co-ownership, show the actor the applicable voluntary encrypted block notes and their incomplete-coverage warning. First-owner bootstrap and initial room-creator ownership are the accepted bootstrap exceptions.
- Persist actor-attributed immutable control events and an idempotent notification outbox in the same transaction. Notices must not masquerade as user-authored chat. Route room events only to the authorized room audience.
- Keep transfer independent of temporary entry: temporary administrators are never ownership-transfer targets by virtue of that access.
- The backend transfer/co-owner behavior is complete; owner status and management UI is [phase 12c](../planned-phases/INDEX.md#phase-12c).

## Acceptance

- Test concurrent ownership changes, last-owner races, inherited fallback, explicit owner transfer, membership side effects, restart, and injected failures.
- Verify events/outbox entries have stable IDs, correct attribution, offline retry behavior, no self-DMs, and no private-room namespace leaks.
- Verify notes are previewed where applicable without turning a voluntary note into a promotion veto.
