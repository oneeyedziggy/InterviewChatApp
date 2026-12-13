# Phase 26: Client synchronization and local projection

**Prerequisite:** [Phase 25](./phase-25-reactions-transport-persistence.md). Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate).

## Implement

- Integrate verified, decrypted reaction events with [message state](../../src/utils/homeSocket/messageState.ts), [server-message handling](../../src/utils/homeSocket/handlers/serverMessage.ts), initial/history loading and the current room/account lifecycle. Keep reaction state independently keyed by authoritative room and stable message IDs so message replacement, edits, pagination, reply loading and room-name reconciliation cannot erase or misattach it.
- Validate sender signature and room/message context before projection. Buffer event-before-message and reordered delivery within bounded limits; recover gaps through history. Treat inaccessible, unverified or undecryptable events as an explicit incomplete/unavailable state, never as zero contributions. Handle unknown send outcome with a retry using the same operation identity and avoid success-shaped failures.
- Resolve blocked identities via existing [identity mapping](../../src/utils/identityMap.ts) and [settings](../../src/utils/userSettings.ts), accounting for username versus stable ID. Conservatively avoid displaying/counting a possibly blocked unresolved identity until it can be resolved; explain incomplete state rather than silently asserting a full count. Recompute immediately on block, unblock and identity-directory updates. Preserve verified underlying events needed to restore visibility.
- Stop and fence asynchronous work on account, server or room change. Handle deletes, edits, message visibility and access changes without exposing deleted/system messages or cross-DM state. Avoid persisting decrypted reactions in an unprotected cache.

## Tests and cleanup

Cover replay/reconnect, out-of-order and event-before-message delivery, legacy IDs, message replacement and room resolution, delayed/missing keys, bad signature, block/unblock and unresolved identity, deletion, user/room switch during async work, duplicate actions and failed retries. Assert counts, names, order and explicit incomplete states, not only receipt of an event.

Remove superseded phase-owned listeners and helpers only after finding all consumers. Run focused socket, identity, message and client projection tests plus applicable checks. **Done:** complete history yields correct local projections, partial history is surfaced, and no data crosses a scope boundary.
