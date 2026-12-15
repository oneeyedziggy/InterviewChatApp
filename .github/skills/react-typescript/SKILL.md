---
name: react-typescript
description: Version-aware React and TypeScript practices. Use when editing or reviewing React components, hooks, TypeScript code, or their configuration and dependencies.
---

# React and TypeScript

## Version check and maintenance

- Before relevant work, check `package.json`, the lockfile and `tsconfig.json` for supported and installed React, React DOM, TypeScript and React type versions.
- Baseline: React/React DOM 18.2.0, React types 18.2.x and TypeScript 5.2.2. If these versions or supported ranges change, check the relevant official release and migration guidance, then update this skill's baseline and affected recommendations in the same change. Do not upgrade dependencies or refactor unrelated code just to update the skill.
- Prefer supported modern syntax where it improves clarity; preserve existing behavior and nearby conventions. Compiler library declarations do not establish browser or runtime API support.

## Practices

- React 18 does not provide the stable React 19 `use` API. Use existing React 18 hooks and context patterns unless an explicit dependency upgrade makes the new API available; do not mechanically replace working hooks.
- Follow the Rules of Hooks and the configured hooks lint rules. Derive values during rendering when appropriate instead of adding unnecessary synchronization effects.
- Keep strict TypeScript types and use narrowing, optional chaining and nullish coalescing where their semantics fit. Do not hide invalid state with casts or defaults.
- Choose arrow functions or declarations for their actual semantics and local conventions, not as a blanket modernization rule.
