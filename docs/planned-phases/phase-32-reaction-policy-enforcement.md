# Phase 32: Policy enforcement and rollout

**Prerequisite:** [Phase 31](./phase-31-reaction-policy-editors.md). Follow the [shared gate](./phase-24-reactions-contract.md#standard-phase-completion-gate).

## Implement and verify

- Apply the verified effective policy to reaction selection, displayed buttons, counts and reactor lists. Keep disallowed underlying contributions without destructive deletion. Recompute on policy edits, role-history changes, category moves, DM edits, message rules, block/unblock and reconnect. If a previously permitted emoji becomes allowed again, restore its underlying current state and global order.
- Reject or ignore unauthorized or invalid policy changes on compliant clients even when a malicious client sends them. Fail closed, with explicit unavailable/recovery UI, when required policy/authority history cannot be verified; do not silently expand the allowed set. The encrypted relay cannot enforce emoji semantics against a modified client; document that this is a client-enforced safety boundary, not censorship or protection against what another participant can view.
- Run real multi-user scenarios across server → category → room → message and server → DM → message; test author and admins, DM participants' independent restrictions, ancestor override feedback, concurrent edits, late grants/revocations and post-demodding verification. Verify hide/restore without losing events, plus blocked-user filtering throughout.
- Test unauthorized signatures, replay, missing history and keys, offline catch-up, scope crossover, forged histories, known rollback/equivocation detection and the explicit residual assumptions from phase 29. Verify outsiders cannot fetch DM data and plaintext emoji, rules and names are absent from server fixtures. Test mobile, keyboard, touch and virtualized post resizing.
- Document user/admin operation, inheritance, categories and Unicode caveats, role-history prerequisites, verification failures, privacy metadata and limits. Roll out only once all required prerequisites and verification are complete.

## Cleanup and completion

Remove phase-obsolete enforcement shims, temporary feature gates, unused imports and superseded phase-owned paths only after checking consumers; keep retained reaction history. Run focused client/Go and browser tests followed by affected full suites and applicable build/type-check/lint. Record commands, results and unresolved limits. **Done:** shared restrictions converge for compliant clients, restore hidden reactions correctly, and enforce only guarantees actually supported by verified authority history.
