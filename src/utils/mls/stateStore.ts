import { sha256Hex } from '../crypto/sha256';

export type MlsStateEntry = { key: Uint8Array; value: Uint8Array };
export type MlsStateChange = { key: Uint8Array; value: Uint8Array | null };

/** Protects the store's random data key, e.g. with the account key. */
export type DataKeyWrapper = {
  wrap: (rawKey: Uint8Array) => Promise<string>;
  unwrap: (wrapped: string) => Promise<Uint8Array>;
};

export type MlsStateStore = {
  readonly generation: number;
  load: () => Promise<MlsStateEntry[]>;
  loadApplication: () => Promise<MlsStateEntry[]>;
  getApplication: (key: Uint8Array) => Promise<Uint8Array | undefined>;
  /** Reads plaintext app metadata; use only for non-secret values. */
  getMetadata: (key: string) => Promise<string | undefined>;
  /**
   * Writes MLS changes and any `writeExtra` records in one transaction. Rejects
   * with MlsStateFencedError if another owner has opened the store since.
   */
  commit: (
    changes: MlsStateChange[],
    writeExtra?: (transaction: IDBTransaction) => void,
    applicationChanges?: MlsStateChange[],
  ) => Promise<void>;
  close: () => void;
};

export class MlsStateFencedError extends Error {
  constructor() {
    super('MLS state is owned by another tab or session.');
    this.name = 'MlsStateFencedError';
  }
}

const META = 'meta';
const STATE = 'state';
const APPLICATION = 'application';
const DATA_KEY = 'dataKey';
const GENERATION = 'generation';
const DATA_KEY_BYTES = 64;
const AAD_PREFIX = 'chat-mls-state:v1:';
const APPLICATION_KEY_PREFIX = 'chat-mls-application:v1:';
const APPLICATION_METADATA_PREFIX = 'application:';

type SealedRecord = { iv: Uint8Array; ciphertext: ArrayBuffer };

export const mlsStateDbName = async ({
  serverAudience,
  userId,
  deviceId,
}: {
  serverAudience: string;
  userId: string;
  deviceId: string;
}): Promise<string> =>
  `mls-state:v1:${await sha256Hex(
    JSON.stringify([serverAudience, userId, deviceId]),
  )}`;

/** Writes plaintext app metadata; never store secrets in this record area. */
export const writeMlsMetadata = (
  transaction: IDBTransaction,
  key: string,
  value: string | null,
): void => {
  if (!key.trim()) throw new Error('MLS metadata key is required.');
  const store = transaction.objectStore(META);
  const storageKey = `${APPLICATION_METADATA_PREFIX}${key}`;
  if (value === null) store.delete(storageKey);
  else store.put(value, storageKey);
};

/** Encodes entries in the layout expected by `MlsIdentity.restore`. */
export const packMlsState = (
  entries: MlsStateEntry[],
): Uint8Array<ArrayBuffer> => {
  const size = entries.reduce(
    (sum, { key, value }) => sum + 8 + key.length + value.length,
    0,
  );
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const { key, value } of entries) {
    for (const part of [key, value]) {
      view.setUint32(offset, part.length);
      out.set(part, offset + 4);
      offset += 4 + part.length;
    }
  }
  return out;
};

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const transactionDone = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('MLS state transaction aborted.'));
  });

const openDatabase = (
  factory: IDBFactory,
  name: string,
  extraStores: string[],
): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    let blocked = false;
    const req = factory.open(name, 2);
    req.onupgradeneeded = () => {
      for (const store of [META, STATE, APPLICATION, ...extraStores]) {
        if (!req.result.objectStoreNames.contains(store)) {
          req.result.createObjectStore(store);
        }
      }
    };
    req.onsuccess = () => {
      if (blocked) {
        req.result.close();
        return;
      }
      const missing = extraStores.find(
        (store) => !req.result.objectStoreNames.contains(store),
      );
      if (missing) {
        req.result.close();
        reject(new Error(`MLS state store is missing object store: ${missing}`));
        return;
      }
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      blocked = true;
      reject(new Error('MLS state database is blocked.'));
    };
  });

const toHex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

