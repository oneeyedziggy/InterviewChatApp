# Phase 28: End-to-end reaction rollout

**Prerequisite:** [Phase 27](./phase-27-reactions-ui-picker.md). Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate).

## Implement and verify

- Exercise real signed clients and the isolated Go server with at least two accounts: shared rooms, DMs and nested replies; add/toggle/remove, multiple contributors, ordering, count threshold, hover/focus/touch access, local blocking and unblocking. Include a third nonparticipant proving DM send/fetch/broadcast isolation.
- Verify reconnect, offline recipient catch-up, history pagination, restart, duplicate/unknown-outcome retry, missing key and malformed or unverified events. Confirm reload reproduces the same verified reaction state and that incomplete history is visibly distinguished from zero reactions.
- Inspect captured payloads and disposable persisted data for sentinel plaintext emoji, targets, user names, room names and server names; assert no reaction-specific plaintext leak. Confirm only existing opaque IDs and documented transport metadata are exposed. Test strict server-signature mode and avoid weakening fail-closed behavior.
- Validate edit/delete and room resolution, account/server switching, responsive layout, virtual scrolling, keyboard navigation and device/account-local MRU. Ordinary encrypted text chat is the release scope; do not claim the experimental MLS DM service is integrated unless separately implemented and tested.
- Define version compatibility: unsupported clients/events and mixed-version deployments must not corrupt messages or pretend reactions are synchronized. Enable the feature only after the client and server path pass its checks. Document user behavior, encryption/metadata, limitations, availability and recovery in current documentation.

## Cleanup and completion

After confirming all callers migrated, remove phase-obsolete rollout scaffolding, temporary compatibility shims and unused tests/imports; do not remove supported older-message paths. Run targeted client/Go and browser cases, then affected full client and Go suites, build/type-check/lint and the applicable isolated E2E suite. Record commands and results. **Done:** the production text-chat interaction is durable and verified end to end; a failing or unavailable required check blocks rollout.
