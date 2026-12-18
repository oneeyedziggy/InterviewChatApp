# Deployment and release continuity

Status: Unplanned; supported environments and service objectives are open.

Plan reproducible deployment artifacts, configuration validation, health/readiness, HTTPS, proxy and plugin-origin DNS/TLS, operator runbooks, traffic draining, rolling restarts and explicit failure/rollback states. Coordinate with [plugin deployment](../planned-phases/INDEX.md#phase-20), [chat sync](../planned-phases/INDEX.md#phase-23), [client updates](./client-ota-updates.md) and [scaling](./horizontal-scaling-and-failover.md).

Specify when a deployment is production-ready, protocol/schema compatibility windows, backup and recovery; separately approve any change to the current disposable-test-data/no-legacy-lane assumption. Do not require migration code in each current changeset.

Decide operator controls and user-visible disconnect/reconnect states. Verify clean deployments, interrupted rollouts, rollback/read-only paths and WebSocket reconnection against agreed availability and data-loss targets.
