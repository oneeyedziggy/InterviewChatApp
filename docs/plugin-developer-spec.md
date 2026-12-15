# Plugin Developer Contract

Version: 1, draft runtime ABI. Audience: plugin authors and LLM-assisted development.
Manifest validation, release matching, gzip decoding, restricted execution and constrained
rendering exist under `src/modules/`. Text and Tile World use the restricted runtime and
passive trusted display frames. The room plugin directory supports signed publication,
moderation and per-user/per-room consent. Uploads are operator-disabled by default.

**Approved execution model:** guest JavaScript runs only inside a QuickJS WebAssembly
context, with no browser/host objects or external module loader. The iframe is a passive
trusted rendering surface, not a realm in which plugin code executes. The old probe
`node scripts/check-plugin-isolation.mjs` demonstrates why iframe-only isolation is rejected.

## Package and Identity

Publish one gzip-compressed, self-contained ESM JavaScript artifact (`.mjs.gz`) and a
separate JSON manifest. Bundle dependencies and assets or generate assets from code.
No remote imports, resource downloads or DOM dependencies are available. React DOM
components cannot execute in the guest; return the constrained rendering data below.
The host never imports guest JavaScript into its own realm. No multi-file archives,
install scripts, native libraries or server-side code are accepted.

Use `node scripts/package-plugin.mjs <entry.ts> <output.mjs.gz>` to bundle and gzip.
The command refuses external imports and refuses to overwrite an existing output.
It prints the compressed artifact digest and byte counts. Both package sizes are capped:
512 KiB compressed, 2 MiB expanded. Verification hashes the compressed bytes before
streaming decompression. Corrupt gzip, invalid UTF-8 and expansion bombs are rejected.

IDs are stable names with a protocol major, for example `chat-game@1` or `text@1`.
The accepted pattern is `^[a-z0-9][a-z0-9-]{0,47}@[1-9][0-9]{0,2}$`.
Artifact digests are 64 lowercase hexadecimal SHA-256 characters. Room types pin
the ID and digest; publishing new bytes cannot silently replace existing rooms.

## Manifest

The machine-readable schema is
[plugin-manifest.schema.json](../src/modules/plugin-manifest.schema.json).
The host parser is the runtime boundary; both must reject unsupported capabilities.

The following is a valid display manifest shape; replace the digest with the hash
of the final gzip bytes. Unknown fields and duplicate permissions are rejected.

```json
{
  "specVersion": 1,
  "id": "chat-game@1",
  "kind": "display",
  "displayName": "Tile World",
  "artifactDigest": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "artifactEncoding": "gzip",
  "permissions": ["room:events"],
  "externalChat": "collapsible",
  "eventKinds": [
    { "kind": "move", "ephemeral": true },
    { "kind": "tile:mutate", "ephemeral": false }
  ]
}
```

| Field              | Rule                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `specVersion`      | Integer 1.                                                                                                    |
| `id`               | Stable ID matching the pattern above.                                                                         |
| `kind`             | `display` or `content-transform`.                                                                             |
| `displayName`      | Nonblank string, at most 80 Unicode code points. Not trusted UI markup.                                       |
| `artifactDigest`   | SHA-256 of exact gzip artifact bytes.                                                                         |
| `artifactEncoding` | Must be `gzip`; uncompressed artifacts are rejected.                                                          |
| `permissions`      | Unique entries from the list below.                                                                           |
| `externalChat`     | Required for displays, forbidden for transforms.                                                              |
| `eventKinds`       | Required with `room:events`, otherwise forbidden. 1..32 unique `{kind, ephemeral}` entries; `host:` reserved. |

Displays MUST select `visible`, `collapsible` or `hidden`. The trusted shell enforces
these as fixed modes: always shown/no hide control; persistent accordion; or hidden/no
reveal control, respectively. Plugin list/security controls remain visible outside
the iframe. Do not implement shell chat controls inside the guest.

Allowed permissions are `room:events`, `message:read`, `message:render-override` and
`storage:local`. Transforms MUST request read plus render-override and MUST NOT
request room events. No network, camera, raw media, keys, profiles or socket permission
exists. Declaring a permission requests it; only the host's effective grant authorizes it.

An offline transform manifest uses the same identity fields, `kind: content-transform`,
the read/render-override permissions and no `externalChat` field. Transform output
changes local presentation only; never edit, re-sign or re-encrypt stored history.

## Host Contract

### Current Restricted Execution ABI

Export a synchronous default function receiving JSON input and returning a JSON render
tree or `{view, actions}`. Instance-local variables may retain state until context disposal. No host functions
are exposed directly. Promises/asynchronous plugin entrypoints are not supported.

```typescript
export default function render(input: { text: string }) {
  return { type: 'text', text: input.text };
}
```

See `src/modules/fixtures/text.plugin.ts` for the Text plugin entry. Guest execution uses a 16 MiB heap, 256 KiB stack, bounded interrupt
budget and 50 ms call deadline. Input/output JSON is capped at 1 MiB. Execution errors
revoke the runtime. These are engineering limits, not a claim of audited VM security.

