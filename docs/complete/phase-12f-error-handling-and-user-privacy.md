# Phase 12f: Error handling unification and user privacy

Unify error handling and user-facing feedback while protecting user privacy. Define what diagnostics can be collected, displayed, or shared without exposing sensitive data.

Status: Planned foundation; detailed error categories and diagnostic fields remain open. Start early and carry the rules into subsequent phases.

## Accepted requirements

- Systematize error handling and user-facing feedback across both the client and Go server.
- External diagnostics/telemetry must be opt-in, anonymous, and strictly minimized. A collection endpoint must discard source IP and connection details before persistence; if it cannot guarantee this, do not send telemetry to it.
- Never log or export user-identifying data, including account/user identifiers, IP addresses, or other connection details. Apply this to application logs, traces, error reports, and telemetry payloads.
- Keep privacy-safe logging an ongoing engineering concern in `.github/copilot-instructions.md`; do not rely on a one-time audit alone.

## Decisions and verification

- Define an allowlist for diagnostic fields and review every error/logging path against it. Redaction after identifiers have already entered logs is not an acceptable substitute for avoiding collection.
- Specify in-app error categories, retry/recovery guidance, and which details can be shown locally without exposing another user's data.
- Verify client/server logs, traces, crash reports, and opt-in reports contain no user identifiers or connection details; document any remaining non-identifying operational metadata separately.
- This phase does not authorize automatic external telemetry. The user must explicitly opt in before a diagnostic report leaves the app.
