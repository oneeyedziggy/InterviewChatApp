# `PLAN.md`: Unified E2EE Client-Authoritative State-Sync Architecture

## 1. Executive Summary & Architectural Goals

This document specifies a unified, client-authoritative, end-to-end encrypted (E2EE) state-synchronization architecture built on `@automerge/automerge` (v3.5+), standard cryptographic primitives, and a shared transport/verification core.

The system supports three distinct application views over a single sync and security backbone:

1. **E2EE Chat:** Append-mostly messaging with immutable timestamps (`createdAt`), exclusive author-only content edits (`body`), and join-point consistency.
2. **E2EE Realtime Wiki / Collaborative Document:** Non-chronological structured sections and rich-text/block sequences supporting concurrent realtime edits and role-based read-only vs. writer permissions.
3. **E2EE Calendar:** Entity-centric event scheduling (`upsert` / tombstone `delete`) supporting per-event or per-calendar `public` vs. `owner-only` edit policies.

All three share:

- **Server opacity:** Transport relays and storage nodes receive only opaque ciphertext and minimal routing headers.
- **Scoped Container Model:** All domain data is organized into `Scope` containers holding `Item` entities or `Block` sequences.
- **Pre-merge Gatekeeper:** Incoming operations are cryptographically verified and policy-checked _before_ merging into canonical Automerge documents.
- **Trusted Admin Arbitration:** A universally trusted admin identity can emit signed `include` / `exclude` directives over specific operation IDs (`opId`), ensuring deterministic convergence even when moderating or resolving malicious client behavior.

---

## 2. Core Assumptions & Trust Model

1. **Identity & Key Distribution:**

- Every participant possesses an asymmetric Ed25519 signing keypair (`signPubKey`, `signPrivKey`).
- User signing public keys (`signPubKey`) and the universally trusted Admin public key (`adminPubKey`) are pre-agreed/distributed out-of-band or via an authenticated directory before sync begins.
- Symmetric encryption keys (`scopeKey`, 256-bit) are provisioned per `Scope` only to authorized readers (via sealed boxes / X25519 key agreement or out-of-band key exchange).

2. **Server / Relay Untrusted for Confidentiality:**

- The relay/storage server is treated as an untrusted message broker (honest-but-curious or actively dropping/reordering packets, though unable to forge valid user/admin signatures).
- Selective broadcast: Transport delivers envelopes only to subscribed peers for a given `scopeId`, and only peers holding `scopeKey` can decrypt payloads.

3. **Client Threat Model:**

- Malicious or buggy clients may attempt to emit unauthorized mutations (e.g., editing another user's chat message, altering `createdAt`, writing to a read-only wiki section, or flipping an event's `editPolicy`).
- Honest clients never merge unverified or policy-violating changes into their canonical `Automerge.Doc`.
- If a client attempts to fork history or inject conflicting policy states, the trusted Admin's signed `include` / `exclude` log provides deterministic tie-breaking.

---

## 3. Technology Stack & Dependencies

| Layer                       | Technology / Library                                                                                 | Purpose                                                                                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CRDT Engine**             | `@automerge/automerge` (`^3.5.0`)                                                                    | Binary change generation (`getLastLocalChange`), deterministic state merging (`applyChanges` / `merge`), compacted persistence (`save` / `load`), causal frontier digests (`getHeads`), and author attribution/masking. |
| **Cryptography**            | `@noble/ed25519` & `@noble/ciphers` (or Web Crypto API `Ed25519` + `AES-GCM` / `XChaCha20-Poly1305`) | Deterministic envelope signing, signature verification, and AEAD payload encryption.                                                                                                                                    |
| **Canonical Serialization** | `cborg` (Deterministic CBOR) or canonical JSON (`json-canonicalize`)                                 | Canonical byte encoding of envelope headers prior to hashing and Ed25519 signing.                                                                                                                                       |
| **Local Persistence**       | IndexedDB (`idb`) / SQLite / OPFS                                                                    | Storing compacted Automerge snapshots (`Uint8Array`), current `heads`, raw signed envelopes (for replay/audit), and admin directive logs.                                                                               |
| **Transport**               | WebSockets / WebRTC / PubSub Broker                                                                  | Relaying opaque `SignedEnvelope` frames and `SnapshotResponse` frames per `scopeId`.                                                                                                                                    |

