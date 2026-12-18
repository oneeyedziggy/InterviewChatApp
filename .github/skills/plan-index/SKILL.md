---
name: plan-index
description: Route any code, docs, or design change to the planned phases it affects. Use before changing behavior, architecture, crypto, persistence, plugins, UI/menus, roles, blocking, reactions, themes, or docs/planned-phases, to decide which phase files to read and keep in sync.
---

# Plan index

The [README](../../../docs/planned-phases/README.md) owns execution order, global invariants and open gates. The [stable registry](../../../docs/planned-phases/INDEX.md) alone maps permanent IDs to files in `docs/planned-phases/` or `docs/complete/`. Read **only** the phases that match your change.

Follow the table's registry links, not an ID synthesized from a display number. Open that entry's File link. Section references, such as the [shared refactor rules](../../../docs/planned-phases/INDEX.md#phase-03--shared-rules-for-phases-0308), specify a Phase ID and Fragment: resolve the Phase to its File, then find that fragment. Do not infer filenames or load the entire series.

| If you touch? | Read phases |
| --- | --- |
| Express/`src/socket.ts`/`src/cache.ts`, Next leftovers, build/serving scripts | [02](../../../docs/planned-phases/INDEX.md#phase-02) |
| Large-file decomposition (`gpg.ts`, `homeActions.ts`, `MessageThread.tsx`, `login.tsx`, `sqlite_store.go`, socket handlers) | [03](../../../docs/planned-phases/INDEX.md#phase-03)?[08](../../../docs/planned-phases/INDEX.md#phase-08) (shared rules in [03](../../../docs/planned-phases/INDEX.md#phase-03)) |
| Tokens, theme toggle, global CSS, colors, typography | [09](../../../docs/planned-phases/INDEX.md#phase-09), [19](../../../docs/planned-phases/INDEX.md#phase-19); themes [33](../../../docs/planned-phases/INDEX.md#phase-33)?[36](../../../docs/planned-phases/INDEX.md#phase-36) |
| Dialogs, menus, popovers, inputs, focus behavior; shared list patterns | [10](../../../docs/planned-phases/INDEX.md#phase-10), [11](../../../docs/planned-phases/INDEX.md#phase-11), [12d](../../../docs/planned-phases/INDEX.md#phase-12d), [12g](../../../docs/planned-phases/INDEX.md#phase-12g) (and the `menu-ux` skill) |
| Workspace layout, server rail, rooms/people panels, invites, settings | [09](../../../docs/planned-phases/INDEX.md#phase-09), [11](../../../docs/planned-phases/INDEX.md#phase-11), [12d](../../../docs/planned-phases/INDEX.md#phase-12d), [12g](../../../docs/planned-phases/INDEX.md#phase-12g), [12h](../../../docs/planned-phases/INDEX.md#phase-12h), [13b](../../../docs/planned-phases/INDEX.md#phase-13b), [16a](../../../docs/planned-phases/INDEX.md#phase-16a), [18a](../../../docs/planned-phases/INDEX.md#phase-18a), [19](../../../docs/planned-phases/INDEX.md#phase-19) (and the `menu-ux` skill) |
| User/admin feature audit, error handling or privacy-safe diagnostics | [12e](../../../docs/planned-phases/INDEX.md#phase-12e), [12f](../../../docs/planned-phases/INDEX.md#phase-12f) |
| Server/room ownership, notifications | [12](../../../docs/planned-phases/INDEX.md#phase-12), [12a](../../../docs/planned-phases/INDEX.md#phase-12a), [12b](../../../docs/planned-phases/INDEX.md#phase-12b), [12c](../../../docs/planned-phases/INDEX.md#phase-12c), [13c](../../../docs/planned-phases/INDEX.md#phase-13c), [23a](../../../docs/planned-phases/INDEX.md#phase-23a) |
| Roles, permissions, moderators and editor UI | [13](../../../docs/planned-phases/INDEX.md#phase-13), [13a](../../../docs/planned-phases/INDEX.md#phase-13a), [13b](../../../docs/planned-phases/INDEX.md#phase-13b), [13c](../../../docs/planned-phases/INDEX.md#phase-13c), [14](../../../docs/planned-phases/INDEX.md#phase-14), [14a](../../../docs/planned-phases/INDEX.md#phase-14a), [14b](../../../docs/planned-phases/INDEX.md#phase-14b), [15b](../../../docs/planned-phases/INDEX.md#phase-15b), [37](../../../docs/planned-phases/INDEX.md#phase-37) |
| Blocking, recipient filtering, scoped administrator access | [15](../../../docs/planned-phases/INDEX.md#phase-15), [15a](../../../docs/planned-phases/INDEX.md#phase-15a), [15b](../../../docs/planned-phases/INDEX.md#phase-15b), [15c](../../../docs/planned-phases/INDEX.md#phase-15c), [17](../../../docs/planned-phases/INDEX.md#phase-17), [21](../../../docs/planned-phases/INDEX.md#phase-21) (and the `crypto-invariants` skill) |
| Invite-only rooms, membership, pre-join history | [16](../../../docs/planned-phases/INDEX.md#phase-16), [16a](../../../docs/planned-phases/INDEX.md#phase-16a), [16b](../../../docs/planned-phases/INDEX.md#phase-16b), [22](../../../docs/planned-phases/INDEX.md#phase-22), [23](../../../docs/planned-phases/INDEX.md#phase-23) |
| Temporary admin access to private rooms | [17](../../../docs/planned-phases/INDEX.md#phase-17), [17a](../../../docs/planned-phases/INDEX.md#phase-17a) |
| Deleting rooms/servers, recovery, local aliases and notes | [18](../../../docs/planned-phases/INDEX.md#phase-18), [18a](../../../docs/planned-phases/INDEX.md#phase-18a) |
| `src/modules/**`, plugins, iframes, artifacts, `MODULE_*` | [20](../../../docs/planned-phases/INDEX.md#phase-20), [20a](../../../docs/planned-phases/INDEX.md#phase-20a), [23d](../../../docs/planned-phases/INDEX.md#phase-23d) (and the `plugin-isolation` skill) |
| Message envelope, encryption, signing, device keys, msg-v2/v3 | [21](../../../docs/planned-phases/INDEX.md#phase-21), [21a](../../../docs/planned-phases/INDEX.md#phase-21a) (and the `crypto-invariants` skill) |
| Automerge, sync engine, baselines, offline outbox | [22](../../../docs/planned-phases/INDEX.md#phase-22), [22a](../../../docs/planned-phases/INDEX.md#phase-22a), [23](../../../docs/planned-phases/INDEX.md#phase-23) |
| Mentions, notification mutes and room sub-tabs | [23a](../../../docs/planned-phases/INDEX.md#phase-23a), [23b](../../../docs/planned-phases/INDEX.md#phase-23b), [23c](../../../docs/planned-phases/INDEX.md#phase-23c) |
| Reactions/emoji | [24](../../../docs/planned-phases/INDEX.md#phase-24)?[32](../../../docs/planned-phases/INDEX.md#phase-32) |
| Voting/governance | [37](../../../docs/planned-phases/INDEX.md#phase-37), [37a](../../../docs/planned-phases/INDEX.md#phase-37a) |
| Calls, WebRTC, media | [38](../../../docs/planned-phases/INDEX.md#phase-38), [38a](../../../docs/planned-phases/INDEX.md#phase-38a) |
| MLS (`src/utils/mls/**`) | [MLS status](../../../docs/planned-phases/INDEX.md#mls-status) |

## UI planning rule

For backend, protocol, persistence, plugin, crypto, or refactor work, also identify every user/admin-facing task enabled or changed by the work. Add an implementation-ready UI section to the owning phase or a scoped `docs/unplanned-phases/pre-plan/` stub. Do not treat an API or handler as complete user-facing functionality.

## Keeping plans in sync

- If your change alters something a phase specifies, update that phase in the same change. If it changes routing or adds a subphase, update this table and the README index too.
- Link through permanent registry IDs, never phase filenames. A rename/move changes only its File mapping; a referenced section rename changes only its Fragment mapping. Keep IDs immutable despite numbering/title changes; retain retired IDs with successor guidance.
- Move finished phases to `docs/complete/` without a filename prefix and update registry File/Status. Preserve completed content except link maintenance, including moved documents' relative assets.
- New phases/sections need unique registry IDs and appropriate overview/routing updates. Validate with `node scripts/check-plan-links.mjs`; directly repair broken links when the intended target is verifiable, ask if ambiguous, and revalidate. Deploy checks once, offering consented completed-file autofix before a failure override; noninteractive failures stop without edits.
- Don't load every phase "just in case". Global rules are in the README's Global invariants section.
