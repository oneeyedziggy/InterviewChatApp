import * as openpgp from 'openpgp';
import type { DataKeyWrapper } from './stateStore';

/**
 * Wraps the MLS state data key to the account's own OpenPGP key. Unwrapping
 * needs the unlocked private key, so MLS state is unavailable until login.
 */
export const createAccountKeyWrapper = ({
  publicKeyArmored,
  privateKeyArmored,
}: {
  publicKeyArmored: string;
  privateKeyArmored: string;
}): DataKeyWrapper => ({
  wrap: async (rawKey) =>
    openpgp.encrypt({
      message: await openpgp.createMessage({ binary: rawKey }),
      encryptionKeys: await openpgp.readKey({ armoredKey: publicKeyArmored }),
      format: 'armored',
    }),
  unwrap: async (wrapped) => {
    const { data } = await openpgp.decrypt({
      message: await openpgp.readMessage({ armoredMessage: wrapped }),
      decryptionKeys: await openpgp.readPrivateKey({
        armoredKey: privateKeyArmored,
      }),
      format: 'binary',
    });
    return data;
  },
});
