# Room Module Spec v1

Status: implementation in progress. This document describes the target architecture;
it does not assert that plugin execution, uploads, room migration or Rsbuild are available.
MUST and MUST NOT describe security requirements; SHOULD describes a convention.

## Architecture

The host is the trusted InterviewChatApp client shell in each browser. It owns keys,
the existing E2EE stack, authenticated transport, membership and recipient selection,
security dialogs, account transfer, plugin consent and the message composer.
Plugins MUST NOT implement those responsibilities or receive their credentials.

The existing Text display and chatGame MUST become display plugins using the same
sandbox, lifecycle and host API. Neither builtin packaging nor app endorsement
permits host-origin execution. Text remains the default room type. Existing message
features must survive migration through narrow host requests, not privileged imports.

The Go server MUST NOT execute uploaded plugins. It stores opaque artifact bytes,
validates publication metadata and provides generic authenticated event routing.
Server-side module execution and a Go/WASM game port are not part of v1.

## Trusted Shell and Presentation

Every display manifest MUST declare `externalChat`:

| Value         | Host behavior                                                                    |
| ------------- | -------------------------------------------------------------------------------- |
| `visible`     | Show external chat without a hide/collapse control.                              |
| `collapsible` | Show chat in a host-owned accordion; persist its expanded state.                 |
| `hidden`      | Hide external chat and offer no option to reveal it while the display is active. |

These are binding display modes, not user-overridable defaults. Presentation MUST NOT
grant send permissions, alter message access or erase history. The enabled-plugin list,
disable/revoke controls and authoritative security UI MUST remain outside all frames
and visible in every mode. Accordion preference scope and initial state remain open.

External chat history, when present next to another display, SHOULD reuse the isolated
Text renderer; the composer and accordion controls remain in the shell. Avoid rendering
two copies of the same Text history. Exact default Text layout remains an integration decision.

## Isolation and Lifecycle

Plugin code MUST run in a capability-restricted QuickJS WebAssembly context, never
in a browser realm. Expose JSON data only, no browser objects or external module loader.
The trusted renderer accepts allowlisted text/layout/link/geometry/inline-pixel nodes,
not HTML, CSS, SVG, arbitrary attributes or resource tags. Network/device APIs including
Bluetooth and WebRTC are absent. Assets MUST be bundled or generated, never downloaded
by the guest. Artifacts MUST be gzip; cap compressed/expanded sizes and verify compressed
bytes before decompression. See the developer spec for the current ABI and exact limits.

The future trusted display renderer MUST run in an opaque-origin iframe without `allow-same-origin`, forms,
popups, downloads, top-navigation or delegated camera/microphone permissions. Restrictive
CSP and Permissions Policy are necessary but are NOT proof of no exfiltration.
WebRTC, iframe self-navigation, worker creation and resource-request behavior MUST
be tested in supported real browsers before enabling uploads. Fail closed where
the required boundary cannot be established. Iframes do not guarantee CPU preemption.

### Isolation Gate Result

The probe `node scripts/check-plugin-isolation.mjs` fails on Chromium 153.0.8010.12:
`fetch` was blocked, but an opaque-origin iframe using `sandbox="allow-scripts"`
navigated itself to a different loopback origin with a synthetic marker in its URL.
The receiving server obtained the marker despite `connect-src 'none'`, `default-src
'none'`, `form-action 'none'` and an attempted `navigate-to 'none'` restriction.
No actual room data or secrets were used.

Consequently, uploaded arbitrary browser JavaScript MUST NOT receive decrypted room
data under this iframe-only design. A second hostname does not prevent this leak,
and observing/removing the iframe after navigation does not recall a sent request.
The approved replacement is a capability-restricted execution environment with no
ambient browser/network APIs and a constrained rendering bridge. The QuickJS foundation,
render validator and gzip decoder implement that direction; production uploads still
await integration/security testing. The failed iframe probe remains a regression example,
not a reason to run guest code in the trusted renderer. Do not treat provenance badges
as an isolation fix. User-activated, shell-mediated links remain permitted; a plugin
cannot autonomously follow them or issue a resource request.

Context identity includes server, account, session generation, room, artifact digest
and permission-grant generation. A change MUST revoke the old bridge and destroy the
old VM runtime and document before establishing a replacement. A React key alone is insufficient.
Close ports/listeners, abort pending work, release room references, and reject stale
requests/responses. Browser process reuse is acceptable; reusing the plugin realm is not.

