# Security, privacy, and abuse threat model

Status: Unplanned discovery and review.

Inventory assets, adversaries, trust boundaries, metadata exposure, abuse/resource limits, signed mutations, identity, DMs and recovery. Relate the analysis to [blocking](../planned-phases/INDEX.md#phase-15), [plugin isolation](../planned-phases/INDEX.md#phase-20), [message crypto](../planned-phases/INDEX.md#phase-21), [shared documents](../planned-phases/INDEX.md#phase-22) and [calls](../planned-phases/INDEX.md#phase-38).

Decide review ownership, incident response and independently reviewed release gates; do not silently select existing encryption or plaintext-release choices. Protect diagnostics under [privacy-safe errors](../planned-phases/INDEX.md#phase-12f); do not assume plaintext inspection or identifying logs.

Identify affected user/admin warnings and recovery controls. Validate with threat-driven negative tests and document residual risks; a written model alone is not proof of security.
