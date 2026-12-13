# Phase 03: GPG responsibilities

## Outcome and boundaries

Reduce [gpg.ts](../../src/utils/gpg.ts) from its 1,858-line planning baseline to fewer than 800 lines; every new file, including tests, must also be below 800. Preserve its public API and all cryptographic and persistence behavior. Follow the shared workflow and completion gate below.

## Implementation

1. Inventory public exports, imports and nearby tests. Re-search [crypto helpers](../../src/utils/crypto), [private key broker](../../src/utils/privateKeyBroker.ts), [server registry](../../src/utils/serverRegistry.ts), [username identity](../../src/utils/usernameIdentity.ts) and authentication helpers before proposing extractions. This establishes the first reusable boundaries for later phases.
2. Sketch a dependency direction before moving code. Candidate responsibilities are key storage/broker caching, encrypted tenant session/key maps, OpenPGP primitives and message envelopes, shared-account transfer, and login/auto-relogin. Prefer cohesive modules under the existing crypto/auth utility ownership; names and exact splits depend on the refreshed inventory.
3. Retain the existing `gpg` import surface as a compatibility facade where needed. Lower-level modules must not import that facade and create cycles. Keep one authoritative unlocked-key cache and one auto-relogin coordination mechanism, not per-module copies. Extract shared types without introducing runtime cycles.
4. Separate the large storage responsibility further if its actual formatted size would exceed the limit. Moving all persistence into a single oversized replacement does not satisfy this phase.
5. Prefer supported modern JS/TS syntax in changed code where behavior-equivalent. Remove imports, helpers and code made unused by these moves after checking dynamic consumers and compatibility exports; leave unrelated cleanup alone.

## Preserve

- Storage key names, encrypted private-key envelopes, tenant alias resolution and exact-ID precedence, session isolation and background-session activation semantics.
- Broker/cache restoration and clearing, password unlock, account transfer and public-key metadata.
- Authoritative `keys.userId` for login and auto-relogin; never add an identity-map fallback.
- Existing ciphertext/envelope formats, recipient filtering, signature verification policy and dates, errors and notifications. Do not combine extraction with cryptographic or error-policy redesign.

## End-loaded verification

Inspect coverage early; add focused characterization only for uncovered moved behavior. Batch most tests and fix iterations after the coherent extraction and unused-code cleanup, not after every move.

Run the GPG persistence, transfer and zero-knowledge tests together, plus login, authentication/signing and recipient consumers affected by the new boundaries. Verify tenant separation, broker loss, authoritative identity, tampered ciphertext, blocked recipients and compatible facade imports. Then run relevant type-check/build/lint and **all client, all Go, and the complete E2E suite** as required by the index; iterate and rerun affected checks until passing.

## Acceptance

All required suites and checks pass on the final implementation; failures or unavailable suites block completion. Original and all new files are below 800 formatted physical lines. No import cycles, duplicated cache state, lost exports, or phase-caused unused code remain. Record extraction/reuse decisions, commands/results and final sizes here before proceeding to [Phase 04](./phase-04-refactor-home-actions.md).

## Shared rules for phases 03–08

Phases 03–08 are behavior-preserving structural refactors. They run before the feature phases that touch the same files (notably [phase 21](./phase-21-message-envelope-and-blocking-crypto.md) for `gpg.ts`). Never combine them with crypto, protocol, or behavior redesign.

### Outcome and boundaries

Reduce the active code files listed below to fewer than 800 physical lines each through behavior-preserving extraction. Every new file created by a phase, including tests, must also be fewer than 800 lines after formatting. Do not achieve the target through minification, removing useful whitespace, or moving the problem into another oversized file.

These are implementation plans, not completed refactors. Execute the phases sequentially so each can reuse earlier extractions.

### Inventory and execution order

The planning inventory covered tracked and untracked, non-ignored worktree files over 900 lines. Counts are planning baselines, not current guarantees; remeasure before implementation.