Bootstrap a dedicated MessageChannel with exact frame/source binding. Do not treat
the opaque origin string `null` as an authentication credential. Validate all RPC
messages, cap sizes/rates/timeouts and derive authority from the host-bound context,
never guest-supplied sender, recipient or room fields.

## Data and Sending

The host MUST project authorized room messages into an allowlisted display format.
Do not pass the application's full Message objects: they can contain key-transfer
packages, ciphertexts, versions and security metadata unrelated to display access.
Only explicitly granted active-room data may cross the boundary. Plugins cannot
enumerate profiles, secrets, other rooms or DMs through the bridge.

Automatic namespaced application actions support gamepad/keyboard games and calendar
actions without a conventional composer. Automatic actions are delegated plugin
authority, NOT proof of an individual human gesture. The host MUST bind attribution
to the actual user, plugin release and room. Human-chat proposal confirmation and
destructive-action approval remain design gates before granting those capabilities.

Plugins receiving plaintext can inspect it. Plugins sharing a realm share delivered
data. Read access plus an authorized send channel can leak data to that channel's
recipients despite E2EE. Provenance badges MUST NOT imply otherwise.

## Protocol and Persistence

The relay MUST verify the existing signed auth envelope, membership and recipient
authorization. Signatures MUST bind routing metadata and the encrypted-body commitment.
Routing includes module ID/digest, room, event kind, persistence mode and replay identity.
The server MUST NOT decrypt message or game contents. Generic limits apply independent
of plugin claims. Durable events support replay; ephemeral events are not persisted.

Room creation MUST offer Text by default and approved display types. Pin the module
ID/digest and encrypted room parameters. Later joins and membership changes MUST use
the existing E2EE access/rekey mechanisms, not a second plugin cryptosystem.

Creator/admin-only upgrade proposals require a deterministic migration boundary and
individual consent to new code. Old clients cannot continue writing incompatible
operations after cutover. Define the protocol first; upgrade UI is deferred.

## Artifact Trust

See [plugin-developer-spec.md](plugin-developer-spec.md). Uploads default disabled.
Artifacts are public code, not private room content. The server never unpacks them.
App-controlled first-party/trusted registries MUST match publisher and release digests,
not just plugin IDs. Revoked or invalid artifacts MUST NOT execute. Endorsement does
not expand permissions, bypass the sandbox or force-enable a plugin for another user.

## chatGame Requirements

Generate terrain lazily from seed, generator version, world and coordinates. Generation
MUST be visit-order independent and stable across clients. Derive mutations and
inventory from a versioned operation log. Initial operations cover pickup/removal and
placement; preserve extension points for terrain edits, properties, regions and entities.
Unknown required operations cause read-only degradation, not silent skipping.

Compact overlay checkpoints exclude regenerable terrain and include tombstones,
inventory, module/schema versions and a precise log frontier. Any client may propose
after a configurable threshold (default 500 accepted durable map operations).
Identical frontier alone does not establish identical state: verify before deduplication.
A signature authenticates a checkpoint author, not reducer correctness. Preserve the
full log for independent recomputation in v1.

Durable append ordering, late/backdated events and replayable reachability evidence
MUST be resolved before game migration. Ephemeral movement alone cannot validate
reachability during history replay. No server-readable game simulation is introduced.

## Delivery Order and Gates

1. Contract, manifest validation, release trust and conformance fixtures.
2. Rsbuild migration and Air development tooling, separately from crypto changes.
3. Generic relay and artifact upload/distribution with authorization and quotas.
4. Browser-isolation gate, scoped bridge and existing Text renderer migration.
5. Consent, room chooser, plugin directory, status icons and chat presentation modes.
6. chatGame migration and standalone no-backend harness.
7. Two-user security/regression tests and deployment checks.

The contract foundation includes restricted VM execution, gzip decoding, constrained
render validation and a trusted React renderer. No uploaded code execution is enabled
in the live application, and the trusted rendering iframe is not yet integrated.
WebRTC is specified separately in [webrtc-plugin-spec.md](planned-phases/INDEX.md#phase-38) and
MUST NOT be implemented as part of this delivery.
