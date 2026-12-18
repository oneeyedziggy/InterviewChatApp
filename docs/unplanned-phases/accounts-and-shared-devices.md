# Accounts and devices

Status: Unplanned; account/device trust and sharing models are open.

Treat these as distinct cases: one account used across multiple devices, and multiple accounts using one device or browser. Inventory current account/key-transfer behavior before designing either model. Decide device authorization and revocation, shared-device account switching, local storage/cache isolation, sessions, key handling, recovery and logout consequences.

Preserve authoritative account identity, DM visibility, scoped access and user consent; do not expose one account's plaintext, drafts, keys or settings to another. Coordinate with [message and device trust](../planned-phases/INDEX.md#phase-21), [trust UI](../planned-phases/INDEX.md#phase-21a) and [credential rotation](./credential-and-key-rotation.md).

Plan understandable device/account management and failure states. Test shared-browser switching, lost or revoked devices, offline access, interrupted transfer and storage cleanup without destroying unrelated accounts' data.
