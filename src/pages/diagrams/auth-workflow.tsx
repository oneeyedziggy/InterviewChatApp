'use client';

import Head from '../../components/PageHead';
import Link from '../../components/AppLink';
import MermaidDiagram from '../../components/MermaidDiagram';
import styles from '../../styles/Diagrams.module.css';

const AUTH_CHART = `flowchart TD
  classDef client fill:#eef6ff,stroke:#004ca8,color:#0c1b33
  classDef server fill:#e6fbff,stroke:#006f84,color:#0c1b33
  classDef store fill:#fff4e0,stroke:#a8630a,color:#2a1c00

  subgraph BOOT["1 - Bootstrap"]
    B1["CLIENT<br/>GET /api/server-status<br/>learns requiresInvite"]:::client
    B2["CLIENT<br/>GET /api/server-public-key<br/>armored RSA-2048 tenant public key"]:::client
    B1 --> B2
  end

  B2 --> R0{"Existing local account?"}

  subgraph REG["2 - Registration - new account"]
    R1["CLIENT<br/>openpgp.js v6 generateKey<br/>RSA-2048, uid name plus username@chat.local, empty passphrase"]:::client
    R2["CLIENT<br/>scrypt KDF over password<br/>N=32768, r=8, p=1, dkLen=32, 16-byte random salt"]:::client
    R3["CLIENT<br/>AES-256-GCM encrypt private key<br/>12-byte random IV, tag appended"]:::client
    R4["LOCAL STORAGE<br/>enc-v1 envelope JSON in gpg_user_USERNAME_privateKey<br/>public key, userId, gpg_all_users"]:::store
    R5["CLIENT<br/>usernameHash = SHA-256 of username<br/>usernameCiphertext = OpenPGP encrypt to server key"]:::client
    R6["POST /api/login<br/>userId, publicKey, usernameHash, usernameCiphertext, inviteCode"]:::client
    R7["SERVER<br/>SHA-256 hash of invite code<br/>ConsumeInvite: active, unexpired 24h, single use"]:::server
    R8["SERVER<br/>persist users row: public_key, username_ciphertext,<br/>invited_by_user_id, joined_at"]:::server
    R1 --> R2 --> R3 --> R4 --> R5 --> R6 --> R7 --> R8
  end

  subgraph LOGIN["3 - Challenge-response login - existing account"]
    L1["CLIENT<br/>POST /api/login with userId plus publicKey"]:::client
    L2["SERVER<br/>public auth-login:v2 challenge<br/>purpose, server, user, sequence, creation, expiry, random nonce<br/>SQLite, 2 minute TTL"]:::server
    L3["CLIENT<br/>unlock private key:<br/>in-memory cache, service worker broker, else scrypt plus AES-256-GCM with password"]:::client
    L4["CLIENT<br/>validate account, audience and expiry<br/>OpenPGP detached signature over public challenge"]:::client
    L5["CLIENT<br/>POST /api/login with userId, challenge and signature"]:::client
    L6["SERVER<br/>verify against registered user public key<br/>consume sequence atomically; bounded retries return original session"]:::server
    L1 --> L2 --> L3 --> L4 --> L5 --> L6
  end

  R0 -- "no" --> R1
  R0 -- "yes" --> L1

  R8 --> S1
  L6 --> S1

  subgraph SESSION["4 - Session issuance"]
    S1["SERVER<br/>compact JWE dir plus A256GCM<br/>user, tenant, session ID, creation, absolute expiry<br/>SQLite idle expiry, revocation and rotating keys"]:::server
    S2["CLIENT<br/>store sessionId in per-server map<br/>OpenPGP encrypted to own public key"]:::client
    S3["LOCAL STORAGE<br/>gpg_user_USERNAME_encryptedServerSessions<br/>serverId to sessionId, plus legacy gpg_session_id"]:::store
    S4["CLIENT<br/>POST /api/auth on reload to revalidate sessionId"]:::client
    S1 --> S2 --> S3 --> S4
  end

  S3 --> W1

  subgraph SOCKET["5 - Signed HTTP and socket operations"]
    W1["CLIENT<br/>connect WSS /ws/?server=SERVER_ID"]:::client
    W2["CLIENT<br/>auth-request:v2<br/>purpose, tenant, user, JWE, creation, expiry, sequence, operation ID, payload hash<br/>persistent counter with cross-tab lock"]:::client
    W3["CLIENT<br/>OpenPGP detached signature with private key"]:::client
    W4["SERVER<br/>VerifyDetached with stored user public key"]:::server
    W5["SERVER<br/>validate session and signature<br/>SQLite 64-sequence sliding window<br/>deduplicate operation and bound attempts"]:::server
    W6["SERVER<br/>apply once; persist operation outcome<br/>replay completed results, never blindly repeat uncertain effects"]:::server
    W1 --> W2 --> W3 --> W4 --> W5 --> W6
  end

  subgraph CAP["6 - Creating a new server tenant"]
    C1["CLIENT<br/>POST /api/server-creation-capability with publicKey"]:::client
    C2["SERVER<br/>capability = 32 random bytes base64url<br/>stores SHA-256 hash bound to that public key, 10 min TTL"]:::server
    C3["CLIENT<br/>detached signature over capability, userId, usernameHash, usernameCiphertext and policy version"]:::client
    C4["POST /api/servers<br/>capability, publicKey, signature, userId, namespaced usernameHash, owner-encrypted usernameCiphertext, policy version"]:::client
    C5["SERVER<br/>verify signature against bound key, check TTL,<br/>consume capability single use"]:::server
    C6["SERVER<br/>provision tenant: own SQLite file, own RSA-2048 server key,<br/>opaque serverId plus diceware alias, first session issued"]:::server
    C1 --> C2 --> C3 --> C4 --> C5 --> C6
  end

  B2 --> C1
  C6 --> S1`;

