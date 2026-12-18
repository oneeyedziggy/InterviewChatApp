# Offline delivery and authorized relays

Status: Unplanned comparison; relay operation and acceptance policy are open.

Build on the encrypted outbox and durable outcome lookup in [phase 22](../planned-phases/INDEX.md#phase-22) and [phase 23](../planned-phases/INDEX.md#phase-23), not a new unsigned message lane. Compare client-held pending work with separately authorized store-and-forward relays when authoritative hosts are unreachable.

Distinguish a relay receipt from an authoritative commit; if no authorized durable party is reachable, do not claim remote acceptance or guaranteed delivery. Define encryption, recipients, metadata, retention, quotas, replay, revocation, stale authority, revalidation and ambiguous outcomes before selecting a relay.

Plan user-visible offline, pending, received-by-relay, accepted, rejected and recovery states only where each is actually supported. Verify retries, membership changes, bounded storage, restart and cross-host catch-up with [failover](./horizontal-scaling-and-failover.md).
