import { sha256Hex } from '../crypto/sha256';

type OwnerContext = {
  serverAudience: string;
  userId: string;
  deviceId: string;
};

type OwnerResult<T> =
  | { acquired: false }
  | { acquired: true; value: T };

// Keep the owner's entire state-access lifetime inside the awaited callback.
export const tryRunAsMlsOwner = async <T>(
  { serverAudience, userId, deviceId }: OwnerContext,
  run: () => Promise<T>,
): Promise<OwnerResult<T>> => {
  if (!serverAudience.trim() || !userId.trim() || !deviceId.trim()) {
    throw new Error('Missing MLS ownership context.');
  }
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    throw new Error('MLS cross-tab coordination is unavailable in this browser.');
  }

  const key = `mls-owner:v1:${await sha256Hex(
    JSON.stringify([serverAudience, userId, deviceId]),
  )}`;
  return navigator.locks.request(
    key,
    { mode: 'exclusive', ifAvailable: true },
    async (lock): Promise<OwnerResult<T>> => {
      if (!lock) return { acquired: false };
      return { acquired: true, value: await run() };
    },
  );
};
