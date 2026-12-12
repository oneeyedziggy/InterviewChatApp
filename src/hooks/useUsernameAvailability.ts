import { useEffect, useState } from 'react';
import { apiPathForServer } from '../utils/appPaths';
import { signDetachedText } from '../utils/gpg';
import {
  availabilitySigningText,
  usernameHash,
  validateUsername,
  normalizeUsername,
  type UsernameContext,
} from '../utils/usernameIdentity';
import { countUnicodeCodePoints } from '../utils/unicode';

export type UsernameAvailabilityState =
  | 'invalid'
  | 'checking'
  | 'available'
  | 'taken'
  | 'unavailable';
type Options = {
  username: string;
  context?: UsernameContext | null;
  inviteCode?: string;
  enabled?: boolean;
  allowBootstrap?: boolean;
  userId?: string;
  privateKey?: string;
  sessionId?: string;
  excludeSelf?: boolean;
};

export const useUsernameAvailability = ({
  username,
  context,
  inviteCode = '',
  enabled = true,
  allowBootstrap = false,
  userId,
  privateKey,
  sessionId,
  excludeSelf = false,
}: Options) => {
  const [result, setResult] = useState<{
    key: string;
    state: UsernameAvailabilityState;
  }>({ key: '', state: 'unavailable' });
  const error = validateUsername(username);
  const key = JSON.stringify([
    username,
    context?.serverId,
    context?.usernameNamespace,
    inviteCode,
    userId,
    privateKey,
    sessionId,
    enabled,
    allowBootstrap,
    excludeSelf,
  ]);
  const canCheck =
    enabled &&
    !error &&
    !!context &&
    (!!inviteCode.trim() ||
      allowBootstrap ||
      (!!userId && (!!privateKey || !!sessionId)));

  useEffect(() => {
    if (!canCheck || !context) return;
    let current = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const hash = await usernameHash(context.usernameNamespace, username);
        const proof: Record<string, unknown> = {};
        if (excludeSelf && userId && sessionId)
          Object.assign(proof, { userId, sessionId });
        else if (excludeSelf && userId && privateKey) {
          const timestamp = Date.now();
          const nonce = crypto.randomUUID();
          Object.assign(proof, {
            userId,
            timestamp,
            nonce,
            signature: await signDetachedText(
              availabilitySigningText(
                context.serverId,
                userId,
                hash,
                timestamp,
                nonce,
                countUnicodeCodePoints(normalizeUsername(username)),
              ),
              privateKey,
            ),
          });
        }
        if (!current) return;
        const response = await fetch(
          apiPathForServer('/api/username-availability', context.serverId),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            cache: 'no-store',
            body: JSON.stringify({
              usernameHash: hash,
              usernameLength: countUnicodeCodePoints(normalizeUsername(username)),
              usernamePolicyVersion: 1,
              ...(inviteCode ? { inviteCode } : {}),
              ...proof,
            }),
          },
        );
        const data = await response.json();
        if (current)
          setResult({
            key,
            state:
              response.ok && typeof data.available === 'boolean'
                ? data.available
                  ? 'available'
                  : 'taken'
                : 'unavailable',
          });
      } catch {
        if (current) setResult({ key, state: 'unavailable' });
      }
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    key,
    canCheck,
    context,
    username,
    inviteCode,
    userId,
    privateKey,
    sessionId,
    excludeSelf,
  ]);

  const state: UsernameAvailabilityState = error
    ? 'invalid'
    : !canCheck
      ? 'unavailable'
      : result.key === key
        ? result.state
        : 'checking';
  return { state, error };
};
