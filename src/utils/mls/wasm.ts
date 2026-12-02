export type MlsWasmChanges = {
  len: () => number;
  key: (index: number) => Uint8Array;
  value: (index: number) => Uint8Array | undefined;
  free: () => void;
};

export type MlsWasmProcessed = {
  kind: string;
  sender_leaf?: number;
  identity?: string;
  signature_key?: Uint8Array;
  epoch: bigint;
  aad: Uint8Array;
  plaintext?: Uint8Array;
  commit?: string;
  free: () => void;
};

export type MlsWasmCommitOutput = {
  commit: Uint8Array;
  welcome?: Uint8Array;
  free: () => void;
};

export type MlsWasmIdentity = {
  signature_public_key: () => Uint8Array;
  create_key_package: () => Uint8Array;
  members: (groupId: Uint8Array) => string;
  add_members: (groupId: Uint8Array, keyPackages: Uint8Array) => MlsWasmCommitOutput;
  merge_pending_commit: (groupId: Uint8Array) => void;
  clear_pending_commit: (groupId: Uint8Array) => void;
  encrypt: (groupId: Uint8Array, plaintext: Uint8Array, aad: Uint8Array) => Uint8Array;
  process: (groupId: Uint8Array, message: Uint8Array) => MlsWasmProcessed;
  stage_dm_welcome: (
    welcome: Uint8Array,
    groupId: Uint8Array,
    serverAudience: string,
    roomId: string,
    firstUser: string,
    secondUser: string,
  ) => string;
  accept_welcome: (groupId: Uint8Array) => void;
  accept_staged_commit: (groupId: Uint8Array) => void;
  reject_staged_commit: (groupId: Uint8Array) => void;
  create_dm_group: (
    groupId: Uint8Array,
    serverAudience: string,
    roomId: string,
    firstUser: string,
    secondUser: string,
  ) => void;
  verify_dm_group: (
    groupId: Uint8Array,
    serverAudience: string,
    roomId: string,
    firstUser: string,
    secondUser: string,
  ) => void;
  has_group: (groupId: Uint8Array) => boolean;
  group_epoch: (groupId: Uint8Array) => bigint;
  members_at_epoch: (groupId: Uint8Array, epoch: bigint) => string;
  take_changes: () => MlsWasmChanges;
  confirm_changes: () => void;
  free: () => void;
};

export type MlsWasmModule = {
  default: () => Promise<unknown>;
  MlsIdentity: {
    new (userId: string, deviceId: string): MlsWasmIdentity;
    restore: (state: Uint8Array) => MlsWasmIdentity;
  };
  inspect_key_package: (keyPackage: Uint8Array) => {
    credential: Uint8Array;
    signature_public_key: Uint8Array;
    supports_dm_binding: boolean;
    free: () => void;
  };
};

let modulePromise: Promise<MlsWasmModule> | null = null;

export const loadMlsWasm = (): Promise<MlsWasmModule> => {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('MLS is only available in a browser.'));
  }
  if (!modulePromise) {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
    const moduleUrl = `${basePath}/mls-wasm/chat_mls_wasm.js`;
    modulePromise = (async () => {
      const mlsModule = (await import(
        /* webpackIgnore: true */ moduleUrl
      )) as MlsWasmModule;
      await mlsModule.default();
      return mlsModule;
    })().catch((error: unknown) => {
      modulePromise = null;
      throw error;
    });
  }
  return modulePromise;
};