---

## 4. Generalized Data Model (`Scope -> Item / Block`)

Every application maps its domain onto a unified two-tier hierarchy backed by one `Automerge.Doc` per `Scope`.

### 4.1 Scope Manifest (Admin/Creator Signed Metadata)

```typescript
export type AppKind = 'chat' | 'wiki' | 'calendar';

export interface ScopePolicy {
  scopeId: string;
  appKind: AppKind;
  defaultRole: 'read-only' | 'writer';
  writers: string[]; // Array of authorized signPubKey hex strings (empty if defaultRole === 'writer')
  allowUserSelfAssertion: boolean; // Allows item creators to set 'owner-only' vs 'public' on their own items
  immutableFields: string[]; // e.g., ['createdAt', 'authorPubKey', 'id']
}
```

### 4.2 Automerge Document Schema (Per `scopeId`)

```typescript
export interface BaseItem {
  id: string;
  authorPubKey: string;
  createdAt: number; // Unix ms; enforced immutable if listed in ScopePolicy.immutableFields
  editPolicy: 'owner-only' | 'public' | 'scope-writers';
  deleted?: boolean; // Tombstone flag for soft deletion
}

// 1. Chat Scope Document
export interface ChatMessage extends BaseItem {
  body: string; // Editable only when signer === authorPubKey
  editedAt?: number;
}
export interface ChatScopeDoc {
  messages: Record<string, ChatMessage>;
}

// 2. Wiki Scope Document
export interface WikiSection {
  id: string;
  title: string;
  order: number;
  content: string; // Automerge collaborative string (rich-text / sequence)
  lockedForWrites: boolean; // If true, only scope writers (or admin) may mutate
}
export interface WikiScopeDoc {
  sections: Record<string, WikiSection>;
}

// 3. Calendar Scope Document
export interface CalendarEvent extends BaseItem {
  title: string;
  description: string;
  startTs: number;
  endTs: number;
  // editPolicy: 'owner-only' (private editing) | 'public' (any scope writer may edit)
}
export interface CalendarScopeDoc {
  events: Record<string, CalendarEvent>;
}
```

---

## 5. Wire Protocol & Self-Asserted Envelope Specification

All operations broadcast over the transport layer use a single `SignedEnvelope` structure.

```typescript
export interface EnvelopeHeader {
  version: 1;
  opId: string; // SHA-256 hex of (scopeId || authorPubKey || changeHash || nonce)
  scopeId: string; // Routing key (visible to relay for pub/sub delivery)
  authorPubKey: string; // Ed25519 public key of the operation creator
  prevHeads: string[]; // Automerge heads the author observed prior to creating this change
  assertion: {
    targetId: string; // messageId, sectionId, or eventId
    action: 'create' | 'update' | 'delete' | 'admin-directive';
    claimedPolicy?: 'owner-only' | 'public' | 'scope-writers';
    adminDirective?: {
      directive: 'include' | 'exclude';
      targetOpId: string;
      reason?: string;
    };
  };
  nonce: string; // 24-byte random hex for AEAD
}

export interface SignedEnvelope {
  header: EnvelopeHeader;
  ciphertext: Uint8Array; // AEAD(scopeKey, nonce, rawAutomergeChangeBytes, aad: canonicalEncode(header))
  signature: Uint8Array; // Ed25519.sign(authorPrivKey, SHA256(canonicalEncode(header) || ciphertext))
}
```

**Why `aad` (Additional Authenticated Data) matters:** Binding `canonicalEncode(header)` as AEAD `aad` and covering both `header` and `ciphertext` under the Ed25519 signature prevents a malicious relay or peer from stripping or altering `claimedPolicy` or `targetId` without invalidating both decryption and signature verification.

---

## 6. Core Algorithms

### 6.1 Authoring & Emitting a Local Change

