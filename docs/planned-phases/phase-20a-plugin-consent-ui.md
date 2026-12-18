# Phase 20a: Plugin consent UI

Status: Planned with [phase 20](INDEX.md#phase-20); implementation details are open. Consent and plaintext-release gates apply before enabling the affected plugin release.

Plan trusted-shell plugin enablement, consent, revoke, scope, plaintext-release, unsupported-browser, and security-status surfaces. Plugins must not own these indicators or controls.

## Accepted interaction direction

- Offer contextual one-click install/allow from the room that needs the plugin.
- Offer a one-click upgrade/re-authorization flow. On the first upgrade, include a subordinate checkbox for opting into automatic enablement of future verified releases.
- Provide a settings submenu where users can revoke that plugin's future auto-update permission.
- Keep all prompts, status, and revoke controls in the trusted shell, never in the plugin.

## Consent boundary to carry into phase 20

- The user prefers an explicit, per-plugin opt-in that can authorize future verified releases, rather than prompting separately for every release.
- Automatic enablement must be limited to releases whose publisher identity and artifact digest verify under phase 20. Unverified releases fail closed.
- A release requesting new data/actions beyond the existing consent scope needs an explicit new grant; standing update consent is not a permission escalation.
- Revoke must stop future automatic enablement. Define whether it also disables a currently running release, how failed updates roll back, and how the grant behaves on unsupported/unvalidated browsers before implementation.
- This opt-in exception supersedes individual consent for every code release only after the phase 20 contract and release gates are updated. It does not relax the open plaintext-release policy.

## Verification

Test trusted-shell allow, scoped consent, verified upgrade, new-capability reauthorization, revoked auto-update consent and unsupported-browser/failure states. Verify a plugin cannot suppress or forge the controls and that unverified releases fail closed.

Related: [Phase 20](INDEX.md#phase-20).