const readDataKey = async (db: IDBDatabase, wrapper: DataKeyWrapper) => {
  const read = db.transaction(META, 'readonly');
  const existing = await request<string | undefined>(
    read.objectStore(META).get(DATA_KEY),
  );
  if (existing !== undefined) return existing;

  const raw = crypto.getRandomValues(new Uint8Array(DATA_KEY_BYTES));
  const wrapped = await wrapper.wrap(raw);
  raw.fill(0);
  const write = db.transaction(META, 'readwrite');
  const stored = write.objectStore(META);
  const current = await request<string | undefined>(stored.get(DATA_KEY));
  if (current === undefined) stored.put(wrapped, DATA_KEY);
  await transactionDone(write);
  return current ?? wrapped;
};

const claimGeneration = async (db: IDBDatabase): Promise<number> => {
  const transaction = db.transaction(META, 'readwrite');
  const meta = transaction.objectStore(META);
  const previous = await request<number | undefined>(meta.get(GENERATION));
  const generation = (previous ?? 0) + 1;
  meta.put(generation, GENERATION);
  await transactionDone(transaction);
  return generation;
};

/**
 * Opens the encrypted MLS state store. Call only while holding the MLS owner
 * lock: opening fences off any previous owner's writes.
 */
export const openMlsStateStore = async ({
  name,
  wrapper,
  extraStores = [],
  factory = globalThis.indexedDB,
}: {
  name: string;
  wrapper: DataKeyWrapper;
  extraStores?: string[];
  factory?: IDBFactory;
}): Promise<MlsStateStore> => {
  if (!factory) throw new Error('IndexedDB is unavailable in this browser.');
  if (
    new Set(extraStores).size !== extraStores.length ||
    extraStores.some((store) => [META, STATE, APPLICATION].includes(store))
  ) {
    throw new Error('Invalid MLS extra object stores.');
  }
  const db = await openDatabase(factory, name, extraStores);
  try {
    const raw = await wrapper.unwrap(await readDataKey(db, wrapper));
    if (raw.length !== DATA_KEY_BYTES) {
      raw.fill(0);
      throw new Error('MLS state data key has the wrong length.');
    }
    const aesKey = await crypto.subtle.importKey(
      'raw',
      copyUint8Array(raw.slice(0, 32)),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    );
    const macKey = await crypto.subtle.importKey(
      'raw',
      copyUint8Array(raw.slice(32)),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    raw.fill(0);
    const generation = await claimGeneration(db);
    return createStore(db, generation, aesKey, macKey, extraStores);
  } catch (error) {
    db.close();
    throw error;
  }
};

const copyUint8Array = (input: Uint8Array): Uint8Array<ArrayBuffer> => {
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  return copy;
};

const createStore = (
  db: IDBDatabase,
  generation: number,
  aesKey: CryptoKey,
  macKey: CryptoKey,
  extraStores: string[],
): MlsStateStore => {
  let usable = true;
  const encoder = new TextEncoder();
  const recordId = async (key: Uint8Array) =>
    toHex(await crypto.subtle.sign('HMAC', macKey, copyUint8Array(key)));
  const applicationId = async (key: Uint8Array) => {
    const prefix = encoder.encode(APPLICATION_KEY_PREFIX);
    const scoped = new Uint8Array(prefix.length + key.length);
    scoped.set(prefix);
    scoped.set(key, prefix.length);
    return `app:${toHex(await crypto.subtle.sign('HMAC', macKey, scoped))}`;
  };
  const aadFor = (id: string) => encoder.encode(AAD_PREFIX + id);

  const seal = async (
    id: string,
    { key, value }: MlsStateEntry,
  ): Promise<SealedRecord> => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = packMlsState([{ key, value }]);
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aadFor(id) },
      aesKey,
      plaintext,
    );
    plaintext.fill(0);
    return { iv, ciphertext };
  };

  const open = async (
    id: string,
    sealed: SealedRecord,
    idForKey: (key: Uint8Array) => Promise<string> = recordId,
  ) => {
    const plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: copyUint8Array(sealed.iv),
          additionalData: aadFor(id),
        },
        aesKey,
        sealed.ciphertext,
      ),
    );
    const view = new DataView(plaintext.buffer);
    const keyLength = view.getUint32(0);
    const key = plaintext.slice(4, 4 + keyLength);
    const valueLength = view.getUint32(4 + keyLength);
    const value = plaintext.slice(8 + keyLength);
    if (value.length !== valueLength || (await idForKey(key)) !== id) {
      throw new Error('MLS state record is corrupt.');
    }
    return { key, value };
  };

  const ensureUsable = () => {
    if (!usable) throw new Error('MLS state store is closed.');
  };

  return {
    generation,
    load: async () => {
      ensureUsable();
      const transaction = db.transaction([META, STATE], 'readonly');
      const [current, ids, records] = await Promise.all([
        request<number | undefined>(
          transaction.objectStore(META).get(GENERATION),
        ),
        request(transaction.objectStore(STATE).getAllKeys()),
        request<SealedRecord[]>(transaction.objectStore(STATE).getAll()),
      ]);
      if (current !== generation) {
        usable = false;
        throw new MlsStateFencedError();
      }
      return Promise.all(
        ids.map((id, index) => open(String(id), records[index])),
      );
    },
    loadApplication: async () => {
      ensureUsable();
      const transaction = db.transaction([META, APPLICATION], 'readonly');
      const done = transactionDone(transaction);
      const [current, ids, records] = await Promise.all([
        request<number | undefined>(
          transaction.objectStore(META).get(GENERATION),
        ),
        request(transaction.objectStore(APPLICATION).getAllKeys()),
        request<SealedRecord[]>(transaction.objectStore(APPLICATION).getAll()),
      ]);
      await done;
      if (current !== generation) {
        usable = false;
        throw new MlsStateFencedError();
      }
      return Promise.all(
        ids.map((id, index) =>
          open(String(id), records[index], applicationId),
        ),
      );
    },
    getApplication: async (key) => {
      ensureUsable();
      const id = await applicationId(key);
      const transaction = db.transaction([META, APPLICATION], 'readonly');
      const done = transactionDone(transaction);
      const [current, record] = await Promise.all([
        request<number | undefined>(
          transaction.objectStore(META).get(GENERATION),
        ),
        request<SealedRecord | undefined>(
          transaction.objectStore(APPLICATION).get(id),
        ),
      ]);
      await done;
      if (current !== generation) {
        usable = false;
        throw new MlsStateFencedError();
      }
      if (record === undefined) return undefined;
      return (await open(id, record, applicationId)).value;
    },
    getMetadata: async (key) => {
      ensureUsable();
      if (!key.trim()) throw new Error('MLS metadata key is required.');
      const transaction = db.transaction(META, 'readonly');
      const done = transactionDone(transaction);
      const [current, value] = await Promise.all([
        request<number | undefined>(
          transaction.objectStore(META).get(GENERATION),
        ),
        request<unknown>(
          transaction
            .objectStore(META)
            .get(`${APPLICATION_METADATA_PREFIX}${key}`),
        ),
      ]);
      await done;
      if (current !== generation) {
        usable = false;
        throw new MlsStateFencedError();
      }
      if (value !== undefined && typeof value !== 'string') {
        throw new Error('MLS metadata record is invalid.');
      }
      return value;
    },
    commit: async (changes, writeExtra, applicationChanges = []) => {
      ensureUsable();
      const writes = await Promise.all(
        changes.map(async ({ key, value }) => {
          const id = await recordId(key);
          return {
            id,
            record: value === null ? null : await seal(id, { key, value }),
          };
        }),
      );
      const applicationWrites = await Promise.all(
        applicationChanges.map(async ({ key, value }) => {
          const id = await applicationId(key);
          return {
            id,
            record: value === null ? null : await seal(id, { key, value }),
          };
        }),
      );

      const transaction = db.transaction(
        [META, STATE, APPLICATION, ...extraStores],
        'readwrite',
      );
      let failure: Error | null = null;
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () =>
          reject(
            failure ??
              transaction.error ??
              new Error('MLS state transaction aborted.'),
          );
      });
      const generationRequest = transaction.objectStore(META).get(GENERATION);
      generationRequest.onsuccess = () => {
        try {
          if (generationRequest.result !== generation) {
            usable = false;
            failure = new MlsStateFencedError();
            transaction.abort();
            return;
          }
          const state = transaction.objectStore(STATE);
          for (const { id, record } of writes) {
            if (record) state.put(record, id);
            else state.delete(id);
          }
          const application = transaction.objectStore(APPLICATION);
          for (const { id, record } of applicationWrites) {
            if (record) application.put(record, id);
            else application.delete(id);
          }
          writeExtra?.(transaction);
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error));
          transaction.abort();
        }
      };
      await done;
    },
    close: () => {
      usable = false;
      db.close();
    },
  };
};