1. **Mutate Staging Doc:** Clone or mutate the local verified `Automerge.Doc` using `Automerge.change(doc, { time: Date.now() }, (d) => { ... })`.
2. **Extract Binary Change:** Call `const changeBytes = Automerge.getLastLocalChange(nextDoc)`.
3. **Construct `EnvelopeHeader`:** Populate `scopeId`, `authorPubKey`, `prevHeads = Automerge.getHeads(currentDoc)`, `targetId`, `action`, and `claimedPolicy` (for `'create'` actions).
4. **Encrypt Payload:** Encrypt `changeBytes` using `scopeKey` and `nonce` with `canonicalEncode(header)` as AAD.
5. **Sign Envelope:** Compute `digest = SHA256(canonicalEncode(header) || ciphertext)` and sign with `authorPrivKey`.
6. **Commit Locally & Broadcast:** Persist envelope to local store, update canonical `doc = nextDoc`, cache `Automerge.save(doc)` + `Automerge.getHeads(doc)`, and publish `SignedEnvelope` to `scopeId` peers.

### 6.2 Pre-Merge Gatekeeper Pipeline (Incoming Envelopes)

Every peer runs incoming envelopes through a strict deterministic pipeline **before** touching its canonical `Automerge.Doc`:

```text
Incoming SignedEnvelope
  │
  ├─► 1. Admin Exclusion Check: Is `header.opId` in `adminExclusions`? ──► [DROP]
  ├─► 2. Signature Verification: Verify `signature` against `header.authorPubKey` (must exist in knownKeys). ──► [FAIL: DROP]
  ├─► 3. Admin Directive Handling: If `authorPubKey === adminPubKey` and `action === 'admin-directive'`:
  │       └─► Record `include`/`exclude` in `adminLog`; if `exclude` targets an already-merged op, trigger Rollback/Rebuild from last clean snapshot.
  ├─► 4. Decrypt Payload: AEAD decrypt `ciphertext` with `scopeKey` + `aad`. ──► [FAIL: DROP]
  ├─► 5. Sandbox / Dry-Run Inspection:
  │       ├─► Clone current `verifiedDoc` -> `sandboxDoc`.
  │       ├─► Apply `changeBytes` to `sandboxDoc` via `Automerge.applyChanges(sandboxDoc, [changeBytes])`.
  │       └─► Compute structural diff (`Automerge.diff(verifiedDoc, beforeHeads, afterHeads)`).
  ├─► 6. Policy Rule Evaluation (against diff + prior `verifiedDoc` state):
  │       ├─► Scope write check: Is `authorPubKey` allowed to write to `scopeId`?
  │       ├─► Target check: Does diff *only* touch `header.assertion.targetId`? (Prevents Trojan multi-entity mutations in one change).
  │       ├─► Create vs. Update check:
  │       │     • If `targetId` did NOT exist in `verifiedDoc`: allow `create`, lock in `authorPubKey`, `createdAt`, and `editPolicy`.
  │       │     • If `targetId` ALREADY existed:
  │       │         - Reject if any field in `ScopePolicy.immutableFields` changed.
  │       │         - Reject if `existing.editPolicy === 'owner-only'` and `header.authorPubKey !== existing.authorPubKey` (unless `authorPubKey === adminPubKey`).
  │       │         - Reject if `existing.editPolicy === 'scope-writers'` and `header.authorPubKey` is not in `ScopePolicy.writers`.
  │       └─► [FAIL ANY CHECK: QUARANTINE / DROP]
  └─► 7. Commit to Canonical Doc:
          └─► Apply `changeBytes` to `verifiedDoc`, update local snapshot cache, emit UI render event.

```

> **Implementation Note on Step 5 (Dry-Run Diffing):** Running `Automerge.applyChanges` on a lightweight `Automerge.clone(verifiedDoc)` and inspecting `Automerge.diff()` guarantees that even if a malicious client crafts raw Automerge operations that mutate multiple keys or alter `createdAt` while claiming `targetId: "msg-1"`, the Gatekeeper catches the unauthorized path mutation before it ever enters `verifiedDoc`.

### 6.3 Late-Joiner Sync & Compaction Protocol

To prevent late joiners from replaying unbounded history or stalling on missing causal ancestors:

