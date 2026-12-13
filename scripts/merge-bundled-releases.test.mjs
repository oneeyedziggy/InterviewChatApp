import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mergeBundledReleases, reuseEquivalentRelease } from './merge-bundled-releases.mjs';

const release = (id, bytes) => ({
  manifest: {id, artifactDigest:createHash('sha256').update(bytes).digest('hex')},
  artifactBase64:Buffer.from(bytes).toString('base64'),
});

test('new defaults precede retained pins without duplicates, including missing sources', () => {
  const old = release('game@1', 'old');
  const current = release('game@1', 'new');
  const missing = release('other@1', 'retained');
  assert.deepEqual(mergeBundledReleases([current], [old, missing, current]), [current, old, missing]);
  assert.deepEqual(mergeBundledReleases([], [old, missing]), [old, missing]);
});

test('rejects corrupt bytes, invalid lists and conflicting metadata for an existing pin', () => {
  const old = release('game@1', 'old');
  assert.throws(() => mergeBundledReleases([], {}), /Invalid bundled release list/);
  assert.throws(() => mergeBundledReleases([], [{...old, artifactBase64:Buffer.from('bad').toString('base64')}]), /Invalid bundled release/);
  assert.throws(() => mergeBundledReleases([{...old, manifest:{...old.manifest, permissions:['room:events']}}], [old]), /Conflicting/);
});

test('retains the existing digest when only the gzip platform header differs', () => {
  const first = gzipSync('same plugin');
  const second = Buffer.from(first);
  second[9] = first[9] === 255 ? 3 : 255;
  const old = release('game@1', first);
  const current = release('game@1', second);
  assert.equal(reuseEquivalentRelease(current,[old]),old);
  assert.equal(reuseEquivalentRelease(release('other@1',second),[old]).manifest.id,'other@1');
});
