# Authenticated client updates

Status: Unplanned; trust model and update UX are open.

Plan application update discovery, authenticated integrity, version negotiation, asset/cache lifecycle, mixed-version sessions, reload timing, failure and rollback. This is separate from verified plugin-release consent in [phase 20](../planned-phases/INDEX.md#phase-20); an app update must not expand plugin grants.

Preserve drafts and encrypted pending operations, show actionable update/reload and failure states, and avoid silently downgrading security. An integrity hash supplied by the same compromised origin is not independent protection. Decide the trust anchor and whether a service worker is appropriate; do not assume either.

Test interrupted updates, cached old assets, incompatible server versions, rollback and outbox recovery. Coordinate production compatibility decisions with [deployment](./deployment-and-release-continuity.md).
