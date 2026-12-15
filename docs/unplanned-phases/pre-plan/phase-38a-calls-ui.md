# Phase 38a: Calls UI pre-plan

Status: Pre-plan; implementation details are open.

Plan trusted-shell call entry, join/leave, mute/camera, participants, capture/device consent, reconnect/failure, privacy disclosure, Chat/Video tabs, and authoritative security indicators.

## Accepted scope

Plan call entry and lifecycle UI for both rooms and one-to-one DMs.

Keep the phase 38 security prerequisites: the trusted shell owns device consent, capture, peer connections, signaling, keys, and protected media rendering; disclose P2P IP exposure and TURN routing metadata before joining; plugins never receive tracks, frames, credentials, or key material. DM calls must preserve existing participant checks and must not add server administrators as participants.

Related: [Phase 38](../../planned-phases/INDEX.md#phase-38).
