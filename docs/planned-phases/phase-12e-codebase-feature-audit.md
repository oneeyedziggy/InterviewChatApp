# Phase 12e: Codebase feature audit

Status: Planned; repeatable review task. Start early alongside other tracks and revisit before finalizing affected user interfaces. Findings do not automatically block unrelated phases.

Scan the complete client and server codebase for implemented or partially implemented user/admin-facing features that are not represented by complete UI behavior or an existing planned-phase UI contract.

## Audit targets

- Search existing code before defining scope; do not infer a feature from an unused type or a single handler.
- Compare handlers, WebSocket events, HTTP endpoints, stores, settings, menus, panels, dialogs, plugin surfaces, notifications, and tests against discoverable UI.
- For each candidate, record evidence, user/admin task, current entry point, missing UI states, and which planned phase owns it.
- Add the UI requirement to the owning phase when the phase is implementation-ready.
- Create a scoped file under `docs/unplanned-phases/pre-plan/` only when no implementation-ready owner exists.
- After the audit, update `docs/planned-phases/README.md`, `AGENTS.md`, and `.github/skills/plan-index/SKILL.md` only when the plan set or routing changes.

## Prioritization

Rank evidence-backed findings using a hybrid of:

- User impact.
- Security and privacy risk.
- Dependencies and implementation readiness.

Report the dimensions separately as well as the combined ordering. Do not invent numerical weights before seeing the findings; propose a rubric alongside the first results for review.

Keep the existing evidence requirements and whole-client/server scope. A candidate is not a gap merely because a type or handler exists; verify the user task, entry point, current behavior, missing states, tests, and owning phase.