No fetch/XHR, sockets, WebRTC, Bluetooth, USB, serial, media capture, location, workers,
storage, process/filesystem, DOM or browser navigation APIs exist in the guest. The
Function constructor, if used, constructs code in the same restricted guest context,
not the host. Do not attempt to provide DOM or network shims.

### Rendering Contract

Only the following exact node fields are accepted:

| Type            | Fields besides `type`                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `text`          | `text`: string                                                                                                            |
| `row`, `column` | `children`: node array                                                                                                    |
| `link`          | `text`, `url`: absolute HTTP(S), no credentials                                                                           |
| `rect`          | `x`, `y`, `width`, `height`: integers 0..8192; `color`: six-digit hex                                                     |
| `bitmap`        | `width`, `height`: integers 1..256; `pixels`: inline RGBA byte array                                                      |
| `label`         | `text`, `x`, `y`, `color`: bounded positioned text with a six-digit hex color                                             |
| `control`       | `command`, `label`, `icon`: fixed `pickup`, `place`, or `inventory` icon; trusted user activation returns a command input |
| `thread`        | `messageIds`: unique authorized message IDs; app-owned rich rows, never raw guest HTML                                    |

No arbitrary HTML, CSS, SVG, event-handler code or attribute bags are supported.
Resource-fetching tags and properties (`src`, `srcset`, `action`, `href`, `poster`,
CSS `url()`, etc.) are not renderer inputs. Encoded image/font bytes must be bundled
and decoded by guest libraries to supported primitives/pixels; no browser URL decode
path is exposed. Tree depth is capped at 24, nodes at 2000, text at 65536 UTF-16 units
and aggregate bitmaps at 65536 pixels. The host validates every output, never spreads
guest properties into a DOM node, and treats markup-looking strings as text.

Links are allowed, but do not load resources or navigate when rendered. A real user
gesture requests that the trusted shell open the displayed destination; the shell must
provide its link-confirmation policy and no-referrer/no-opener handling. Programmatic
guest clicks cannot trigger the trusted action. User-approved external navigation is
an explicit exception: URLs may contain data, so it is not automatic network permission.

### Input, Actions and Receipts

Each default-function call receives the current authorized `messages`, decrypted room
`params`, `self: {userId}`, and `moduleDigest`. Optional `input` is a host-generated
key/pointer/resize/command/tick record. Native text/password inputs, links, controls
and rich message widgets are excluded from generic key forwarding. Optional `events`
contains decrypted, sender-verified module events; `replay` indicates historical delivery.
`moduleDigest` identifies the room's pinned event protocol. For the explicitly
approved, app-audited Tile World compatibility update only, the verified executing
artifact has a different digest; the room binding and event signatures retain their
original digest. The trusted host supplies this game an optional, encrypted-local
`savedPosition` on initialization. This does not expose a generic storage API.

The host-only adapter types include:

```typescript
type DisplayMessage = Readonly<{
  id: string;
  authorId: string;
  sentAt: number;
  text: string;
}>;

type PluginHostApi = Readonly<{
  sendAction(kind: string, payload: unknown): Promise<{ eventId: string }>;
  onReceipt(receive: (receipt: PluginReceipt) => void): () => void;
}>;
```

No such function reference is injected into QuickJS. The actual guest emits requests
as `{view, actions:[{kind, payload}]}` (maximum 8 per call, 64 KiB JSON per payload).
The host derives persistence from the signed manifest; extra sender, room, recipient
or persistence fields are rejected. The host chooses encryption recipients, applies
the existing identity-trust gate and signs/sends through authenticated transport.

Received events contain `id`, `nonce`, `sequence`, `senderUserId`, `kind`, `payload`,
`ephemeral`, `createdAt`. Durable events are delivered in contiguous server-assigned
room order, deduplicated and replayed from the encrypted log. Ephemeral nonce proofs
expire after 120 seconds (future skew at most 30 seconds); their ciphertext is not
persisted. Queues and history are bounded; gap, proof or decryption failures fail closed.
Plugins validate domain-specific payloads and derive state deterministically.

A `content-transform` instead returns `{messages:[{id,text}]}` for exactly its input IDs.
It cannot rewrite author/timestamp fields, mutate stored messages, send actions or
replace the original text supplied to the editor. Each transform has a separate VM.
Guest persistent storage methods are not exposed yet; `storage:local` is a reserved
consented capability, not a way to access browser storage.

An enabled game may request movement or placement without human confirmation for every
input only within its granted action namespace. It cannot emit arbitrary signed chat,
choose another room/user/recipient list or mutate permission grants. The shell's
composer remains the human chat path. Edit/delete/reply/vote features require narrowly
authorized host requests during Text migration; privileged code stays in the shell.

## Lifecycle and Isolation

Context comprises server, account, session generation, room, artifact digest and
grant generation. A change creates a fresh VM runtime and iframe document.
Disposal revokes old authority before replacement, closes ports/subscriptions,
aborts pending work and rejects late responses. Never retain one room's objects in
the next context. Display hiding alone must not be used to circumvent teardown rules.

