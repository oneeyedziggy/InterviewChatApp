# Agent instructions

Keep context small: load only what your change needs.

1. **Before any non-trivial change, skim the `plan-index` skill** (`.github/skills/plan-index/SKILL.md`). It maps code areas to the phases in `docs/planned-phases/`. Read only the matching phase files, not the whole series.
2. **Load other skills only when they apply:**
   - `crypto-invariants`: crypto, identity, blocking, DMs, server data handling.
   - `plugin-isolation`: plugins and `src/modules`.
   - `menu-ux`: any menu, action or navigation placement.
   - `ux-design-standards`: any visual or UI work.
3. **Server blindness is a standing priority.** Never give the server plaintext, encrypted names, recipient fingerprints or block lists. Prefer designs that keep the server blind and document any residual client-side-enforcement risk.
4. **Keep plans and skills in sync, in the same change:**
   - If your work changes something a phase specifies, consult your human partner, then only with consent, update that phase.
   - If you add, renumber or complete a phase, update `docs/planned-phases/README.md` and the `plan-index` routing table.
   - If you change a rule a skill summarizes (menu placement, crypto invariants, plugin contract, design standards), update the skill and its source phase together.
   - Skills stay short summaries that link to phases; never copy phase content into them.
5. High-risk code invariants and repository layout live in `.github/copilot-instructions.md`. Don't duplicate them here.
6. prefer modern syntax and patterns, arrow functions of classes over "function" keyword, optional chaining, the "use"
