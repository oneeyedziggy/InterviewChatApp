import { describe, expect, it } from 'vitest';
import {
  normalizeUsername,
  usernameHash,
  validateUsername,
  registrationSigningText,
  serverCreationSigningText,
} from './usernameIdentity';

describe('username identity policy v1', () => {
  it('normalizes compatibility and composed Unicode while preserving display case', async () => {
    expect(normalizeUsername('  ＡliceCafe\u0301  ')).toBe('AliceCaf\u00e9');
    expect(await usernameHash('tenant', '  ＡliceCafe\u0301 ')).toBe(
      await usernameHash('tenant', 'alicecaf\u00e9'),
    );
    expect(await usernameHash('other', 'alicecaf\u00e9')).not.toBe(
      await usernameHash('tenant', 'alicecaf\u00e9'),
    );
  });
  it('uses the exact structured SHA256 contract', async () => {
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode('["username:v1","ns","username"]'),
    );
    expect(await usernameHash('ns', 'Username')).toBe(
      Array.from(new Uint8Array(bytes), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join(''),
    );
    expect(
      JSON.parse(
        registrationSigningText('ns', 'id', 'hash', 'cipher', 123, 'nonce', 8),
      ),
    ).toEqual([
      'username-register:v2',
      'ns',
      'id',
      'hash',
      'cipher',
      123,
      'nonce',
      8,
    ]);
    expect(
      JSON.parse(serverCreationSigningText('cap', 'id', 'hash', 'cipher', 1, 8, 4)),
    ).toEqual(['server-create:v3', 'cap', 'id', 'hash', 'cipher', 1, 8, 4]);
  });
  it('counts code points and rejects controls and invisibles before trimming', () => {
    expect(validateUsername('short')).toContain('8');
    expect(validateUsername('x'.repeat(100))).toBe('');
    expect(validateUsername('x'.repeat(101))).toContain('100');
    expect(validateUsername('\uFB03'.repeat(34))).toContain('100');
    expect(validateUsername('\u{1f600}'.repeat(8))).toBe('');
    for (const character of ['\n', '\u200b', '\u202e', '\u034f', '\ufe0f'])
      expect(validateUsername(`username${character}`)).toContain('invisible');
    expect(validateUsername('name with spaces')).toContain('whitespace');
  });
});
