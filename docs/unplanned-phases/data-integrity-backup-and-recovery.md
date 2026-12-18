# Data integrity, backup, and recovery

Status: Unplanned; failure model and recovery objectives are open.

Plan corruption detection, crash/disk-full and I/O failure handling, transaction integrity, consistency checks, backup retention and tested restore. Build on [deletion](../planned-phases/INDEX.md#phase-18), [document admission](../planned-phases/INDEX.md#phase-22) and their existing commit-before-broadcast and generation-fencing requirements.

Distinguish logical deletion from erasure and disclose independent backups and local copies. Restore must not silently roll back authority, resurrect deleted records, reuse cryptographic nonce/counter state, or report damaged data as valid. Define when writes stop, which recovery evidence is required, and how operators and users see failures.

Choose realistic recovery point/time objectives and key/device recovery policy. Verify with disposable fault-injection, restart and restore drills, and post-restore consistency checks; do not claim a backup is recoverable without testing it.
