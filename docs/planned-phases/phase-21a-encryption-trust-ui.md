# Phase 21a: Encryption and trust UI

Status: Planned with [phase 21](INDEX.md#phase-21) and [phase 23](INDEX.md#phase-23); implementation details are open. Release the corresponding indicators with the behavior they describe.

Plan a unified security/trust surface for selected compromise profile, retained-key exposure, missing or untrusted devices, recipient eligibility, offline key delivery, incomplete history, verification failure, and recovery. Do not warn about recipient completeness without approved proof.

## Accepted UI direction

- Prioritize contextual inline status in the message/room experience.
- Let users choose whether to see positive verification confirmations or only policy/security violations.
- On verification failure, show a non-content placeholder clearly marked as verification failed, with retry/details. Never render invalid plaintext as trusted content.
- Distinguish verification failure from ordinary missing history, unknown delivery, or an offline eligible device.
- Keep the indicators host-owned. Do not claim recipient completeness or warn that a recipient was omitted without an approved proof mechanism.

Related: [Phase 21](INDEX.md#phase-21) and [Phase 23](INDEX.md#phase-23).

## Still gated

- Do not select the phase 21 encryption/retention profile here.
- Define exactly which cryptographic failures are retryable, what details are safe to reveal, and how the placeholder behaves during offline recovery.
- Preserve fail-closed verification and the distinction between an invalid record and incomplete transport history.

## Verification

Test verification failure placeholders, missing history and untrusted/offline devices as distinct states, including accessible retry/details. Verify positive-confirmation preferences cannot suppress violations or reveal invalid plaintext.