1. **Snapshot Request:** Joiner subscribes to `scopeId` and broadcasts a signed `SnapshotRequest { scopeId, requesterPubKey }`.
2. **Snapshot Response:** An online peer (or Admin) serializes `const binary = Automerge.save(verifiedDoc)`, computes `heads = Automerge.getHeads(verifiedDoc)`, signs `{ scopeId, heads, binary }`, and sends `SnapshotResponse` directly to the joiner.
3. **Quorum / Hash Check (Optional Hardening):** If multiple peers are online, the joiner compares `heads` across responses (preferring Admin's `heads` if present) before trusting the snapshot.
4. **Hydrate & Catch Up:**

- Joiner loads `verifiedDoc = Automerge.load(binary)`.
- Joiner buffers any `SignedEnvelope`s that arrived during snapshot transfer and feeds them through the Gatekeeper (Step 6.2). Automerge automatically ignores changes already reflected in `heads` and merges newer causal changes.

5. **Local Render Optimization:** UI components store `lastRenderedHeads: string[]`. On every store update, compare `Automerge.getHeads(verifiedDoc)` against `lastRenderedHeads`; skip re-projection if identical.

### 6.4 Admin Rollback on Retroactive `exclude`

Because CRDTs cannot naively "un-merge" an arbitrary historical node once downstream changes depend on it:

- Peers retain periodic signed checkpoints (e.g., every 100 accepted ops) plus the raw `SignedEnvelope` log for the active window.
- If the trusted Admin broadcasts an `exclude` directive for an `opId` that was already merged, peers reload the nearest clean checkpoint prior to `opId` and replay subsequent non-excluded envelopes through the Gatekeeper.

---

## 7. Application Display & Adapter Mapping

All three applications consume the exact same `ScopeSyncEngine` and differ only in their **Policy Preset** and **View Projection**:

| Concern                   | Chat Adapter                                                                                                                                        | Wiki Adapter                                                                                                                                              | Calendar Adapter                                                                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scope Granularity**     | Channel or monthly time-bucket (`chat:general:2026-11`).                                                                                            | Document or section group (`wiki:architecture`).                                                                                                          | Shared or personal calendar (`cal:team-ops`).                                                                                                             |
| **Default Policy Preset** | `defaultRole: 'writer'`, `allowUserSelfAssertion: false` (all items forced `'owner-only'`), `immutableFields: ['id', 'authorPubKey', 'createdAt']`. | `defaultRole: 'read-only'` (explicit `writers` list), `immutableFields: ['id']`.                                                                          | `defaultRole: 'writer'`, `allowUserSelfAssertion: true` (`'owner-only'` or `'public'` per event), `immutableFields: ['id', 'authorPubKey', 'createdAt']`. |
| **View Projection**       | `Object.values(doc.messages)` sorted by `(createdAt ASC, id ASC)`. Displays `(edited)` badge if `editedAt` is defined.                              | `Object.values(doc.sections)` sorted by `order ASC`. Binds `section.content` directly to rich-text/Markdown editor via `Automerge.updateText` / `splice`. | `Object.values(doc.events)` filtered by `!event.deleted`, projected into date/time slots.                                                                 |

---

## 8. Integration Checklist for Implementation

1. **Module Layout:**

- `src/sync/crypto.ts` — Ed25519 sign/verify, AEAD encrypt/decrypt with canonical CBOR AAD.
- `src/sync/gatekeeper.ts` — Clone-and-diff policy evaluator (`Automerge.clone` + `Automerge.diff`) and `adminLog` filter.
- `src/sync/scopeEngine.ts` — Manages per-`scopeId` `Automerge.Doc`, snapshot persistence (`Automerge.save`/`load`), `getHeads()` memoization, and late-joiner handshakes.
- `src/sync/policies.ts` — Declarative policy validators for `chat`, `wiki`, and `calendar`.
- `src/adapters/{chat,wiki,calendar}.ts` — Thin UI state selectors and mutation helpers wrapping `ScopeEngine.commitChange()`.

2. **Testing Requirements:**

- **Positive-path convergence:** Two offline peers concurrently editing a `public` calendar event and a `wiki` section converge to identical `Automerge.getHeads()` after reconnect.
- **Negative-path rejection:** Verify Gatekeeper drops (a) tampered `claimedPolicy` headers, (b) chat message edits where `signer !== authorPubKey`, (c) mutations altering `createdAt`, (d) multi-entity Trojan changes touching two `targetId`s in one Automerge commit, and (e) writes from non-writers on a `read-only` wiki scope.
- **Admin override:** Verify an Admin `exclude` directive removes an accepted malicious op across all honest peers and restores identical `getHeads()`.
