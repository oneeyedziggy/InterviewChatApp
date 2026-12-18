# Horizontal scaling and failover

Status: Unplanned architecture comparison; no replication model is selected.

Compare multiple load-balanced hosts backed by shared authoritative transactional storage/logs with client-managed lists of authenticated fallback endpoints representing one logical service. Specify service identity, discovery, authority, ordering, cross-host fan-out, fencing, durable acknowledgment, idempotency, WebSocket reconnection and failure domains. A load balancer or shared SQLite file alone does not establish these guarantees.

Decide partition behavior, single-writer versus replicated commit, quorum if applicable, and measurable availability/durability targets. Never silently accept split-brain authority, conflicting commits, stale membership or unrelated fallback hosts. CRDT convergence is not a substitute for authorization.

Show degraded/failover status to users and operators without leaking identifying diagnostics. Exercise multi-host failures, concurrent writes, partitions, reconnect, deduplication and authorized catch-up; coordinate with [offline delivery](./offline-delivery-and-relays.md), [phase 22](../planned-phases/INDEX.md#phase-22) and [phase 23](../planned-phases/INDEX.md#phase-23).
