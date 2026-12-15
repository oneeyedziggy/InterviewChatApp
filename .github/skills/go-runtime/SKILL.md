---
name: go-runtime
description: Version-aware Go practices and server validation. Use when editing or reviewing Go code, Go module dependencies, server builds, or Go-backed integration tests.
---

# Go

## Version check and maintenance

- Before relevant work, check `server-go/go.mod` and the active Linux toolchain for the module's required Go version and relevant dependencies.
- Baseline: `go 1.26.12` in `server-go/go.mod`. If the module version or supported toolchain changes, check the official Go release and migration guidance, then update this skill's baseline and affected recommendations in the same change. Do not upgrade dependencies or refactor unrelated code just to update the skill.

## Practices

- On Windows, build and test the server using WSL's Linux Go toolchain and Linux binaries, including Go-backed browser and integration fixtures. If WSL or required tools are unavailable, report the blocker; do not silently use Windows or change security settings.
- Use `gofmt`, explicit error handling and APIs supported by the module's Go version. Prefer modern standard-library features where they clarify the code and preserve behavior.
- Preserve the repository's locking and persistence boundaries; use focused tests and disposable data. Apply `crypto-invariants` when handling identity, message data, access or signing.
