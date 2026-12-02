import { buildSignedAuthRequest, type SignedAuthRequest } from './requestAuth';
import { AuthRequestPreparationError, runAuthOperation } from './authOperation';
import type { StoredKeys } from './gpg';

const serverIdentities = new Map<string, Promise<string>>();

const serverIdentity = (route: string, origin: string): Promise<string> => {
  const key = JSON.stringify([origin, route]);
  const existing = serverIdentities.get(key);
  if (existing) return existing;
  const query = route ? `?server=${encodeURIComponent(route)}` : '';
  const pending = fetch(`${origin}/api/server-status${query}`)
    .then(async (response) => {
      if (!response.ok) throw new Error('Unable to verify request server.');
      const status = await response.json();
      if (typeof status.serverId !== 'string' || !status.serverId)
        throw new Error('Missing request server identity.');
      return status.serverId as string;
    })
    .catch((error) => {
      serverIdentities.delete(key);
      throw error;
    });
  serverIdentities.set(key, pending);
  return pending;
};

export const signTransportRequest = async (args: {
  url: string;
  purpose: string;
  payload: Record<string, unknown>;
  operationId?: string;
  keys?: StoredKeys;
}): Promise<SignedAuthRequest> => {
  try {
    const target = new URL(args.url, window.location.href);
    if (target.origin !== window.location.origin)
      throw new Error('Cross-origin authenticated requests are not supported.');
    const { loadKeysAsync, loadKeysForServerAsync, signDetachedText } =
      await import('./gpg');
    const route = target.searchParams.get('server') || '';
    const keys =
      args.keys ??
      (route ? await loadKeysForServerAsync(route) : await loadKeysAsync());
    if (!keys?.privateKey || !keys.userId || !keys.sessionId)
      throw new Error('Session expired. Please sign in again.');
    const tenant = await serverIdentity(route, target.origin);
    const payload: Record<string, unknown> = {
      ...args.payload,
      userId: keys.userId,
      sessionId: keys.sessionId,
    };
    delete payload.auth;
    return await buildSignedAuthRequest({
      purpose: args.purpose,
      tenant,
      userId: keys.userId,
      session: keys.sessionId,
      payload,
      operationId: args.operationId,
      sign: (input) => signDetachedText(input, keys.privateKey),
    });
  } catch (error) {
    throw new AuthRequestPreparationError(
      error instanceof Error
        ? error.message
        : 'Unable to prepare authenticated request.',
    );
  }
};

export const authenticatedFetch = async (
  url: string,
  init: RequestInit & { interactive?:boolean } = {},
  keys?: StoredKeys,
): Promise<Response> => {
  const { interactive, ...requestInit } = init;
  const target = new URL(url, window.location.href);
  const method = (init.method || 'GET').toUpperCase();
  const payload =
    typeof init.body === 'string'
      ? (JSON.parse(init.body) as Record<string, unknown>)
      : {};
  return runAuthOperation(async (operationId) => {
    const auth = await signTransportRequest({
      url,
      purpose: `http:${method}:${target.pathname}${target.search}`,
      payload,
      keys,
      operationId,
    });
    const headers = new Headers(init.headers);
    headers.set('Content-Type', 'application/json');
    if (method === 'GET') headers.set('X-Chat-Auth', JSON.stringify(auth));
    const response = await fetch(url, {
      ...requestInit,
      headers,
      ...(method === 'GET' ? {} : { body: JSON.stringify({ auth }) }),
    });
    const data = response.clone
      ? await response
          .clone()
          .json()
          .catch(() => ({}))
      : await response.json();
    return {
      value: response,
      outcome: {
        success: response.ok && !data?.error,
        retryable: response.headers?.get('X-Chat-Retryable') === 'true',
        code: data?.code,
        message: data?.error,
      },
    };
  }, { interactive });
};
