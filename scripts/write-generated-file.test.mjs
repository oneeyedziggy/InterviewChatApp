import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rmdir, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeGeneratedFile } from './write-generated-file.mjs';

test('creates and atomically updates generated files without rewriting unchanged output', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'generated-file-test-'));
  const output = join(directory, 'release.json');
  try {
    await writeGeneratedFile(output, 'first');
    assert.equal(await readFile(output, 'utf8'), 'first');
    const before = await stat(output);
    await writeGeneratedFile(output, 'first');
    const after = await stat(output);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(after.ino, before.ino);
    await writeGeneratedFile(output, 'second');
    assert.equal(await readFile(output, 'utf8'), 'second');
    assert.deepEqual(await readdir(directory), ['release.json']);
  } finally {
    await unlink(output);
    await rmdir(directory);
  }
});

test('reports read failures without creating a temporary file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'generated-file-test-'));
  const output = join(directory, 'release.json');
  await mkdir(output);
  try {
    await assert.rejects(writeGeneratedFile(output, 'new content'));
    assert.deepEqual(await readdir(directory), ['release.json']);
  } finally {
    await rmdir(output);
    await rmdir(directory);
  }
});
