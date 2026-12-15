# Phase 15a: Recipient metadata privacy

> **Overview:** [phase 15](INDEX.md#phase-15). **Coordinates with:** [phase 03 GPG refactor](INDEX.md#phase-03), [phase 14a authority proof](INDEX.md#phase-14a), and [phase 21 envelope design](INDEX.md#phase-21).

## Scope

- Audit applicable message, directory, room-name, consented-note, account-transfer, plugin, and experimental MLS encryption paths for recipient-key identifiers and stable identity/order mappings.
- Hide identifying OpenPGP recipient key IDs in new applicable ciphertext, subject to packet-level and compatibility verification. Wildcard IDs are a candidate, not an assumed complete design.
- Redesign directory-recipient deduplication/refresh so it does not depend on visible key IDs and cannot duplicate or broaden the recipient set.
- Preserve active account/login, account-transfer, and encryption flows. Coordinate file movement with phase 03; do not combine structural refactoring and crypto behavior changes in this phase.
- Document remaining leaks: recipient counts, sizes, timing, old ciphertext, a recipient's own decryption ability, and deliberate forwarding. Hidden key IDs do not prove which recipients an opaque envelope contains.
- Do not select or implement phase 21's final protection profile here.

## Acceptance

- Parse actual emitted OpenPGP packets and verify identifying IDs are hidden in the newly covered paths.
- Verify authorized recipients decrypt, excluded recipients do not, and refresh adds no duplicate or unauthorized recipients.
- Test login/account transfer plus affected plugin/MLS consumers. Block rollout if a required path cannot meet the contract; do not claim server-verifiable recipient completeness.
