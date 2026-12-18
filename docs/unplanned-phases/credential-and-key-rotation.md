# Credential and key rotation

Status: Unplanned; credential inventory and recovery model are open.

Distinguish server/operator credentials, application secrets, account identity and encryption keys, device keys and any plugin publisher credentials. Plan rotation, revocation, compromised-key response, recovery, authorization and operator/user feedback separately for each category.

Preserve authoritative identity, current key transfer and encrypted-history access; do not assume rotation alone provides forward secrecy or post-compromise security. Coordinate with [message crypto](../planned-phases/INDEX.md#phase-21), [trust UI](../planned-phases/INDEX.md#phase-21a) and [data recovery](./data-integrity-backup-and-recovery.md).

Decide key loss, revoked/offline devices, backup exposure, audit privacy and safety limits before implementation. Test compromised credentials, failed/interrupted rotation, reauthentication and recovery without exposing secrets in logs.
