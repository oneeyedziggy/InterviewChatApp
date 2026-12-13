---
name: plan-index
description: Route any code, docs, or design change to the planned phases it affects. Use before changing behavior, architecture, crypto, persistence, plugins, UI/menus, roles, blocking, reactions, themes, or docs/planned-phases, to decide which phase files to read and keep in sync.
---

# Plan index

The ordered plan lives in `docs/planned-phases/`; its [README](../../../docs/planned-phases/README.md) has the full index, global invariants and open gates. Read **only** the phases that match your change.

| If you touch? | Read phases |
| --- | --- |
| Express/`src/socket.ts`/`src/cache.ts`, Next leftovers, build/serving scripts | 02 |
| Large-file decomposition (`gpg.ts`, `homeActions.ts`, `MessageThread.tsx`, `login.tsx`, `sqlite_store.go`, socket handlers) | 03?08 (shared rules in 03) |
| Tokens, theme toggle, global CSS, colors, typography | 09, 19; themes 33?36 |
| Dialogs, menus, popovers, inputs, focus behavior | 10, 11 (and the `menu-ux` skill) |
| Workspace layout, server rail, rooms/people panels, invites, settings | 11, 13b, 16a, 19 (and the `menu-ux` skill) |
| Server/room ownership, notifications | 12, 12a, 12b |
| Roles, permissions, moderators and editor UI | 13, 13a, 13b, 14, 14a, 15b, 37 |
| Blocking, recipient filtering, scoped administrator access | 15, 15a, 15b, 15c, 17, 21 (and the `crypto-invariants` skill) |
| Invite-only rooms, membership, pre-join history | 16, 16a, 16b, 22, 23 |
| Temporary admin access to private rooms | 17 |
| Deleting rooms/servers, recovery | 18 |
| `src/modules/**`, plugins, iframes, artifacts, `MODULE_*` | 20 (and the `plugin-isolation` skill) |
| Message envelope, encryption, signing, device keys, msg-v2/v3 | 21 (and the `crypto-invariants` skill) |
| Automerge, sync engine, baselines, offline outbox | 22, 23 |
| Reactions/emoji | 24?32 |
| Voting/governance | 37 |
| Calls, WebRTC, media | 38 |
| MLS (`src/utils/mls/**`) | `[DEFERRED] mls-implementation-status.md` |

## Keeping plans in sync

- If your change alters something a phase specifies, update that phase in the same change. If it changes routing or adds a subphase, update this table and the README index too.
- Mark finished phases by renaming to `[COMPLETE] phase-?`; don't edit completed content.
- Don't load every phase "just in case". Global rules are in the README's Global invariants section.