| Phase | Original file | Baseline lines |
| --- | --- | ---: |
| [03: GPG](./phase-03-refactor-gpg.md) | [gpg.ts](../../src/utils/gpg.ts) | 1,858 |
| [04: Home actions](./phase-04-refactor-home-actions.md) | [homeActions.ts](../../src/utils/homeActions.ts) | 1,120 |
| [05: Message thread](./phase-05-refactor-message-thread.md) | [MessageThread.tsx](../../src/components/home/MessageThread.tsx) | 2,021 |
| [06: Login](./phase-06-refactor-login.md) | [login.tsx](../../src/pages/login.tsx) | 1,002 |
| [07: SQLite store](./phase-07-refactor-sqlite-store.md) | [sqlite_store.go](../../server-go/internal/server/sqlite_store.go) | 1,806 |
| [08: Socket handlers](./phase-08-refactor-socket-handlers.md) | [socket_handlers.go](../../server-go/internal/server/socket_handlers.go) | 1,090 |

No additional eligible files were found between 901 and 1,000 lines. Exclude Markdown, JSON, lockfiles, Rust, stylesheets, generated output, runtime databases, and dead code such as the `server-express` tree. Also exclude the MLS-only browser device test, DM message session, and server MLS tests; see [MLS status](./%5BDEFERRED%5D%20mls-implementation-status.md). Preserve MLS integration in shared files that remain in scope; exclusion is not permission to delete it.

### Required workflow for every phase

1. Inspect the owning implementation, nearby tests, current worktree changes and consumers. Recheck the file's responsibilities and size; adapt the proposed boundaries to the code actually present.
2. **Search again before each file's phase**, including all files created by earlier phases. Inspect matching utilities, hooks, components, handlers and store methods before introducing another helper. Reuse an exact semantic match or extend a close match only when doing so preserves its callers' behavior. Otherwise extract a cohesive domain-owned helper; do not create a generic dumping ground. Recheck overlaps and import cycles after extraction.
3. Keep the original public entry point and intended behavior. Prefer modern JavaScript/TypeScript syntax supported by the configured targets and repository conventions in changed code, only where behavior-equivalent. No unrelated syntax sweeps. Go changes follow existing Go conventions.
4. Batch the coherent extraction and dependent call-site changes. Preserve state/cache ownership, effect timing, error reporting, asynchronous ordering and compatibility. Read applicable local framework guidance before frontend changes; inspect current build configuration rather than assuming Next.js APIs or adding a base path.
5. Before final validation, remove imports, helpers, files and code made unused by this phase. Check static and dynamic consumers and compatibility exports first. Do not remove unrelated pre-existing dead code or revert user changes.
6. Put **most testing and iteration at the end**, after extraction and cleanup. Inspect coverage early and add a few characterization tests for uncovered moved behavior when necessary. Do not require baseline runs or tests after every small move; use an early targeted check only to resolve a specific risk.
7. Run focused combined test selectors, relevant type-check/build/lint, then **all client tests, all Go tests, and the complete end-to-end suite in every phase**. Resolve failures caused by the phase and rerun affected checks and suites after fixes. If a final change affects multiple suites, rerun each affected suite. Do not claim completion based on a run predating a relevant change.
8. Recount the original and every new file after formatting, inspect the final diff, and record commands, results, reuse decisions and file sizes in the phase document.

### Invariants

- Preserve canonical signed WebSocket claims and detached verification, authoritative `keys.userId`, server-assigned room IDs, deterministic legacy message IDs, DM participant/visibility checks, recipient selection, and fail-closed server-signature verification.
- Preserve encryption formats, storage keys, migrations, tenant isolation, transaction/rollback behavior and lock ownership. Snapshot under the server lock, then perform persistence I/O after releasing that lock.
- Preserve UI accessibility, nested replies, scrolling and `min-height: 0`, and separate top-level children for layouts that count children.
- Keep structural changes separate from feature, schema, protocol, logging or error-policy changes. Do not silently add defaults or swallow errors in new helpers.

### Validation and completion gate

Use the existing project commands: `npm test -- --run`, `go -C server-go test ./...`, and `npm run test:e2e` for the full suites. Use the existing lint/build commands and configured TypeScript check for client changes; verify their current definitions before execution. Use disposable test data and the established isolated E2E runner, never runtime databases.

A phase is complete only when all three full suites pass, relevant checks pass, original and new files are each below 800 lines, phase-caused unused code is removed, and preserved behavior is verified. Failed, skipped, unavailable or unverified required suites block completion. Report pre-existing failures explicitly rather than calling the phase done or expanding into unrelated fixes. Missing tooling or browser prerequisites are blockers until resolved through the repository's supported setup.
