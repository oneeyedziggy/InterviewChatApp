import { describe, expect, it } from 'vitest';
import { deriveAes256KeyFromPassword } from './passwordKeyDerivation';

describe('passwordKeyDerivation', () => {
  it('derives an AES-GCM CryptoKey that can encrypt/decrypt', async () => {
    const key = await deriveAes256KeyFromPassword(
      'StrongPass1!',
      new Uint8Array(16).fill(7),
    );

    expect(key.algorithm.name).toBe('AES-GCM');

    const iv = new Uint8Array(12).fill(3);
    const message = new TextEncoder().encode('secret');

    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      message,
    );

    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      encrypted,
    );

    expect(new TextDecoder().decode(decrypted)).toBe('secret');
    expect(
      Array.from(new Uint8Array(encrypted), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join(''),
    ).toBe('b2c0645c09ec2344bf128267b13604aa474ccd3e4712');
  });
});
