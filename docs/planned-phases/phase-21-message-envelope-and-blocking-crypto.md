# Phase 21: Message envelope and blocking crypto (msg-v3)

> **Depends on:** [15a recipient metadata](INDEX.md#phase-15a), [15b scoped moderator policy](INDEX.md#phase-15b), and [phase 20](INDEX.md#phase-20) (asynchronous host contract).
> **Unblocks:** [phase 22](INDEX.md#phase-22), [phase 38](INDEX.md#phase-38).
> **Related:** [`[DEFERRED] mls-implementation-status.md`](INDEX.md#mls-status). This phase brings as much of MLS's value as practical to the non-MLS envelope without adopting MLS.

## Goal

Define and implement the msg-v3 application envelope. It must:

- reuse the existing OpenPGP identity, signing and wrapper machinery wherever sound;
- make sender-controlled cryptographic blocking a first-class invariant;
- bind signatures to the full routing context;
- support device trust, epochs and authenticated control records;
- leave the FS/PCS profile choice as an explicit, documented decision gate.

The server stays content-blind: it sees opaque ciphertext and minimal routing headers, never recipient fingerprints or block lists ([global invariants](./README.md#global-invariants)).

There is **no legacy compatibility**: data is wiped between test runs, so msg-v3 replaces msg-v2 with no dual-read lane or migration.

## Cryptography and msg-v3 design

### What can be reused

Keep OpenPGP as the account identity/trust anchor, account-level device authorization signatures, signed request authentication, artifact publication, and explicit history-grant paths. Preserve authoritative `keys.userId`, DM checks, deterministic message IDs, and strict server verification.

Reuse existing AES-GCM/base64/hash utilities where suitable for local storage or where the selected protocol's approved integration calls for them. Do not substitute homegrown primitives into a protocol implementation.

Generalize device trust UI, receipt-time security evidence, serialized ownership, encrypted IndexedDB, and retry concepts without importing OpenMLS group machinery or requiring the MLS feature flag.

### Preserve the wrapper's distinguishing value first

The valuable property is sender-selected decryption eligibility: encrypt a fresh body key only for identities the sender intends to address, omitting blocked users even if they can fetch the ciphertext or still belong to the room. One AES-GCM body with independent key slots also avoids duplicating large chat bodies, Automerge changes and baseline chunks.

Separate three choices that the earlier plan conflated:

1. **Envelope shape:** a body ciphertext plus independent opaque key-delivery slots.
2. **Key-delivery algorithm:** static OpenPGP recipient encryption, an established ratcheting channel carrying a content key, or a separately reviewed alternative.
3. **Retention/recovery policy:** whether long-lived account/recovery keys can later unlock stored bodies, independent of transport/session state.

FS/PCS does not inherently require abandoning shape 1 or cryptographic blocking. It does require eliminating or clearly excluding long-lived decryptable recovery paths from the claimed protection boundary. A wrapper with algorithm-tagged slots is a possible versioned evolution, not proof that its cryptographic composition is correct.

### Sender blocking is a first-class invariant

- Compute eligible recipient identities/devices as authorized room/scope readers minus the sender's blocked identities, then add only deliberately permitted sender/self devices. A missing key for an eligible recipient is an error; omission due to a block is intentional, not failed delivery.
- Exclude **every** known account key, approved device key, recovery/fallback slot and session for a blocked identity. Refresh trust/policy before submission, and recheck when queued work is actually sent.
- Do not let a plugin choose recipients, include a raw encryption key, add a shared-secret escape hatch, or bypass a block by claiming a different event kind. The host owns recipient selection.
- Every independently protected operation needs a fresh content key or a reviewed session construction with equivalent exclusion. A reusable scope key already held by the blocked user cannot protect a newly blocked author's next message.
- Blocking is directional per sender and is not room removal. Blocking Bob from Alice's messages does not remove Bob from Carol's messages or make Alice's block a global membership policy.
- Block changes are prospective. They cannot recall earlier slots, keys, plaintext, retries already admitted, or copies other recipients saved. Distinct accounts sharing a private key, or a recipient deliberately forwarding plaintext, defeat per-identity exclusion; detect known key alias conflicts and fail rather than claim isolation.
- Future host-generated key grants, snapshots, state baselines, exports, self/device synchronization and moderator-access grants must not silently restore access to content excluded by its author policy. Apply the decided scoped exception in [phase 15](INDEX.md#phase-15): protected owners/designated moderators may be included only within their authority's scope, and private-room nonmembers receive no message keys before membership or announced entry. This is a compliant-client rule, not server-verifiable recipient completeness.
- Bind each key-delivery slot to the exact body/context/operation commitment, and bind authorized slot additions to a distinct grant record. Preserve original author proof and distinguish it from a later grantor's assertion.
- Opaque slot indexes must not become public account-name maps. Slot count, size and routing can still leak metadata; PGP packet key identifiers may also reveal recipient-key information. Neither numeric indexes nor a digest of a small recipient set prove recipient anonymity.

### Re-evaluated encryption profiles (no selection yet)

| Profile | Sender-specific cryptographic blocking | PGP wrapper/history value | FS/PCS claim and cost |
| --- | --- | --- | --- |
| A. Signed/context-bound PGP-wrapper evolution | Yes, omit blocked keys and prohibit shared fallback keys | Preserve one body, PGP key slots, asynchronous reading/recovery using retained account keys, and explicit key grants | No strong retrospective FS against later compromise of a retained wrapping private key; no automatic PCS. Lowest migration/state cost |
| B. One body, ratcheted key slots | Yes, deliver the fresh body key only through eligible device sessions | Preserve encrypt-once and independent slots, but replace static PGP live-body slots; account PGP can still authenticate device keys/signatures | Conditional FS/PCS if the content-key composition, binding, deletion and all relevant recipient sessions are sound. O(devices) small key deliveries plus ratchet state; needs established library and independent review |
| C. PGP envelope inside ratcheted outer transport | Yes at both eligible delivery and inner key slots | Preserve PGP-recoverable inner records, potentially including durable account history | Outer transport may have FS/PCS for recorded outer packets after deletion; stored inner envelope + later stolen PGP key still exposes history. To cover relay archives too, every server-retained copy must stay inside the ratcheted protection boundary |
| D. Explicit archival and ephemeral/strong profiles | Yes in each profile, with separate body keys/content boundaries | Retain PGP archival behavior where chosen; strong-profile content has no permanent PGP recovery copy | Guarantees are per profile, not app-wide. Same plaintext archived elsewhere is outside a broad secrecy claim; choosing this option adds UX, policy and conformance complexity |

These are alternatives, not an instruction to implement all four. Prefer the least complex profile that meets the agreed requirements. A baseline full-payload-per-device ratchet prototype can establish library feasibility, but is no longer the predetermined production schema.

**Why adding a ratchet slot alongside PGP does not fix FS:** if body `C` is encrypted under key `K`, and a recorded PGP slot is `Encrypt(PK_bob, K)`, later compromise of `SK_bob` recovers `K` and decrypts `C`. Adding `Ratchet_bob(K)` creates a second route, not a requirement to use both. One retained sender-self, moderator, backup, or recovery PGP slot is enough to weaken that body under the corresponding key-compromise scenario.

**Why rotation alone is insufficient:** rotating encryption subkeys with verified old-key erasure can reduce an exposure window, but not protect messages whose wrapping keys remain in account exports/backups. Encrypting replacement keys to an already compromised long-lived key does not heal confidentiality. Any claimed recovery needs fresh trusted material the attacker does not obtain, authenticated device changes and clear handling of stolen identity authority.

**Why outer transport can still be useful:** profile C can protect a passive recorder who never acquired inner records while preserving PGP history at endpoints. It does not protect a server that retained an unratcheted copy of the inner envelope, a later-compromised local archive, or a recipient who already copied plaintext. State exactly where the encrypted outer object is terminated and what the server stores before making a claim. This needs end-to-end ratcheted delivery between authorized devices for a relay-confidentiality claim; ordinary forward-secret TLS terminated at the relay does not add FS against that relay's retained inner PGP records.

**Why blocking survives a reviewed ratcheted-slot design:** Alice can omit Bob's session delivery of `K` exactly as she omits his PGP slot today. A ratchet does not require adding Bob to a group key. The missing property relative to current PGP is stateless account-key recovery of old key deliveries, not the ability to exclude Bob.

### Non-MLS feasibility work if a ratcheted profile is chosen

Evaluate established asynchronous authenticated setup plus Double Ratchet-style sessions, without implementing a homegrown ratchet. The protocol encrypts either a whole application record or a tightly bound content-key package according to a reviewed composition.

- Each session must incorporate fresh uncompromised entropy to recover; a one-way hash chain is not PCS. For a common body key, the body remains exposed if any included compromised recipient/session can recover it.
- Offline recipients may delay recovery. Excluded/blocked recipients need no slot; eligible but stale recipients need an explicit pending/error policy rather than silently compromising recovery or dropping delivery.
- Persist protocol advancement, exact attempted key/body packets and outbox outcome atomically; bounded skipped-key retention and crash-safe retries are mandatory.
- Account/device identity, consent, sender block selection and signed request transport remain reusable. OpenPGP-signed statements intentionally provide attribution; do not inherit deniability claims from an underlying protocol.
- Select maintained code with acceptable licensing, browser/WASM proof, reproducible builds, test vectors, usable persistence hooks, bounds and independent integration review.

The official libsignal TypeScript package uses native Node add-ons; upstream use outside Signal is unsupported and its repository is AGPL-3.0. It is a reference/candidate, not a verified browser dependency. No library is selected or installed.

If a chosen strong profile cannot be implemented reliably in browsers, report that gate as blocked. Do not silently downgrade, enable MLS, or change the approved confidentiality claim.

### FS/PCS threat model and storage limits

Any chosen FS/PCS guarantees must identify whether they protect only recorded transport packets, stored server envelopes, endpoint archives, or some subset. Recovery applies after the attacker loses access and a successful fresh update occurs. It does not protect an actively compromised browser, stolen account signing authority, malicious host-delivered code, or plaintext already copied.

Retained application history, drafts, Automerge snapshots, backups, skipped-message keys, pending ciphertext/key state, and local plaintext caches are explicit exceptions/limits. Encrypting an old local archive under a long-lived account key does not make it forward-secret against compromise of that archive key.

Before finalizing implementation/release approval, decide whether the earlier FS/PCS-before-rollout requirement is retained for every scope, narrowed to transport or selected profiles, or relaxed in favor of PGP-recoverable history. That decision is **open**, not implicitly relaxed. FS/PCS tests must distinguish erased network secrets from retained user-visible data.

For ratcheted profiles require bounded skipped-key/outbox retention, prekey consumption, fresh-device/session recovery, no backed-up active ratchet clones, and safe behavior after crashes/restore. A restored stale state must never reuse keys/nonces/counters or silently fork the device.

### Application envelope, not finalized cryptographic wire ABI

Use `msg-v3` as the candidate incompatible application-protocol marker, with separate sync-schema and selected protection-profile/crypto-suite versions. Finalize it only after the open security decision. Do not overload msg-v2. Because test data is wiped between runs, msg-v3 replaces msg-v2 outright with no legacy read lane.

The signed application statement binds at least:

```text
domain/protocol version; server audience; tenant; authoritative room/scope;
document and baseline generation; data schema/version;
author user/device + trusted device-manifest reference;
stable client operation ID; author counter + previous-author commitment;
membership/policy reference; lane/kind; target ID(s);
reply/edit/delete references; causal dependencies/change commitment;
payload bytes and claimed author time;
plugin release provenance when a delegated plugin authored the intent
```

- Canonical signing bytes must be fully specified and cross-language tested; exact existing auth canonicalization remains unchanged. Version/domain-separate new records. Do not concatenate ambiguous strings.
- The encrypted application context must match transport routing and the authorized host session. Bind additional data through the selected protocol API where supported, and verify inner context regardless.
- Avoid exposing policy assertions, wiki section names, dependencies/heads, payload type details, or recipient identities unnecessarily in public routing headers. Explicitly document unavoidable routing/size/timing/device-fan-out leakage.
- The host assigns stable operation IDs before submission. Same ID/same committed content is an idempotent retry; same ID/different content is an explicit conflict.
- Relay IDs, timestamps, and sequences are signed delivery receipts, not author assertions. Persist both separately.
- Author counters/commitments detect duplicates, forks, and some gaps; peer reports provide evidence of discrepancies, not proof of an unseen tail.
- New devices have distinct approved signing/encryption/session keys. Sharing the account private key across devices is not device isolation. Extend manifest vocabulary rather than mislabel non-MLS keys as `mlsSignatureKey`.
- Refresh trusted manifests/policy before publishing, maintain cross-tab trust state, and preserve receipt-time keys/policy evidence for legitimate delayed messages. Latest-directory lookup alone is insufficient.
- Versioned wrapper profiles should retain one body ciphertext and bounded opaque key slots where feasible, with authenticated body/slot/grant binding. Do not silently convert a strong profile into static PGP because a device is offline or a slot fails.

## Blocking rules applied by this phase

From [phase 15](INDEX.md#phase-15):

- Block preferences are account-wide and directional; their effect is scoped. A compliant sender omits blocked account/device keys outside the protected authority's applicable scope and temporarily suspends that preference only within the scope of a protected owner or designated moderator.
- A privileged role alone does not grant private-room message keys. A nonmember receives no private-room keys before permanent membership or announced temporary entry; no old keys are automatically rewrapped.
- Room-scoped protection does not apply to DMs. The server-wide owner/moderator exception applies only when that person is already a DM participant; never add a participant.
- Recipients and the server cannot prove that opaque key slots are complete or identify omitted recipients. Do not require admin slots in every non-DM envelope or warn that a client omitted a required recipient absent a separately approved proof mechanism.

## Verification

#### Protocol/compromise

- Cross-client protocol vectors; recipient-verifiable author/context proofs; cross-room/server/document replay rejection.
- For the selected profile, distinguish compromise of account PGP keys, device/session keys, server stored packets and endpoint archives. Profile A must demonstrate its acknowledged retained-slot exposure rather than falsely pass an FS claim.
- For a strong/outer-transport profile, compromise current device/session state after deletion and test the exact promised recording/storage boundary. After required fresh updates test recovery, including any included compromised recipient that can still recover the common body key.
- Test that adding a ratchet slot alongside a retained PGP/self/recovery slot does not get labeled FS, and that restoring archived state cannot reuse session material.
- Static-account-key compromise, skipped-key windows, stale prekeys, lost/replayed setup, restored clones, local archives and deliberate history grants have documented expected limits.
- Independent cryptographic integration/security review before release, including signed attribution layered over the protocol, device fan-out, admission baselines, and secret persistence.

#### Sender blocking and audience boundaries

- Alice blocks Bob: outside a protected authority exception, Bob can fetch retained ciphertext but cannot decrypt the body or any key slot; Alice and eligible Carol can decrypt. Verify the exception is limited to the designated authority's scope and correctly ends on authority loss.
- Blocked sender aliases/rotated keys, self/recovery/moderator slots, retry after a block change, missing eligible keys, and known shared-key aliases cannot silently restore access.
- Verify actual decryption outcomes, not just array membership: attempt PGP/session unwrap, grant replay and baseline/history recovery as the excluded identity.
- Fresh independent Carol records stay readable after an Alice record intentionally excludes Bob. Transport catch-up cannot strand all later messages on an undecryptable room event.
- Shared wiki/calendar/game dependencies either use the approved audience boundary or produce the chosen explicit conflict; never covertly share missing ancestors, snapshots, inventories or blocked text.
- No shared room/sender key or future snapshot silently bypasses the selected per-author exclusion policy. Explain pre-block copies and deliberate recipient collusion as limits.

## Trust and security UI

- Deliver the corresponding host-owned states in [phase 21a](INDEX.md#phase-21a) with the relevant protocol and chat behavior.
- Explain the selected compromise/retention profile, missing or untrusted devices, offline key delivery, and incomplete history in host-owned security or message states.
- Do not present an omitted recipient or recipient-completeness warning without an explicitly approved proof mechanism.
- Distinguish protocol verification failure from ordinary missing transport history and provide retry/recovery states.
- On protocol/signature verification failure, never display the record's plaintext as trusted content. Show a contextual non-content placeholder marked "verification failed" with retry/details; do not collapse it into the ordinary missing-history state.
- Let users choose whether valid-message confirmations are shown or only policy/security violations are surfaced. This preference must not suppress a verification failure or weaken fail-closed handling.

## Open gates

- **Encryption profile and FS/PCS (undecided).** Decide whether FS/PCS is app-wide, specific to a selected profile or transport, or deliberately not a release requirement for PGP-recoverable scopes. The four profiles above stay on the table; the PGP-wrapper's unique value (one body, independent key slots, asynchronous recovery, explicit grants) must be preserved or deliberately traded away.
- If a ratcheted profile is chosen: confirm non-MLS protocol/library, browser and licensing feasibility.
- Exact compromise model covering local history, PGP recovery and backup retention.
