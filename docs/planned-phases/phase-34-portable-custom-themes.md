# Phase 34: Portable custom themes and recommendations

> **Depends on:** [phase 33](./phase-33-alternate-theme-families.md). **Unblocks:** [phase 35](./phase-35-decorative-effects.md).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.

## Portable import/export and recommendations (original 2B)

- Define a versioned declarative theme package and use one validation and resolution path for built-in and custom themes. Keep the DTCG-compatible token sets separable from the app-owned manifest (family/mode mapping, metadata, plus recipe and effect IDs). The manifest is not a DTCG format; effects do not leak into exported token sets.
- Verify the supported token subset with at least one independent DTCG reader/writer. Round-trip a representative light/dark token set and compare resolved values, aliases, and units rather than JSON ordering. Document unsupported constructs and report them explicitly on import. Do not claim that external tools can round-trip app-only recipes or effects.
- Include family/modes, semantic values, bounded shape/font/density settings, approved asset/effect references, compatibility metadata, and voluntarily supplied author/license metadata.
- Support local preview, validation feedback, explicit Apply, Undo/restore, migration, and recovery to a known accessible built-in. Invalid input must be visibly rejected.
- Do not allow arbitrary CSS/JS, unsafe SVG, external executable assets, or unrestricted network URLs. Initially use vetted built-in/procedural assets; define concrete input/value/asset limits before supporting custom asset packs.
- Add optional authenticated server recommendations only after their persistence/distribution model is chosen. No forced theme activation, unsolicited downloads, or override of personal accessibility settings.
- Public hosting, account-wide sync, and arbitrary remote fonts/assets remain separate decisions.

### Portable theme format and UI

- Versioned, declarative JSON: theme identity/name, compatible schema, semantic values, modes, shape/font/density recipes, effect IDs/parameters, and author/license metadata supplied voluntarily.
- Built-ins and user themes share the same validator and renderer.
- Support local import/export first. Preview, validate, show differences/warnings, explicitly Apply, restore the previous theme, and recover to a known accessible built-in.
- Do not accept scripts, arbitrary selectors, external executable assets, unrestricted `url()` values, or unsafe SVG. Initially use built-in/licensed assets and vetted procedural effects. Establish file/value limits before adding custom asset packs.
- Offer optional server recommendations without automatic installation/application. A recommendation must never override a user's contrast/motion settings. Choose public-versus-encrypted distribution explicitly before adding hosting; local sharing does not require a public gallery.

- Server theme recommendations that travel between clients are host data, never plugin code. They must not bypass server blindness for encrypted content.