`PluginInstanceScope` provides abort/cleanup and late-result rejection, not an iframe
loader. Host operations MUST honor its AbortSignal and recheck authority immediately
before signing, sending or writing; rejecting a promise does not undo a side effect.

Neither first-party status nor user approval removes sandbox restrictions. Avoid
crypto/socket imports, host storage, external network requests, service workers,
device capture or access to `parent` DOM. Iframe CSP is not a blanket no-exfiltration
guarantee. The trusted renderer uses `sandbox="allow-same-origin"` WITHOUT scripts so
the app can portal app-owned React rows and controls into it. No uploaded script is
ever placed there. Its access from the parent is not an API granted to QuickJS.

## Provenance and Trust Icons

The application, not a manifest, assigns `first-party`, `trusted` or `third-party`.
Both endorsement lists are app-owned and bind ID, publisher-key fingerprint, artifact
digest and manifest digest. A signed upload proves publisher identity, not endorsement.
Self-declared trust fields are rejected. App badges appear only in shell-owned UI,
with accessible labels/tooltips and distinct icons; never rely on a guest's logo.

Trust matching consumes cryptographic verification results from trusted host code.
`resolvePluginTrust` does not hash bytes or verify signatures by itself. The guest
MUST NOT supply those results. Uploaded-release trust entries ship with the app; that
endorsement list starts empty. App-bundled Text/game releases are pinned separately in
`bundled-releases.json` and verified against exact manifests and gzip bytes. Invalid signatures,
revocation or substituted releases of reserved first-party IDs reject execution.
The bundled file remains an array of manifest/artifact pairs. The first entry for an ID is
the default for new rooms; later entries retain historical pins. Generation keeps existing
releases, including when a source is absent, and rejects corrupt artifacts or conflicting
metadata for the same ID and digest. Existing rooms and their consent use their exact pinned
digest; an unavailable pin is not replaced by the current release.

Publication signs the UTF-8 bytes of
`JSON.stringify(['plugin-artifact:v1', tenantId, publisherUserId, sha256(rawManifestUTF8), artifactDigest])`.
Preserve the exact raw manifest string: reformatting changes its signed commitment.
The server stores the verified publisher key snapshot. Loading also requires that
fingerprint to match the locally known publisher identity; unknown/changed keys fail
closed. Approval grants distribution, not app endorsement or execution consent.
Uploaded artifacts are public code, even when their room events are encrypted.

## Server Policy and User State

All `/api/modules` routes require the app's signed authenticated HTTP transport. Catalog
and approved artifact reads are tenant-scoped; room bindings and event history additionally
require room visibility. Publication starts `pending`; only configured operator admins
can approve/revoke. Set `MODULE_UPLOADS=disabled|open|trusted|owner-only` (default disabled),
`MODULE_TRUSTED_PUBLISHERS` and `MODULE_ADMIN_USER_IDS` as comma-separated authoritative
user IDs. Owner-only fails closed without an explicit operator admin grant; there is no
guessed first-user ownership. Current limits: uploader 10 MiB, room 20000 durable events/
64 MiB ciphertext, 30 events/second/account, and 256 KiB/event ciphertext.

Enablement and accordion state are encrypted to the account's own key in local storage,
bound inside the ciphertext to account/server/room. No cross-device preference sync is
implemented. Focus/periodic approval refresh stops unavailable/revoked uploaded code.
Existing ciphertext is not retroactively decryptable by a newly registered account:
historical key access requires the same explicit sharing considerations as normal E2EE
chat. The game halts rather than silently skipping undecryptable durable history.

### Planned: Plugin update consent (Phase 20)

The trusted shell may offer a per-plugin opt-in to automatically enable future verified
releases. The grant must remain bounded to the existing data scope and capabilities;
publisher identity and artifact digest must verify before activation. A release that
requests additional permissions requires a new explicit grant. Users can revoke future
automatic enablement in shell settings. This is planned behavior, not a claim that the
current implementation already supports automatic updates; cross-device consent sync,
revocation of a currently running release, and failed-update recovery remain open.

## Development and Conformance

Use the independent chatGame project or a no-backend fake host for unit tests. Do not
create a second authentication or crypto stack for a demo. Package with the command
above; publish through the trusted room plugin directory. Run the boundary suite with
`node node_modules/vitest/vitest.mjs run src/modules`.

Every display MUST test declared chat mode, receipt handling, cleanup/context changes,
denied requests and failure fallback. Test unknown schema versions and malformed input.
Games MUST test seeded generation across visit orders, replay/concurrent operations,
placement and pickup, checkpoint equivalence, and unknown-op read-only degradation.
The host additionally tests cross-room RPC, stale authority, forged badges, network
channels and resource abuse in real supported browsers, not only jsdom.

## Future Media Capability

See [phase 38: WebRTC calls](planned-phases/INDEX.md#phase-38). Media capabilities are reserved
requirements, not currently accepted manifest permissions. Plugins may eventually
request call controls/layout hints, never tracks or keys. No WebRTC implementation
or DataChannel text transport is included in v1.
