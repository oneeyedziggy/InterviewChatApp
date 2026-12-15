---
name: plugin-isolation
description: Rules for plugin code, room displays, artifacts, and the host bridge. Use when editing src/modules, plugin manifests/artifacts, plugin serving routes, chatGame integration, MODULE_* configuration, or anything exposing room data to plugins.
---

# Plugin isolation

Target architecture: [phase 20](../../../docs/planned-phases/INDEX.md#phase-20). The current QuickJS runtime is scheduled to move to `LEGACY/QuickJS-Plugin-Isolation/`; don't extend it or add QuickJS fallbacks.

- All plugin code, including first-party, is untrusted. It runs as a server-served document in a sandboxed iframe on an isolated plugin subdomain, with strict CSP and a run-first prelude ? never on the app origin, never imported into the host.
- One bootstrap `postMessage` transfers a `MessagePort`; all later traffic uses MessageChannel. Derive authority from host-bound context (server, account, session generation, room, artifact digest, grant generation), never from guest-supplied fields. Revoke port and destroy the document on any context change.
- The host owns keys, encryption, transport, membership, consent, composer and security UI. Plugins receive only allowlisted, granted active-room projections ? not full `Message` objects, other rooms, DMs or profiles.
- Future plugin releases may auto-enable only after explicit per-plugin opt-in and publisher/digest verification. An update cannot expand the approved data scope or capabilities; revoke stays host-owned. See [phase 20](../../../docs/planned-phases/INDEX.md#phase-20).
- The server never executes plugins or decrypts plugin events. Room creation + display binding are atomic. Uploads stay disabled until phase 20's gates pass.
- Plugin plaintext release policy is an open gate; don't assume either answer. Badges never imply security.
- WebRTC/camera/mic are out of scope until [phase 38](../../../docs/planned-phases/INDEX.md#phase-38).
- Update `docs/plugin-developer-spec.md` and phase 20 when the contract changes.
