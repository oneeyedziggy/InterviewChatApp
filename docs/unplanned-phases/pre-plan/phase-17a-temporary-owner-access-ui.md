# Phase 17a: Temporary owner access UI pre-plan

Status: Pre-plan; implementation details are open.

Plan explicit private-room temporary-entry actions and accessible temporary-presence, permanent-membership, and name-only states. Cover announcement, expiry/revoke, leave/exit, multi-tab behavior, and cache/reconciliation.

## Accepted entry point

Put the explicit Enter temporarily action in the eligible private-room row/context menu.

Preserve phase 17's server-committed announcement before room metadata/ciphertext or future recipient admission, the fixed one-hour cap, multi-tab aggregation, explicit exit, and distinction from permanent membership. Do not infer entry from opening settings, background fetches, pagination, or subscriptions. Entry grants no historical keys and never bypasses DM participant checks.

Related: [Phase 17](../../planned-phases/INDEX.md#phase-17).
