import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from '../../utils/websocketClient';
import type { MlsRequester } from '../../utils/mls/manifestClient';
import type { MlsOwnedDeviceSession } from '../../utils/mls/deviceSession';

const MAINTENANCE_INTERVAL_MS = 5 * 60 * 1000;
const OWNER_RETRY_MS = 5000;

const createOwnerQueue = (session: MlsOwnedDeviceSession) => {
  let closed = false;
  let tail: Promise<void> = Promise.resolve();
  return {
    run<T>(operation: (owned: MlsOwnedDeviceSession) => Promise<T>): Promise<T> {
      if (closed) return Promise.reject(new Error('The MLS device owner has stopped.'));
      const task = tail.then(() => {
        if (closed) throw new Error('The MLS device owner has stopped.');
        return operation(session);
      });
      tail = task.then(() => undefined, () => undefined);
      return task;
    },
    async close(): Promise<void> {
      closed = true;
      await tail;
    },
  };
};

const waitForOwnerRetry = (signal: AbortSignal): Promise<boolean> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const finish = (ready: boolean) => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(ready);
    };
    const onAbort = () => finish(false);
    const timer = window.setTimeout(() => finish(true), OWNER_RETRY_MS);
    signal.addEventListener('abort', onAbort, { once: true });
  });

const waitForMaintenance = (
  signal: AbortSignal,
  socket: Socket,
): Promise<boolean> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const finish = (ready: boolean) => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      socket.off('reconnect', onReconnect);
      resolve(ready);
    };
    const onAbort = () => finish(false);
    const onReconnect = () => finish(true);
    const timer = window.setTimeout(() => finish(true), MAINTENANCE_INTERVAL_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    socket.on('reconnect', onReconnect);
  });

export const useMlsDeviceOwner = (
  serverAudience: string,
  username: string,
  socket: Socket | undefined,
  enabled: boolean,
) => {
  const [attempt, setAttempt] = useState(0);
  const ownerRef = useRef<{
    serverAudience: string;
    username: string;
    socket: Socket;
    signal: AbortSignal;
    request: MlsRequester;
    queue: ReturnType<typeof createOwnerQueue>;
    connectionVersion: number;
  } | null>(null);
  const [failure, setFailure] = useState<{
    serverAudience: string;
    username: string;
    socket: Socket;
    attempt: number;
  } | null>(null);

  useEffect(() => {
    if (!enabled || !serverAudience || !username || !socket?.request) return;
    const controller = new AbortController();
    const { signal } = controller;
    const socketRequest = socket.request.bind(socket);
    const request: MlsRequester = (event, payload, options) => {
      if (signal.aborted) {
        return Promise.reject(new DOMException('MLS owner stopped', 'AbortError'));
      }
      return socketRequest(event, payload, options);
    };
    void (async () => {
      try {
        const [
          { loadKeysAsync },
          { getOpenPgpFingerprint },
          { createAccountKeyWrapper },
          { runAsMlsDeviceOwner, replenishMlsKeyPackages },
        ] = await Promise.all([
          import('../../utils/gpg'),
          import('../../utils/mls/deviceManifest'),
          import('../../utils/mls/accountKeyWrapper'),
          import('../../utils/mls/deviceSession'),
        ]);
        let keys = await loadKeysAsync();
        while (!signal.aborted && (!keys || keys.username !== username)) {
          if (!(await waitForOwnerRetry(signal))) return;
          keys = await loadKeysAsync();
        }
        if (signal.aborted || !keys) return;
        if (!keys.userId || !keys.publicKey || !keys.privateKey) {
          throw new Error('The unlocked account identity is incomplete.');
        }
        const input = {
          serverAudience,
          userId: keys.userId,
          device: {
            privateKey: keys.privateKey,
            identity: {
              publicKey: keys.publicKey,
              fingerprint: await getOpenPgpFingerprint(keys.publicKey),
            },
          },
          wrapper: createAccountKeyWrapper({
            publicKeyArmored: keys.publicKey,
            privateKeyArmored: keys.privateKey,
          }),
          request,
        };
        while (!signal.aborted) {
          const owner = await runAsMlsDeviceOwner(input, async (session) => {
            const queue = createOwnerQueue(session);
            const current = {
              serverAudience, username, socket, signal, request, queue, connectionVersion: 0,
            };
            const onDisconnect = () => { current.connectionVersion += 1; };
            socket.on('disconnect', onDisconnect);
            ownerRef.current = current;
            try {
              while (await waitForMaintenance(signal, socket)) {
                if (socket.connected) {
                  await queue.run(async (owned) => {
                    if (!signal.aborted && socket.connected) {
                      await replenishMlsKeyPackages(owned, request);
                    }
                  });
                }
              }
            } finally {
              if (ownerRef.current === current) ownerRef.current = null;
              socket.off('disconnect', onDisconnect);
              await queue.close();
            }
          });
          if (owner.acquired || !(await waitForOwnerRetry(signal))) return;
        }
      } catch (cause) {
        if (!signal.aborted) {
          console.error('[MLS] Device maintenance failed:', cause);
          setFailure({ serverAudience, username, socket, attempt });
        }
      }
    })();
    return () => controller.abort();
  }, [enabled, serverAudience, username, socket, attempt]);

  const run = useCallback(<T,>(
    operation: (session: MlsOwnedDeviceSession, request: MlsRequester) => Promise<T>,
    // Offline access is for local state reads, not network operations.
    options: { allowOffline?: boolean } = {},
  ): Promise<T> => {
    const owner = ownerRef.current;
    if (!owner || owner.signal.aborted || owner.serverAudience !== serverAudience ||
        owner.username !== username || owner.socket !== socket) {
      return Promise.reject(new Error('The MLS device owner is not available.'));
    }
    if (!options.allowOffline && !owner.socket.connected) {
      return Promise.reject(new Error('The connection is unavailable. Reconnect and retry.'));
    }
    const connectionVersion = owner.connectionVersion;
    return owner.queue.run((session) => {
      if (owner.signal.aborted) throw new Error('The MLS device owner has stopped.');
      if (!options.allowOffline &&
          (!owner.socket.connected || owner.connectionVersion !== connectionVersion)) {
        throw new Error('The connection changed. Reconnect and retry.');
      }
      return operation(session, owner.request);
    });
  }, [serverAudience, username, socket]);

  return {
    error: enabled && !!failure &&
      failure.serverAudience === serverAudience &&
      failure.username === username &&
      failure.socket === socket &&
      failure.attempt === attempt,
    retry: () => setAttempt((value) => value + 1),
    run,
  };
};
