---
name: node-runtime
description: Version-aware Node.js practices. Use when editing or reviewing Node scripts, build tooling, server-side JavaScript, or Node dependencies and configuration.
---

# Node.js

## Version check and maintenance

- Before relevant work, check `package.json`, the lockfile and applicable configuration for the supported Node range, installed types and module format.
- Baseline: Node `>=26.15.0`, ESM (`type: module`) and `@types/node` 26.x. If these versions or supported ranges change, check official Node release and API guidance, then update this skill's baseline and affected recommendations in the same change. Do not upgrade dependencies or refactor unrelated code just to update the skill.

## Practices

- Use APIs available throughout the supported runtime range, not merely those present in the current runtime or newer type declarations.
- Prefer built-in modules and existing project helpers; use explicit errors and appropriate async process and resource cleanup. Keep executable scripts compatible with the project's ESM configuration.
- Prefer modern syntax when supported and clearer, without replacing declarations or adding dependencies solely for style.
