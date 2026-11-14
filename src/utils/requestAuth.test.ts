import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  allocateAuthSequence,
  buildSignedAuthRequest,
  requestSigningInput,
  validateLoginChallenge,
} from './requestAuth';

describe('requestAuth', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('crypto', webcrypto);
    let tail: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: {
        request: vi.fn((_name: string, callback: () => unknown) => {
          const result = tail.then(callback);
          tail = result.catch(() => undefined);
          return result;
        }),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('matches the Go canonical signing vector', async () => {
    expect(
      await requestSigningInput({
        version: 'auth-request:v2',
        purpose: 'ws:clientMessage',
        tenant: 'tenant',
        userId: 'user',
        session: 'token',
        createdAt: 1000,
        expiresAt: 2000,
        sequence: 7,
        operationId: 'operation-123456',
        payload: '{}',
      }),
    ).toBe(
      'auth-request:v2|d3M6Y2xpZW50TWVzc2FnZQ|dGVuYW50|dXNlcg|dG9rZW4|1000|2000|7|b3BlcmF0aW9uLTEyMzQ1Ng|44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    );
  });

  it('allocates distinct persisted sequences for concurrent requests', async () => {
    const sequences = await Promise.all(
      Array.from({ length: 20 }, () =>
        allocateAuthSequence('tenant', 'user', 'token'),
      ),
    );
    expect(new Set(sequences).size).toBe(20);
    expect(await allocateAuthSequence('tenant', 'user', 'token')).toBe(21);
    expect(await allocateAuthSequence('tenant', 'user', 'other')).toBe(1);
    expect(await allocateAuthSequence('other', 'user', 'token')).toBe(1);
    expect(localStorage.key(0)).not.toContain('token');
  });

  it('fails closed without cross-tab locks', async () => {
    vi.stubGlobal('navigator', {});
    await expect(
      allocateAuthSequence('tenant', 'user', 'token'),
    ).rejects.toThrow('coordination');
  });

  it('rejects corrupted or exhausted persisted counters', async () => {
    await allocateAuthSequence('tenant', 'user', 'token');
    const key = localStorage.key(0)!;
    localStorage.setItem(key, 'invalid');
    await expect(
      allocateAuthSequence('tenant', 'user', 'token'),
    ).rejects.toThrow('Invalid session counter');
    localStorage.setItem(key, String(Number.MAX_SAFE_INTEGER));
    await expect(
      allocateAuthSequence('tenant', 'user', 'token'),
    ).rejects.toThrow('exhausted');
  });

  it('signs new sequences while retaining a retry operation ID', async () => {
    const sign = vi.fn(async () => 'signature');
    const args = {
      purpose: 'http:POST:/api/auth',
      tenant: 'tenant',
      userId: 'user',
      session: 'token',
      payload: {},
      sign,
    };
    const first = await buildSignedAuthRequest(args);
    const retry = await buildSignedAuthRequest({
      ...args,
      operationId: first.operationId,
    });
    expect(retry.operationId).toBe(first.operationId);
    expect(retry.sequence).toBe(first.sequence + 1);
    expect(retry.signature).toBe('signature');
    expect(await requestSigningInput(first)).not.toBe(
      await requestSigningInput(retry),
    );
    expect((await buildSignedAuthRequest(args)).operationId).not.toBe(
      first.operationId,
    );
  });

  it('only signs public challenges for the intended account and server', () => {
    const challenge = `auth-login:v2|dGVuYW50|dXNlcg|1|1000|121000|${'a'.repeat(43)}`;
    expect(validateLoginChallenge(challenge, 'tenant', 'user', 2000)).toBe(
      challenge,
    );
    expect(() =>
      validateLoginChallenge(challenge, 'other', 'user', 2000),
    ).toThrow('mismatched');
    expect(() =>
      validateLoginChallenge(challenge, 'tenant', 'other', 2000),
    ).toThrow('mismatched');
    expect(() =>
      validateLoginChallenge(challenge, 'tenant', 'user', 121000),
    ).toThrow('expired');
    expect(() =>
      validateLoginChallenge(challenge, 'tenant', 'user', -30000),
    ).toThrow();
    expect(() =>
      validateLoginChallenge('encrypted-uuid', 'tenant', 'user', 2000),
    ).toThrow('Unsupported');
  });
});
