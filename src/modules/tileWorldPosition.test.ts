import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readTileWorldPosition, writeTileWorldPosition } from './tileWorldPosition';

const mocks = vi.hoisted(() => ({
  keys:vi.fn(async () => ({userId:'alice', publicKey:'public', privateKey:'private'})),
  plaintext:'',
  encrypt:vi.fn(async (value:string) => { mocks.plaintext=value; return 'ciphertext'; }),
}));
vi.mock('../utils/gpg', () => ({
  loadKeysForServerAsync:mocks.keys,
  encryptForAllUsers:mocks.encrypt,
  decryptMessageForUser:async () => mocks.plaintext,
}));

const scope = {serverId:'server',userId:'alice',roomId:'room'};
const position = {world:1,x:-9,y:23,motion:42};

describe('Tile World position storage', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.encrypt.mockReset().mockImplementation(async (value:string) => { mocks.plaintext=value; return 'ciphertext'; });
    mocks.keys.mockResolvedValue({userId:'alice',publicKey:'public',privateKey:'private'});
  });

  it('stores encrypted position scoped to the current account and room', async () => {
    await writeTileWorldPosition(scope, position);
    expect(localStorage.getItem(localStorage.key(0)!)).toBe('ciphertext');
    expect(await readTileWorldPosition(scope)).toEqual(position);
    expect(await readTileWorldPosition({...scope,roomId:'other'})).toBeNull();
    localStorage.setItem(`tile_world_position:v1:${JSON.stringify(['server','alice','other'])}`, 'ciphertext');
    await expect(readTileWorldPosition({...scope,roomId:'other'})).rejects.toThrow('scope mismatch');
  });

  it('rejects invalid coordinates and changed accounts', async () => {
    await expect(writeTileWorldPosition(scope, {...position,x:32769})).rejects.toThrow('Invalid');
    mocks.keys.mockResolvedValue({userId:'bob',publicKey:'public',privateKey:'private'});
    await expect(writeTileWorldPosition(scope, position)).rejects.toThrow('account');
  });

  it('serializes saves for the same room so an older encryption cannot overwrite a newer position', async () => {
    let finish!:() => void;
    mocks.encrypt.mockImplementationOnce(async (value:string) => {
      await new Promise<void>(resolve => { finish=resolve; });
      mocks.plaintext=value;
      return 'ciphertext';
    });
    const first = writeTileWorldPosition(scope, position);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const second = writeTileWorldPosition(scope, {...position,x:5});
    expect(mocks.encrypt).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([first,second]);
    expect(await readTileWorldPosition(scope)).toEqual({...position,x:5});
  });
});
