# Browser MLS wrapper

This directory is MLS-only. See the [app integration and file inventory](../docs/planned-phases/%5BDEFERRED%5D%20mls-implementation-status.md).

This crate and its application integration are **incomplete and are not used
for application messages**. The client now provisions a browser device,
publishes its signed manifest, and uploads initial KeyPackages. Do not use the
wrapper for real messages until group authorization, delivery, and the
remaining OpenMLS integration are implemented and reviewed.

State is saved incrementally:

- `runAsMlsDeviceOwner` keeps the Web Lock, fenced store, server lease, and
  Wasm identity together until its callback finishes. The callback must not
  retain the identity or store afterward. The application does not yet run a
  live messaging session inside this callback.
- The experimental `registerDmGroup` saves a bound group and its registration
  intent together before contacting the server. It retries the same group ID
  after a crash or lost response, rejects epoch rollback, and reports when
  catch-up or a verified Welcome is needed. A separate experimental DM service
  can invite trusted devices and send messages; it is not connected to chat.
- After each operation, `take_changes` returns the storage entries added,
  changed or deleted since the last save. The caller saves them atomically
  (see `src/utils/mls/stateStore.ts`) and then calls `confirm_changes`.
- The fenced store also supports separately encrypted application records in
  the same transaction as MLS changes. The experimental DM message service uses
  these records; existing databases upgrade without replacing saved MLS state.
- Until then, every operation that changes state fails. Save before sending
  any output, so a crash cannot reuse a sending key. If saving fails, discard
  the instance and `MlsIdentity.restore` from storage.
- `take_changes` fails while an incoming commit or Welcome decision is pending;
  decide first. A message decrypted but not yet saved can be decrypted again
  after a restore, so redelivery after a crash works.
- An own pending Add commit can be saved and restored before merging; the
  browser test verifies that it can then be merged and its Welcome used.
  The experimental DM service persists its corresponding commit and Welcome
  intent before sending and uses server-side replay references. It has not yet
  been integrated into or validated against production chat.

KeyPackage inspection verifies its MLS structure and signature, but does not
establish trust in its credential or public key. Those still need verification
against the user's signed device manifest and trust decision.

The experimental DM-specific API creates a group with required, authenticated
room-binding, participant, and reserved empty-roles extensions.
`stage_dm_welcome` checks those extensions, the authoritative group ID, and
participant user IDs; `verify_dm_group` rechecks a loaded group. These checks
do not authenticate device keys: callers must still verify every member
against trusted manifests before accepting a Welcome or Commit. The generic
`create_group` and `stage_welcome` functions do not enforce a room binding and
must not be used for application DMs.

KeyPackages generated before the binding capabilities were added cannot join
these groups. Device bootstrap uploads a compatible batch for existing devices
and replenishes it on later connections. A future inviter must request the
compatible capability version and inspect the signed KeyPackage itself; the
server's version label is only a selection hint, not proof.

Group operations never merge state implicitly:

- A device's own commit stays pending until `merge_pending_commit` (after the
  server accepts it) or `clear_pending_commit`. Sending is blocked meanwhile.
- An incoming commit is staged and summarized (committer, added, removed,
  updated members). It is applied only by `accept_staged_commit`.
  `reject_staged_commit` leaves the device in its current epoch.
- A Welcome is inspected with `stage_welcome` before `accept_welcome`. Staging
  consumes the matching KeyPackage keys, even if the Welcome is then rejected.
  On staging errors, discard the instance and restore its last saved state.
- Standalone and external proposals, commits containing anything other than
  Add, Remove, or Update, identity changes within a leaf, and duplicate member
  identities are rejected. These checks are not a membership policy, which is
  still undecided.

Each processed message also returns the sender's signature key from the epoch
the message was sent in. The wrapper records the members at every epoch change
(current plus five past epochs) and fails closed if the sender is missing or its
identity differs. A delayed message is therefore attributed to its original
sender, even if another member now occupies the same leaf.

The crate pins OpenMLS 0.9.2 and related providers. `rust-toolchain.toml` pins
Rust 1.100.0 and the Wasm target; the app build also requires
`wasm-bindgen-cli` 0.2.126. From the repository root, run
`npm run build:mls-wasm` to build and stage the runtime under `public/mls-wasm`.
The generated runtime is ignored by Git and automatically included in static
exports. Install the CLI with
`cargo install wasm-bindgen-cli --version 0.2.126 --locked`. On Windows hosts
without a usable `dlltool`, the official
[0.2.126 Windows release archive](https://github.com/wasm-bindgen/wasm-bindgen/releases/download/0.2.126/wasm-bindgen-0.2.126-x86_64-pc-windows-msvc.tar.gz)
contains the matching executable; verify its SHA-256 is
`5a3773c7e69cfb2d865e235e9210de184c8c3af1787720646ec1a8bbe09c6179` before
placing `wasm-bindgen.exe` on `PATH`. The prior independent OpenMLS assessment
covered a different core revision, not this Wasm wrapper or its browser
integration.

To build and run the synthetic browser test, install the `wasm32-unknown-unknown`
Rust target and `wasm-bindgen-cli` 0.2.126, then run (tested with Rust 1.100.0):

```text
cargo build --locked --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir pkg target/wasm32-unknown-unknown/release/chat_mls_wasm.wasm
node tests/browser.mjs
```

Run these commands from this directory. The browser test requires the root
project's Playwright dependency and an installed Chromium browser. `target/`
and `pkg/` are generated and are not source files.
