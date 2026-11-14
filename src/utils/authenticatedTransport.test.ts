import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gpg = vi.hoisted(() => ({
  loadKeysAsync: vi.fn(),
  loadKeysForServerAsync: vi.fn(),
  signDetachedText: vi.fn(),
}));
vi.mock('./gpg', () => gpg);
vi.mock('./inPageDialog', () => ({
  showInPageAlert: vi.fn(),
  showInPageConfirm: vi.fn(async () => false),
}));
import {
  authenticatedFetch,
  signTransportRequest,
} from './authenticatedTransport';

describe('authenticatedTransport', () => {
  let routeCounter = 0;
  let route = '';
  const keys = {
    username: 'account',
    userId: 'user',
    sessionId: 'token',
    privateKey: 'private',
    publicKey: 'public',
    serverPublicKey: 'server-public',
  };
  const fetchMock = vi.fn();
  beforeEach(() => {
    route = `tenant-${++routeCounter}`;
    vi.clearAllMocks();
    localStorage.clear();
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => unknown) =>
          Promise.resolve(callback()),
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ serverId: route }),
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    gpg.loadKeysAsync.mockResolvedValue(keys);
    gpg.loadKeysForServerAsync.mockResolvedValue(keys);
    gpg.signDetachedText.mockResolvedValue('signature');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('wraps authenticated POST bodies and binds the full request URI', async () => {
    const url = `/api/invites?server=${route}`;
    await authenticatedFetch(url, {
      method: 'POST',
      body: JSON.stringify({ userId: 'wrong-user' }),
    });
    const init = fetchMock.mock.calls[1][1];
    const auth = JSON.parse(init.body).auth;
    expect(auth).toMatchObject({
      version: 'auth-request:v2',
      tenant: route,
      userId: 'user',
      session: 'token',
      purpose: `http:POST:${url}`,
      signature: 'signature',
    });
    expect(JSON.parse(auth.payload)).toEqual({
      userId: 'user',
      sessionId: 'token',
    });
    expect(gpg.loadKeysForServerAsync).toHaveBeenCalledWith(route);
    expect(init.headers.get('Content-Type')).toBe('application/json');
  });

  it('uses a signed header for authenticated GET requests', async () => {
    const url = `/api/invites?server=${route}`;
    await authenticatedFetch(url);
    const init = fetchMock.mock.calls[1][1];
    expect(JSON.parse(init.headers.get('X-Chat-Auth'))).toMatchObject({
      purpose: `http:GET:${url}`,
      userId: 'user',
    });
    expect(init.body).toBeUndefined();
  });

  it('strips legacy auth while signing WebSocket payloads', async () => {
    const auth = await signTransportRequest({
      url: `/ws/?server=${route}`,
      purpose: 'ws:clientMessage',
      payload: { auth: { version: 'v1' }, roomId: 'room' },
    });
    expect(JSON.parse(auth.payload)).toEqual({
      roomId: 'room',
      userId: 'user',
      sessionId: 'token',
    });
  });

  it('rejects cross-origin destinations without sending credentials', async () => {
    await expect(
      authenticatedFetch('https://other.invalid/api/auth'),
    ).rejects.toThrow('Cross-origin');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(gpg.signDetachedText).not.toHaveBeenCalled();
  });
});
