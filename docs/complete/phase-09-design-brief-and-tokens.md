# Phase 09: Design brief and tokens

## Completion record

- Delivered a shared typed theme controller in `src/utils/theme.ts`, with `chat_theme` persistence and explicit load/save/apply errors.
- Applied the resolved theme before React mounts in `src/main.tsx` and preserved system/light/dark behavior through `ThemeToggle`.
- Retained the blue-ink semantic CSS-variable contract in `src/styles/globals.css`; later themes must continue through the same runtime interface.
- Verified the static foundation with targeted unit tests and a responsive server-rail Playwright check. Phase 19 remains responsible for full cross-theme evidence and contrast measurement.

> **Depends on:** [phase 02](../planned-phases/INDEX.md#phase-02). Can run in parallel with refactor phases 03?08. **Unblocks:** [phase 10](../planned-phases/INDEX.md#phase-10).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.

## Stylesheet ownership addendum

Implemented user-approved maintenance after completion: modularized the existing theme without changing its appearance or behavior. The [global entry](../../src/styles/globals.css) imports the [Tailwind aliases](../../src/styles/tailwind.css), [neutral defaults](../../src/styles/defaults/index.css), and the [blue-ink family](../../src/styles/themes/blue-ink/index.css).

- Every family lives in `src/styles/themes/<family>/`, with ordered, relative imports connecting small context-specific files. Light/dark are modes of that family, not separate families.
- Defaults own finely tuned or functional structure: panel and composer sizing, flex constraints, scrolling, responsive navigation, attached-tab contact, overlay bounds, and interaction/accessibility safeguards. Future families inherit defaults through the application entry, never by depending on blue-ink.
- Family `colors/` modules own palettes, surfaces, fills, and border/focus/shadow colors. Family `shape/` modules own cosmetic geometry, such as radii, border recipes and elevation; typography stays separate. Contextual files group authentication, navigation, controls, conversations and overlays.
- Split mixed rules by declaration and use CSS variables for colors inside compound border, outline and shadow values. Preserve coupled geometry in defaults; decorative changes must not break reading, focus, target sizes, scrolling or tab attachment.
- Extraction preserves current selectors, specificity, effective cascade, values, breakpoints and `chat_theme` behavior. Existing visual defects are not silently fixed during file movement. Compare computed styles with the original and retain responsive light/dark, expanded/collapsed verification.
- This is a CSS organization change, not a JSON/DTCG implementation, a theme picker, or an import/export feature. Existing token-format and portability requirements remain unchanged.
- Extraction verification: production build passed; original/extracted computed styles matched across 39 scenarios and 23,235 element/pseudo-element observations, including light/dark, narrow layouts, focus, reduced motion and forced colors. All 10 responsive workspace tests passed; the attached-tab checks now also protect square contact corners.

## Goal

Systematize and refine the existing static blue-ink theme: approve a visual brief, then establish a single DTCG-subset token contract and theme lifecycle that every later UI phase builds on. Phases 09?11 and 19 make up the static foundation; 33?36 add expressive themes on the same contract.

## Design prompt and precedence

**Upstream reference:** [Anthropic's Frontend Design skill prompt (pinned source)](https://github.com/anthropics/skills/blob/41bbe19d1a1a7eaab5e7bb9050a417e5c6cffc8f/skills/frontend-design/SKILL.md). It recommends grounding the design in the product, drafting a compact visual system, challenging generic defaults before building, and critiquing the implemented result in screenshots. The prompt below is an original adaptation for this app, not the upstream text.

**Precedence:** the user's prior brief and confirmed decisions govern the design. WCAG 2.2 AA and existing behavior constraints set the floor. Use Anthropic's skill for process and critique, not as a visual template, dependency, or veto on requested retro, multicolored, patterned, textured, 3D, filtered, or animated themes. Visual restraint is the default, not a restriction on optional themes.

### Working prompt for implementation and review

> Design a room-based chat workspace for people switching between servers, conversations, and invite administration. Start with the actual UI and its workflow screenshots, not a landing page or a generic dashboard. In the first design pass, propose a small palette, type hierarchy, and two layout sketches. Use real UI content such as `UX Workshop`, `#design-lab`, and invite expiry. Give the app one recognizable structural detail: the active server tab joins the workspace surface it controls. Keep the conversation and composer quiet and readable.
>
> In the second design pass, compare the draft with the user's brief and the screenshot evidence. Explain what you would change, what you would keep, and which details would look out of place in this particular chat app. Every divider, label, and animation needs a purpose. Replace decorative headers and vague button copy with concrete language: “Copy invite link” → “Invite link copied”; “No servers yet” → “Create server” or “Join with an invite.” Do not add a marketing hero, interchangeable card grids, gradients for their own sake, or all-caps labels as decoration.
>
> Build through shared tokens and components, not per-screen overrides. Give optional themes their own visual language while leaving intent, keyboard behavior, and accessibility intact. Review settled desktop and mobile captures of the same flows in light, dark, and representative alternate themes. Record the evidence behind revisions, and remove treatments that make navigation, reading, or recovery harder.

### Confirmed decisions

- Retain **styled-components**, backed by typed tokens/CSS variables; selectively wrap **Radix unstyled primitives** behind repo-owned APIs.
- Do not add the original styled-system package. Panda CSS is the leading build-time alternative, not a prerequisite migration. The audit also compares vanilla-extract, existing CSS/Tailwind, React Aria, and pre-styled/open-code kits.
- Implement a documented subset of the [DTCG Design Tokens Format 2025.10](https://www.designtokens.org/TR/2025.10/format/) in phases 09–19 and verify exchange with an independent tool in [phase 34](../planned-phases/INDEX.md#phase-34). It is a Community Group report, not a W3C Recommendation. [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) is the separate accessibility target.
- Preserve app-specific messaging and layout components; strengthen and systematize them rather than importing a wholesale pre-styled application.
- Personal themes, portable import/export, and optional server recommendations are in scope. Recommendations never override personal accessibility preferences.
- Include permanent deletion as a **separate behavioral implementation**: server owner can delete a server; ordinary-room creator or server owner can delete an ordinary room. Protect the default room; DM deletion is out of scope.
- Contrast, keyboard access, and flashing safety remain mandatory. Dynamic themes are opt-in and can be marked motion-sensitive; custom themes remain unverified until assessed.

### What the walkthrough actually established

One disposable account created two servers and two additional rooms, created/copied/viewed an invite, hid/restored a room, and left the second server. The leave request returned HTTP 200; it did not delete the server tenant. Permanent room/server deletion is not currently exposed.

Verified issues include focus escaping invite management, Escape not dismissing it, a 2.218:1 white-on-bright-blue selected dark-theme control, mixed light/dark surfaces, small row targets, and hidden-room recovery coupled to the creation input.

The native browser confirmation is outside page screenshots. Desktop capture was declined; its exact text is documented in the audit. Initial integrated-browser captures have zoom/cropping inconsistencies; settled `s*` captures are the geometry baseline.

## Scope boundaries

- Structural styling/component work must not change encryption, canonical signing, authoritative identities/room IDs, DM visibility, deterministic message deduplication, or strict server-signature verification.
- Preserve root-mounted static export and Go HTTP routing. Do not introduce a basePath or App Router migration as part of this design work.
- Keep home panels as separate top-level layout children and preserve internal scrolling, flex `min-height: 0`, server-rail behavior, and message virtualization.
- Authentication language/layout can improve, but changes to registration/sign-in intent or authentication behavior require their own explicit behavioral change.
- Do not automatically host a public theme gallery, fetch arbitrary assets, or introduce theme synchronization into encrypted chat state. Local portability comes first.
- Do not claim WCAG conformance from screenshot review or token checks alone.

## Executive recommendation

Refine this into a calm, characterful **communication workspace**, not a generic dashboard or an imitation of Discord. Keep the recognizable blue/navy identity, but give navigation, conversations, people, forms, and administrative actions a deliberate hierarchy.

The biggest improvement is not a new palette: it is making **one design system govern every component and interaction state**. First establish accessible static light/dark foundations; only then introduce alternate visual languages and controlled decorative effects.

**Selected approach:** retain styled-components, introduce typed tokens backed by CSS custom properties, and selectively wrap Radix's unstyled accessible primitives. Do not add the original styled-system package. Keep the app-specific conversation/layout components and strengthen them rather than replacing the application with a pre-styled component kit.

## Visual brief (original 1A)

Starting direction: **blue-ink workspace**. The first useful view is the open room or a clear create/join choice, not a hero. The attached active server tab shows which workspace is open: it meets the panel at the right on desktop and below on mobile, with the same surface color. Keep this existing behavior as the recognizable detail and preserve its geometry across modes and collapsed labels. Pair it with a non-color selected cue and an accessible current-state indication.

Draft palette; these are seed values, not the full token set:

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | `#F6FBFF` | `#08111F` |
| Workspace surface | `#EEF6FF` | `#132949` |
| Reading ink | `#0C1B33` | `#F5F8FF` |
| Primary action fill | `#004CA8` | `#67B3FF` |
| On primary action | `#FFFFFF` | `#08111F` |
| Focus accent | `#006F84` | `#1CCBE4` |

The draft action text/fill pairs calculate to 8.08:1 in light and 8.53:1 in dark. This does not validate field boundaries, focus against controls, mixed surfaces, or other interaction states. Keep action, link, focus, danger, and warning roles distinct even where they share a foundation color.

Use one system sans-serif stack for legible chat and native-looking controls, with a starting scale of 13px for metadata, 15–16px for reading and form text, and 20px for the room heading. Left-align navigation, copy, and messages; aim for roughly 65–75 characters per line for long conversation prose where space permits. Reserve monospace for actual code or deliberately themed accents, not routine metadata.

**A — attached workspace (preferred):** switch servers without leaving the conversation layout.

```text
Desktop   [Servers][Rooms        | #design-lab / Invite | People]
                   [Hidden rooms | Conversation         |        ]
                   [             | Composer             |        ]
Mobile    [Servers] over [Rooms | Chat | People] and the current panel
```

**B — server picker:** put the server selector in the header and show rooms and people on demand. This frees up desktop width, but hides workspace switches and discards the attached-tab behavior. Keep it as a comparison, not a deliverable of the static foundation.

```text
Desktop   [Server picker | #design-lab | Rooms | People | Invite]
          [Conversation with on-demand side panels             ]
          [Composer                                            ]
```

- Review the brief against the settled desktop (`s01-settled-desktop-light.png`) and mobile (`s06-settled-mobile-messages.png`) states. Compare empty and populated conversation examples and a real invite dialog in both modes. Keep the selected tab attachment and visible composer; replace the empty canvas and mixed administrative hierarchy rather than simply changing colors.
- Record the design choice and its trade-offs before migrating components. If a direction is interchangeable with a generic dashboard, revise it before building.

### Workspace reference and composition

[View the rough light-mode mockup](../planned-phases/assets/rough-desktop-mockup.png), generated from the supplied current-state screenshot. It is a conceptual reference, not a working interface, accessibility assessment or specification for menus. Its duplicate invite and room-creation controls, detached dark active tab and invented text are artifacts, not requirements. Use actual application data, the attached-tab treatment above, and the agreed [menu organization](../planned-phases/INDEX.md#phase-11--menu-organization-and-layout-plan).

- Provide useful no-server and empty-conversation states, a desktop conversation context header, and clear create/join affordances. Group navigation, administration, people and personal settings by task; demote diagnostics and sign-out.
- Preserve the collapsible server rail, with a visible, named collapse/expand control and accessible state in expanded and compact modes. The active tab shares the room-list surface and touches it at the right on desktop and bottom on mobile; retain a non-color selection cue.
- Keep Settings anchored below the independently scrolling People content, and the mode selector at its top. Share a bottom-inset token between composer and panel footers, align their desktop outer bottom edges without forcing equal control heights, and respect safe areas.
- Make typography, density, row shapes, selected and unread indicators consistent without relying solely on color. On mobile retain the panel model, provide destination-labelled navigation and preserve the visible composer and internal scrolling.
- Make hidden-room recovery discoverable, provide Undo for hiding, and distinguish hide, leave and delete. Use plain-language encryption help and consistent authentication vocabulary without silently changing authentication behavior.
- Preserve friendly server labels across switching/unlocking; address the observed continuity issue in a separate focused behavior patch, not token migration.

## Tokens and theme lifecycle (original 1B)

- Inventory presentation sources: global CSS, Tailwind utility aliases, styled-components, inline styles, message/user rows, form errors, and portal overlays.
- Define one typed token contract: foundation scales, semantic roles, matched foreground/fill pairs, component states, typography, spacing, radii, elevation, focus, motion, layering, and density.
- Author the supported token subset with DTCG `$type`, `$value`, optional `$description`, and simple token aliases. Start with structured sRGB color values (`colorSpace` and `components`, not hex strings), dimensions, and durations plus aliases for those types. Validate required roles, types/units, unresolved references, and cycles before resolving them. Generate the typed runtime map and CSS variables from the same source; richer component recipes and non-token preferences stay app-owned. Do not require a general-purpose DTCG processor or a new styling engine.
- Refine the existing pale-blue/navy identity rather than replacing it with a fashionable template. Use one everyday blue action accent, cyan sparingly, semantic amber/red, consistent small radii, readable typography, and restrained elevation.
- Split accent-text tokens from filled-action tokens. Replace hard-coded errors/user-row colors and mixed theme surfaces. Validate default/hover/pressed/focus/disabled/invalid/selected/pending states.
- Centralize duplicated theme-toggle logic. Preserve `chat_theme` system/light/dark preferences; separate family, mode, density, contrast, and effects preferences. Use the [DTCG Resolver Module](https://www.designtokens.org/TR/2025.10/resolver/) as a reference for axes and precedence, not a conformance claim for this phase. Resolve the user's chosen family and mode (System follows the OS), then apply accessibility overrides. Server suggestions have no effect unless the user applies them.
- Apply initial theme before paint where practical; handle storage errors explicitly. Ensure portals inherit the resolved theme. Theme switching must not remount chat state or transport.

Likely owning files: [global styles](../../src/styles/globals.css), [theme toggles](../../src/components/ThemeToggle.tsx), [app entry](../../src/main.tsx) (`_app.tsx` is removed by [phase 02](../planned-phases/INDEX.md#phase-02)), [page shell](../../src/components/layout/PageShell.tsx). Choose a first-paint strategy compatible with the existing Rsbuild static output (see [phase 02](../planned-phases/INDEX.md#phase-02)). Add only the small shared token/controller modules required by the chosen contract.

## Static design direction: phase one

**Concept: a practical, slightly editorial blue-ink workspace.**

- Retain cool off-white/pale-blue light surfaces and readable navy text; keep blue as the single everyday action accent. Use cyan sparingly for focus/context, amber only for warnings, and red only for danger/error.
- Dark mode uses layered navy/charcoal surfaces with purposeful luminance steps. No white islands unless the content genuinely requires them. A bright blue link token must not automatically become a filled-button background.
- Give every interaction state a matched foreground/background/border. Candidate colors are subject to measured AA acceptance, not aesthetic approval alone.
- Use the existing/system font stack first; typography improvement comes from size, weight, line-height, and hierarchy rather than adding a fashionable font dependency.
- Use ordinary rectangular affordances with consistent small radii, clear selected markers, restrained separators, and minimal elevation.
- Avoid ubiquitous purple/blue gradients, frosted-glass cards, decorative glowing borders, huge floating capsules, gratuitous "bento" sections, and fake depth. Express identity through navigation rhythm, typography, and carefully chosen color.

## How to systematize it

### Three token levels

1. **Foundation:** color scales, spacing, font sizes/weights/line-height, radius, border width, elevation, focus width/offset, motion duration/easing, layering, density.
2. **Semantic:** canvas, navigation, panel, conversation, overlay, field; primary/muted text; action fill/on-action; link; selection; focus; success/warning/error/danger. State pairs cover default, hover, active, disabled, invalid, pending, unread, and selected.
3. **Component recipes:** Button/IconButton, Field/Input/TextArea, Dialog/AlertDialog, Menu/Popover, Tabs/SegmentedControl, room/user row, Badge/Status, notification, composer, message, panel header.

Use one typed contract with CSS variables as the runtime interface. Existing CSS and Tailwind layout utilities may remain during migration, but must read the same semantic values; do not create a second independent theme source. Static component variants belong in component APIs/data attributes, not arbitrary feature-level style props.

### Theme ownership and persistence

Unify the duplicated theme toggles behind one controller. Separate theme family from system/light/dark mode, density, contrast preference, and motion/effects preference. Preserve existing `chat_theme` values with a migration. Apply preferences before first paint where practical, with a visible storage-error path and a stable accessible fallback.

Mount overlays inside the same theme scope or mirror its variables into portals. Personal accessibility preferences outrank any theme recommendation. Switching themes must not recreate chat providers, WebSockets, drafts, memberships, keys, or message identities.

### Quality controls

Add a local component showcase/state matrix and capture the actual flows in Playwright. Storybook is optional if the smaller local showcase is sufficient. Document token naming, component anatomy, state ownership, semantic HTML, and accessibility contracts. Prevent new hard-coded presentational colors outside theme definitions while allowing explicitly justified content colors.

## UX audit findings

These audit findings are carried forward as requirements. Findings 1 and 6 also shape [phase 10](../planned-phases/INDEX.md#phase-10); findings 3–5, 7 and 8 shape the workspace brief above, while relevant action and list consistency concerns inform [phase 11](../planned-phases/INDEX.md#phase-11). Evidence came from a 69-screenshot gallery kept outside the repository.

### Evidence and walkthrough

The app originally opened at localhost:3001 and redirected to a previously built `/chatApp` export. The primary audit instead used a fresh, root-mounted export of current working-tree source and an isolated Go server at `127.0.0.1:58684`. No production/shared database was used and no repository source was changed.

One disposable account, `ux-audit-597f`, performed the functional walkthrough. Its existing test session was transferred only over loopback to a stable Playwright browser; no second account was created. Desktop captures use 1440 x 1000 CSS pixels at device scale 1; mobile captures use 375 x 812.

Workflow:

1. Register the disposable user; inspect the initial no-server state.
2. Create `UX Workshop`.
3. Create `design-lab` and `workshop` in addition to `general`.
4. Create an invite, inspect its link, copy it, and view the saved link in invite management.
5. Create `UX Annex`.
6. Inspect the server actions menu and execute **Leave server**. The actual response was HTTP 200 with `success: true`; the second membership disappeared. This was **not permanent server deletion**.
7. Hide and restore `workshop`. This was **not permanent room deletion**.
8. Inspect light/dark modes, collapsed/expanded server navigation, mobile panels, dialogs, validation, and keyboard focus behavior.

The first server's friendly label changed to its generated alias after unlocking/re-authentication. This is an observed continuity issue, not an intentional naming recommendation.

#### Important evidence limitations

- The current UI has no permanent room/server deletion commands. The approved plan adds those separately; no deletion screenshots were fabricated.
- Native `window.confirm` is browser chrome, outside page screenshots. Its actual message was recorded: "Leave this server? You will lose access to its messages, and all local data for this server will be deleted." Desktop capture was offered but declined. Thus the gallery does **not** contain an image of that native confirmation.
- Early numbered captures came from the integrated browser and have zoom/cropping inconsistencies. Use the `d*` workflow captures and `s*` settled captures as primary design evidence. Some `d*`/`m*` images intentionally capture intermediate render/scroll states; use `s*` images for settled geometry.
- The clean registration previews use `ux-preview-only` without submitting; they do not create another user.
- This was a one-user, mostly empty-room audit, not a complete evaluation of multi-user messaging, moderation, long history, or every application route. Those require representative component fixtures during implementation.
- Screenshots are actual application captures, not redesign mockups. The local invite depicted in them belonged only to the disposable runtime.

#### Key screenshot index

Screenshot files are not committed; names refer to the local audit gallery.

| State | Evidence |
| --- | --- |
| Clean login / new-user fields / validation | Login (`s13-login-clean.png`), registration fields (`s14-registration-fields-preview.png`), validation (`s15-registration-validation-preview.png`) |
| Existing-user login | Unlock (`d00-unlock-existing-user.png`) |
| No-server state | Initial shell (`07-no-server-desktop.png`) |
| Server creation dialog | Add server (`d19-second-server-dialog.png`), entered name (`d20-second-server-name.png`) |
| Two additional rooms | Created rooms (`d07-second-room-created.png`), duplicate name (`d08-duplicate-room-error.png`) |
| Invite creation / copy / management | Link (`d11-invite-link.png`), copy feedback (`d12-invite-copy-feedback.png`), management (`d15-invite-management.png`), view existing URL (`d16-view-existing-invite.png`) |
| Second server / actions / leave result | Two servers (`d22-second-server-created.png`), menu (`d23-server-actions.png`), after leaving (`d25-after-leaving-second-server.png`) |
| Hide / rediscover / restore room | Hidden (`d26-room-hidden.png`), hidden-room disclosure (`d27-hidden-room-disclosure.png`), restored (`d28-room-restored.png`) |
| Settled desktop light / dark | Light (`s01-settled-desktop-light.png`), dark (`s02-settled-desktop-dark.png`) |
| Dialog keyboard behavior | Focus outside dialog (`s04-dialog-focus-escape.png`), Escape result (`s05-dialog-escape-result.png`) |
| Settled mobile views | Messages (`s06-settled-mobile-messages.png`), rooms (`s07-settled-mobile-rooms.png`), people (`s09-settled-mobile-people.png`), dark people (`s10-settled-mobile-dark-people.png`), dark invites (`s11-settled-mobile-dark-invites.png`) |

### 1. Modal behavior is the highest-priority accessibility issue

**Verified:** with invite management open, focusing Close and pressing Tab moved focus to the background user's action button. Pressing Escape did not close the dialog.

`aria-modal="true"` does not provide focus containment, inert background interaction, dismissal, or focus restoration. The current modal, in-page dialog host, confirmation popover, and native confirmation also use different interaction mechanisms.

**Update:** one dialog/alert-dialog abstraction with unique titles/descriptions, focus containment, initial focus, restore-to-trigger, explicit pending/error states, and Escape behavior. Use accessible unstyled primitives for this machinery. Destructive confirmations should initially focus Cancel, name the target, and explain the scope. Do not dismiss pending irreversible operations by clicking the backdrop.
### 2. The theme currently changes some surfaces, not the whole product

The settled dark workspace retains a light outer/server-rail area, light user chips, a light architecture link, and a very subdued hard-coded user-list heading. Meanwhile panels turn deep navy. This looks unfinished rather than intentionally multicolored.

**Measured token contrast:** white on the selected dark-mode control's `#67b3ff` background is **2.218:1**, below 4.5:1 for its 11px text. The light field-border pair `#b9cce8` against white is **1.632:1**; where that boundary is needed to identify a field, it needs at least 3:1. White against the dark hover token `#1ccbe4` would be **1.960:1**. These are computed color-pair findings, not estimates from antialiased screenshot pixels.

**Update:** separate accent text from filled-action backgrounds, and explicitly define the foreground paired with each fill. Tokenize user rows, headings, errors, links, utility aliases, selected states, and the entire shell. Validate actual rendered/composited colors and every hover/focus/pressed state, not just the base palette.
### 3. Empty space is not yet a useful empty state

The initial no-server screen is nearly blank except for collapse and plus controls. Empty rooms are a large unlabelled canvas on desktop, with no clear conversational starting point. A permanent bottom room form consumes space even when creation is infrequent.

**Update:** explain the no-server state with distinct Create server and Join with invite actions. Add a desktop conversation header with room/server context. For empty conversations, show a restrained "No messages yet" prompt, not decorative onboarding art. Move ordinary room creation to a labelled action beside the Rooms heading; keep the resulting form/dialog predictable and keyboard reachable.
### 4. Visual hierarchy favors controls over conversation

Theme selection, invite creation, user information, Logout, build details, and architecture documentation all compete in the people sidebar. Logout is as large and saturated as a primary task. The same blue filled treatment appears on account deletion in existing-user login.

**Update:** group by responsibility:

- Workspace navigation: servers and rooms.
- Conversation: context header, messages, composer.
- People: participants, presence, requests.
- Server administration: invites and server actions.
- Personal settings: appearance, account, sign-out.
- Diagnostics: build stamp and architecture links behind an explicit secondary disclosure.

This is an information-architecture change, not a request for more panels. Keep Invite people discoverable from the server header/menu; keep appearance reachable from a consistent personal-settings entry.
### 5. Hide, leave, and delete must be visibly different

An X beside a room commonly reads as delete/close. Here it hides the room and recovery is tucked into the empty New Room Name field. Leaving a server removes membership/local server data, not the tenant. Existing owner prevention infers ownership from in-memory room creators; it must not become the authorization model for new permanent deletion.

**Update:** an explicit room action menu: Hide room, with immediate Undo and a discoverable Hidden rooms section. Keep Leave server distinct from owner-only Delete server. Introduce durable server-owner and ordinary-room-creator permissions before deletion. Protect `general`; DM deletion is excluded from this scope.
### 6. Density and shape language are inconsistent

Room/user text is often 11-12px, adjacent hide/user-menu hit areas are roughly 20px, but forms and authentication are substantially larger. A pill-shaped appearance switch has a heavy shadow, while room rows are almost spreadsheet-like and dialogs use much rounder corners.

**Update:** body text approximately 15-16px, secondary metadata 13-14px, consistent line-height, and explicit comfortable/compact density recipes. Aim for 44px touch targets and at least the WCAG 24px minimum or its valid spacing exceptions. Use restrained 4/6/10px radii for controls/rows/dialogs, with fully round shapes only where functionally appropriate. Reduce persistent shadows and nested outlines; use spacing and semantic surface differences to establish hierarchy.
### 7. Mobile navigation is workable but opaque

The panel carousel preserves screen space, which is worth retaining initially. However generic arrows do not communicate where they lead, the server label is sharply truncated, and appearance/invites appear above people.

**Update:** explicit Rooms, Chat, People navigation with an announced current destination and reliable focus placement. Give arrows destination labels if retained. Keep the active room and server identity visible, support a keyboard-accessible route to every panel, and avoid accidental horizontal scrolling during text selection. Preserve internal scrolling and flex `min-height: 0`; do not trade one layout problem for a full-page scroll.
### 8. Authentication copy and feedback need a single vocabulary

"Login / Create User", "Login as ...", "GPG keys", and "AES password" expose implementation details inconsistently. The combined flow also reveals extra fields while entering a new username.

**Update:** use Sign in / Create account as explicit intents or clearly explain automatic account creation; preserve existing authentication behavior until a separately approved change. Describe encryption in plain language with optional technical details. Associate errors with fields using `aria-invalid`/`aria-describedby`, and announce operation errors. Keep account deletion out of the normal primary-action stack.

## Styling and component options

Research checked against primary project documentation on 2026-11-13; recheck compatibility at implementation time. No popularity ranking is inferred from stars/downloads.

| Option | Fit and trade-off | Recommendation |
| --- | --- | --- |
| **styled-components + typed CSS-variable contract** | Already installed; supports encapsulated components and theme-aware styles. Current official releases are active, including v7 prereleases; installed code is v6.5.3. Runtime styling remains a cost, and static export/initial CSS must be verified. | **Selected.** Stay on a stable supported release; no prerequisite styling-engine rewrite. |
| **Original styled-system** | Familiar responsive style props, but latest registry release is 5.1.5 with a 2020 publication-era record. It adds another API without fixing focus, contrast, or theme contracts. | Do not newly adopt it. Use small typed layout/variant APIs; reconsider only with concrete maintenance evidence. |
| **Panda CSS** | Typed tokens, semantic tokens, recipes, and styled-prop ergonomics with build-time extraction. Runtime custom themes still work through CSS variables; arbitrary runtime class values are not statically extractable. | Best challenger for a future build-time styling migration. Pilot before choosing; avoid shipping Panda and styled-components as permanent competing systems. Its generated `styled-system` directory is **not** the legacy package. |
| **vanilla-extract + recipes/sprinkles** | Strong typed theme contracts and static CSS; dynamic variable assignment is supported. Less similar to styled-components authoring and adds build integration work. | Good alternative if strict contracts/static CSS become the dominant priority. |
| **Existing CSS/Tailwind + typed component variants** | Lowest migration cost and supports arbitrary runtime token values through variables. Discipline, tooling, and encapsulation are needed to prevent feature-level inconsistency. | Valid conservative option; keep utilities primarily for layout in the selected approach. |
| **Own components + Radix primitives** | Keeps visual freedom while outsourcing difficult dialog/menu/focus behavior. Does not automatically make custom composition accessible. | **Selected hybrid:** wrap only needed primitives behind repo-owned APIs. |
| **React Aria components** | Strong unstyled accessibility, adaptive interaction, and internationalization foundations. Larger conceptual/API change if applied broadly. | Strong alternate primitive layer, particularly if complex collections/forms become central. Do not install two competing primitive systems without a concrete need. |
| **shadcn/ui / pre-styled kits** | Open component code offers useful patterns, but adopting defaults wholesale creates a recognizable template and continued fork maintenance. Larger styled kits may speed standard forms but constrain exotic shape/effect recipes. | Use selectively as a pattern reference, not the product's identity or a full replacement. |

## Primary sources

- [styled-components releases](https://styled-components.com/releases) and [FAQs](https://styled-components.com/docs/faqs)
- [styled-system registry release](https://registry.npmjs.org/styled-system/latest)
- [Panda rationale](https://panda-css.com/docs/get-started/why-panda), [tokens](https://panda-css.com/docs/theming/tokens), [runtime values](https://panda-css.com/docs/styling/dynamic-styling)
- [vanilla-extract themes](https://vanilla-extract.style/documentation/theming/) and [dynamic assignment](https://vanilla-extract.style/documentation/packages/dynamic/)
- [Radix introduction](https://www.radix-ui.com/primitives/docs/overview/introduction)
- [React Aria](https://react-aria.adobe.com/) and [modal documentation](https://react-aria.adobe.com/Modal.md)
- [shadcn/ui ownership/composition](https://ui.shadcn.com/docs)
- [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html), [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [pause/stop/hide](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html), [flashing](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html), [modal interaction pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
