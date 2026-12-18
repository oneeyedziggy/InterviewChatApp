# Agent instructions

Keep context small: load only what your change needs.

1. **Before any non-trivial change, skim the [`plan-index` skill](.github/skills/plan-index/SKILL.md).** It maps code areas to permanent IDs in the [plan registry](docs/planned-phases/INDEX.md). Resolve only matching IDs: open the entry's File link; for a section entry, follow its Phase ID to the File link, then locate its Fragment. Read the owning phase, not the whole series.
2. **Load other skills only when they apply:**
   - `crypto-invariants`: crypto, identity, blocking, DMs, server data handling.
   - `plugin-isolation`: plugins and `src/modules`.
   - [`menu-ux`](.github/skills/menu-ux/SKILL.md): menus, action/navigation placement and shared list patterns.
   - `ux-design-standards`: any visual or UI work.
   - [`react-typescript`](.github/skills/react-typescript/SKILL.md): React or TypeScript code.
   - [`node-runtime`](.github/skills/node-runtime/SKILL.md): Node scripts, tooling and runtime APIs.
   - [`go-runtime`](.github/skills/go-runtime/SKILL.md): Go code, builds and tests.
3. **Server blindness is a standing priority.** Never give the server plaintext, encrypted names, recipient fingerprints or block lists. Prefer designs that keep the server blind and document any residual client-side-enforcement risk.
4. **Keep plans and skills in sync, in the same change:**
   - If your work changes something a phase specifies, consult your human partner, then only with consent, update that phase.
   - Reference phases through permanent registry IDs, never direct phase filenames: for example [phase 12c](docs/planned-phases/INDEX.md#phase-12c) or the [shared refactor rules](docs/planned-phases/INDEX.md#phase-03--shared-rules-for-phases-0308). The registry alone stores each phase path and each referenced section fragment.
   - Link-only maintenance needs no additional consent: when a file or section moves, update its single registry mapping, not every referring plan. Preserve link meaning and all other completed content; fix a moved document's relative asset links when necessary.
   - Completed phases live in [docs/complete](docs/complete) without filename prefixes. Completion moves the file there and updates its registry File/Status. IDs never change or get reused, even after renumbering; retain retired IDs with explicit successor guidance.
   - If you add, renumber or complete a phase, keep the [ordered overview](docs/planned-phases/README.md), registry and `plan-index` routing table consistent.
   - If you change a rule a skill summarizes (menu placement, crypto invariants, plugin contract, design standards), update the skill and its source phase together.
   - Skills stay short summaries that link to phases; never copy phase content into them.
5. High-risk code invariants and repository layout live in `.github/copilot-instructions.md`. Don't duplicate them here.
6. Prefer modern, supported patterns where appropriate; consult the applicable technology skills for version-specific guidance.
7. **Plan visible behavior for non-visible work.** Backend, protocol, persistence, plugin, crypto, or refactor work must identify and plan the user-facing surface it enables or changes. Add that UI to the relevant planned phase or create a scoped pre-plan stub under `docs/unplanned-phases/pre-plan/`. Do not treat storage or handlers alone as complete user-facing functionality.
8. **Validate documentation references** with `node scripts/check-plan-links.mjs`. When broken links are found, attempt to repair them directly if their intended targets can be verified, including links into and out of moved documents; preserve link meaning and registry IDs. Ask when the intended target is ambiguous, and rerun validation after repairs. The deploy build calls the checker once before install/cleanup. Only interactive link-integrity failures prompt: safe `docs/complete` autofixes are offered first and require consent. Accepted fixes must pass revalidation or stop; refusing fixes permits a separate proceed-anyway prompt. Noninteractive failures and checker errors stop without edits or overrides.
9. **Build and test the Go server under WSL on Windows.** Use the Linux Go toolchain and Linux server binaries, including for browser/integration fixtures that build or start the server; do not silently substitute Windows builds. Use a WSL-native test environment where needed. If WSL or its required tools are unavailable, report the blocker rather than changing security settings or falling back to Windows without explicit approval.
