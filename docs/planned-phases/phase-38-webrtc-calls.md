# Phase 38: WebRTC calls (plugin extension)

> **Depends on:** [phase 20](INDEX.md#phase-20) (iframe isolation; guest frames must not get direct WebRTC) and [phase 21](INDEX.md#phase-21) (signaling and key material use the msg-v3 envelope and its scoped block rules).
> **Merged source:** `docs/webrtc-plugin-spec.md` (removed). This remains a late phase that needs its own security review; it is not deferred indefinitely.

Status: requirements only. Do not implement calls, capture, peer connections,
signaling changes, media key agreement or media servers in the room-plugin delivery.

## Scope and Ownership

Future calls use P2P WebRTC. TURN may relay packets for NAT traversal; SFU support
is outside scope. P2P can reveal peer IP addresses and relays observe routing/timing
metadata. These privacy effects must be disclosed before joining calls.

The trusted InterviewChatApp browser shell owns device permission prompts, capture,
peer connections, signaling, key management, protected media rendering and teardown.
The Go server never receives decryption keys or media plaintext. Plugins cannot
receive raw tracks, frames, audio samples, SDP, ICE credentials, key material or
RTCPeerConnection objects. Plugins may render their own non-media maps/canvases.

## Future Capability Contract

Reserve a host-mediated MediaCallApi for request/join/leave, mute/camera requests,
limited call-state observation and media-layout hints. Do not expose a general
network method. Device activation requires trusted-shell interaction and browser
consent, not a forged guest click. The shell renders protected audio/video tiles.
Plugin permissions cannot suppress authoritative call/device/encryption indicators.

Capabilities are per user/room with explicit opt-in and immediate revocation. Removing
a plugin or changing context revokes its call-control capability; ongoing call behavior
on room switch must be specified before implementation. Unsupported browsers fail
closed for encrypted calls instead of silently disabling required protection.

## Text and Layout

The usual middle panel gains Chat and Video tabs. Chat keeps existing signed E2EE
room messages and the trusted composer. Video shows host-rendered call UI. There is
no requirement for text over DataChannel. Chat presentation modes declared by a room
display still govern external chat; integration with optional Video tabs must not
introduce a reveal control for a hidden-chat display.

## Host call UI

- Deliver the room and DM call UI in [phase 38a](INDEX.md#phase-38a) with the call feature.
- Add trusted-shell call entry, join/leave, mute/camera, participant, reconnect, and failure states in the Chat/Video tab surface.
- Require explicit browser/device consent and disclose P2P peer IP and TURN routing metadata before joining.
- Show authoritative encryption, capture, plugin-revocation, and unsupported-browser indicators outside plugin control.
- Keep plugin code unable to render raw media, control device activation directly, or hide authoritative security/call indicators.

## Cryptographic Requirements

Signaling uses existing authenticated, room-scoped E2EE mechanisms. Authenticate
peer fingerprints and bind negotiated endpoints, room, participants and call/session
identity against substitution, replay and cross-room confusion. Do not invent a
parallel user identity system.

The later media protocol review must choose a reviewed frame-encryption/key-management
protocol providing the agreed E2EE guarantees, participant authentication, nonce/replay
safety, membership-driven rotation and revocation. Only authorized call participants receive
media keys; do not add server administrators as call participants. Apply scoped block
preferences without bypassing DM participant checks. Account for browser encoded-transform
support and lifecycle. OpenPGP encryption per video frame is not an acceptable design.
Plugins cannot disable encryption, supply their own trusted keys or request plaintext
fallback. Keys remain confined to the trusted browser implementation.

## Required Review Before Implementation

Freeze protocol/algorithm selection, participant and device trust, call membership,
key transitions, identity changes, reconnect behavior, browser matrix and TURN privacy
policy. Test hostile signaling and plugins, removed peers, permission withdrawal,
capture indicators, stale sessions and fail-closed behavior. This document is not a
claim that the underlying iframe sandbox blocks direct guest WebRTC; that separate
browser-isolation gate must pass before any uploaded guest code is allowed to execute.