const AuthWorkflowPage = () => (
  <>
    <Head>
      <title>Authentication Workflow Diagram</title>
    </Head>
    <main className={styles.page}>
      <section className={styles.header}>
        <p className={styles.kicker}>Architecture</p>
        <h1 className={styles.title}>Authentication workflow</h1>
        <p className={styles.subtitle}>
          Accounts are OpenPGP keypairs generated in the browser. The server
          never receives the account password or private key. Login proves
          possession through a signed public challenge; authenticated requests
          combine encrypted session tokens with user signatures. Username
          ciphertext encrypted to the server key remains server-decryptable.
        </p>
        <Link href="/diagrams" className={styles.backLink}>
          Back to all diagrams
        </Link>
      </section>

      <section className={styles.shell} aria-label="Authentication workflow">
        <div className={styles.diagramCard}>
          <MermaidDiagram chart={AUTH_CHART} title="Authentication workflow" />
        </div>

        <div className={styles.notesCard}>
          <h2>Algorithms and lifetimes</h2>
          <ul>
            <li>
              Identity keypair: OpenPGP <code>RSA-2048</code>, one global
              keypair per account reused across every server. Persistent.
            </li>
            <li>
              Private key at rest: <code>scrypt</code> (N=32768, r=8, p=1,
              dkLen=32, 16-byte salt) then <code>AES-256-GCM</code> with a
              12-byte IV, serialized as the <code>enc-v1</code> envelope in
              localStorage. Persistent.
            </li>
            <li>
              Unlocked private key: held in memory and in the
              <code>/private-key-broker-sw.js</code> service worker only.
              Ephemeral.
            </li>
            <li>
              Login challenge: public, purpose-bound and signed by the account
              key; expires after two minutes. Persisted sequence consumption and
              five-attempt deduplication survive restarts.
            </li>
            <li>
              Session token: compact JWE using <code>dir</code> and
              <code>A256GCM</code>, with four-hour sliding idle expiry and a
              seven-day absolute lifetime. Sessions and revocation survive
              restart.
            </li>
            <li>
              Invite code: 32 random bytes base64url, stored server side only as
              a <code>SHA-256</code> hash, single use, 24 hour TTL, revocable.
            </li>
            <li>
              Server creation capability: 32 random bytes, hash stored, bound to
              the requesting public key, 10 minute TTL, single use, redeemed
              with a detached signature binding the account ID and opaque
              tenant-scoped username claim to the capability.
            </li>
            <li>
              HTTP and socket requests: detached signature over canonical
              context and payload hash, two-minute expiry, 30-second future
              clock tolerance, and a persistent 64-sequence replay window.
              Retries use fresh sequences with the same operation ID; a final
              user retry creates a new operation.
            </li>
          </ul>
        </div>
      </section>
    </main>
  </>
);

export default AuthWorkflowPage;
