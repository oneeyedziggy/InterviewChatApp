# Phase 33: Alternate theme families

> **Depends on:** [phase 19](./phase-19-design-foundation-verification.md). **Unblocks:** [phase 34](./phase-34-portable-custom-themes.md).
> **Merged sources:** `docs/design-system/` (implementation-plan, ux-audit, menu-organization, README; removed). Standing UX principles also live in the `ux-design-standards` and `menu-ux` skills under `.github/skills/`.

## Alternate static visual families (original 2A)

- Implement representative static pilots using the same contract: Paper/print studio, retro terminal, and classic desktop; consider multicolor Memphis and textured materials next.
- Give each pilot one subject-specific idea to try: print-style room dividers, terminal-inspired navigation markers, or a classic desktop frame around the active workspace. Test these in the chat and invite flows, not as isolated starter templates. A treatment that is generic by default can still be the right choice for an explicitly selected theme.
- Give families appropriate light/dark resolutions, shape/typography/elevation recipes, and matched accessible color pairs. Avoid forcing retro designs to use tiny controls or unreadable body fonts.
- Separate aesthetic settings from accessibility settings. Use opaque reading/input surfaces under patterns or textures.
- Compare pilots in the same component/workflow matrix, not isolated marketing cards.

## Theme model

Themes should be combinations of **family + mode + shape + palette + typography + density + effects**, not a set of hard-coded blue/red skins.

### Curated directions

| Family | Character | Accessibility-preserving treatment |
| --- | --- | --- |
| **Paper / print studio** | Warm paper, ink, thin rules, restrained grain | Texture outside opaque reading/field surfaces; generous typography; light and dark variants |
| **Retro terminal** | Monospace accents, square corners, phosphor-inspired accent | No scanlines over text, no flicker, no CRT blur; body text can remain a readable proportional face |
| **Classic desktop** | Bevels, framed windows, tactile buttons | Semantic DOM and modern hit targets; no tiny replica controls; depth must not obscure focus |
| **Memphis / multicolor** | Playful category colors and geometric patterning | Restrict patterns to decorative regions; never encode unread/status solely by hue; stable contrasting labels |
| **Material / textured** | Fabric/paper/embossed surfaces | Explicit opaque contrast backing; local vetted assets or controlled procedural recipes |
| **Dimensional / kinetic** | Shallow 3D edges, restrained transforms, animated accents | Stable hit boxes and caret/text; effects cannot reorder layout, move targets, or cover focus; static alternative |

Support patterned, textured, filtered, animated, multicolored, and 3D accents through a vetted **effect registry**. A theme chooses recipes and bounded parameters; it does not provide JavaScript or unrestricted CSS. Filters belong on decoration layers, not the application root or text/inputs. Animated text should keep an unchanged readable text layer and move a decorative copy/highlight, not distort the only readable glyphs.
