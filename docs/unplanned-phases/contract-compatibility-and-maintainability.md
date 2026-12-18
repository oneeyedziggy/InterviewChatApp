# Contract compatibility and maintainability

Status: Unplanned; ownership and supported-version windows are open.

Evaluate versioned client/server/plugin contracts, protocol fixtures, supported browsers, conformance tests, deprecation ownership and CI. Coordinate with [plugin isolation](../planned-phases/INDEX.md#phase-20), [message envelopes](../planned-phases/INDEX.md#phase-21), [document sync](../planned-phases/INDEX.md#phase-22) and [deployment](./deployment-and-release-continuity.md).

Fail explicitly on incompatible versions and surface actionable user/operator guidance. Test approved mixed-version combinations and rollback constraints when compatibility windows are actually chosen. Preserve the current disposable-data assumption; do not introduce legacy readers, dual writes or per-changeset migration machinery by default.
