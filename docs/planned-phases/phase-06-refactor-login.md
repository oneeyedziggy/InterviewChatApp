# Phase 06: Login page

## Outcome and boundaries

Reduce [login.tsx](../../src/pages/login.tsx) from its 1,002-line planning baseline to fewer than 800 lines; every new file must also be below 800. Preserve its route, default export and user flows. Follow the [shared workflow and completion gate](./phase-03-refactor-gpg.md#shared-rules-for-phases-0308) after [Phase 05](./phase-05-refactor-message-thread.md).

## Implementation

1. Re-search authentication, key/session, form and dialog helpers, **including outputs from every earlier phase**. Inspect [auth validation](../../src/utils/authValidation.ts), [authenticated transport](../../src/utils/authenticatedTransport.ts), [server registry](../../src/utils/serverRegistry.ts), existing password controls and the phase 03 GPG boundaries.
2. Consider extracting the account deletion dialog and its styles into a login-owned component and coherent bootstrap or submit orchestration into an appropriately placed hook/service. Keep DOM-dependent autofill behavior in the UI layer and pure authentication operations outside it where existing boundaries support this.
3. A styles-only extraction may not create enough room below 800 lines; measure the result and extract another coherent responsibility rather than compressing the page. Avoid transferring the entire state machine to an oversized hook.
4. Preserve callbacks/effect dependencies and public GPG imports where compatibility matters. Do not add a new identity fallback, routing model or validation policy.
5. Prefer supported modern JS/TS syntax where behavior-equivalent. Remove imports, helpers and other code made unused by these extractions after checking consumers; do not perform unrelated dead-code cleanup.

## Preserve

- New-account ID generation versus authoritative stored `keys.userId`, private-key persistence before registration responses, password unlock and challenge proof.
- Tenant/server selection, username namespace, membership labels, invites, redirects and existing error/loading behavior.
- Local-user selection/refresh, browser autofill synchronization, keyboard submit, password confirmation/generation and local account-deletion confirmation.
- Accessibility, dialog focus/dismissal, responsive layout and encrypted key/session storage.

## End-loaded verification

Inspect the existing [login tests](../../src/page-tests/login.test.tsx) early; add focused characterization only for uncovered moved workflows. Batch most testing and fix iterations after extraction and unused-code cleanup.

Run login tests with affected GPG persistence, auth validation and transport tests. Verify authoritative identity and lost-registration-response cases, server namespace and moved UI interactions; use browser checks for autofill/dialog behavior where needed. Then run relevant type-check/build/lint and **all client, all Go, and the complete E2E suite**. Fix phase-caused failures and rerun affected checks until passing.

## Acceptance

All required suites/checks pass on the final implementation; missing or failing suites block completion. Original and all new files are below 800 formatted physical lines. No routing/identity behavior changes, duplicated authentication helpers or phase-caused unused code remain. Record decisions, commands/results and sizes before [Phase 07](./phase-07-refactor-sqlite-store.md).
