// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import { createAccountKeyWrapper } from './accountKeyWrapper';

const generateAccountKeys = async (name: string) => {
  const { publicKey, privateKey } = await openpgp.generateKey({
    type: 'curve25519',
    userIDs: [{ name }],
    format: 'armored',
  });
  return { publicKeyArmored: publicKey, privateKeyArmored: privateKey };
};

describe('createAccountKeyWrapper', () => {
  it('wraps the data key so only the same account key can unwrap it', async () => {
    const alice = createAccountKeyWrapper(await generateAccountKeys('alice'));
    const bob = createAccountKeyWrapper(await generateAccountKeys('bob'));
    const rawKey = crypto.getRandomValues(new Uint8Array(64));

    const wrapped = await alice.wrap(rawKey);

    expect(wrapped).toContain('BEGIN PGP MESSAGE');
    expect(await alice.unwrap(wrapped)).toEqual(rawKey);
    await expect(bob.unwrap(wrapped)).rejects.toThrow();
  });
});
