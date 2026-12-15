import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodePluginArtifact,
  pluginArtifactDigest,
  MAX_COMPRESSED_PLUGIN_BYTES,
  MAX_EXPANDED_PLUGIN_BYTES,
} from './artifact';
import { RestrictedPluginRuntime } from './restrictedRuntime';
import { parsePluginView } from './renderContract';

describe('self-contained gzip plugin artifacts', () => {
  it('packages inline binary assets that execute without browser decoding helpers', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plugin-package-test-'));
    try {
      const entry = join(directory, 'bitmap.mjs');
      const output = join(directory, 'bitmap.mjs.gz');
      await writeFile(
        join(directory, 'pixels.bin'),
        new Uint8Array([10, 20, 30, 255]),
      );
      await writeFile(
        entry,
        `import pixels from './pixels.bin';
        export default () => ({ type: 'bitmap', width: 1, height: 1, pixels: Array.from(pixels) });`,
      );
      const result = JSON.parse(
        execFileSync(
          process.execPath,
          ['scripts/package-plugin.mjs', entry, output],
          { encoding: 'utf8' },
        ),
      ) as { artifactDigest: string; artifactEncoding: string };
      const artifact = new Uint8Array(await readFile(output));
      expect(result.artifactEncoding).toBe('gzip');
      expect(result.artifactDigest).toBe(pluginArtifactDigest(artifact));
      const runtime = await RestrictedPluginRuntime.create(
        await decodePluginArtifact(artifact, result.artifactDigest),
      );
      try {
        expect(parsePluginView(runtime.receive(null))).toEqual({
          type: 'bitmap',
          width: 1,
          height: 1,
          pixels: [10, 20, 30, 255],
        });
      } finally {
        runtime.dispose();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('runs verified compressed code only in the VM and validates the resulting inert view', async () => {
    const compressed = new Uint8Array(
      gzipSync(`export default input => ({
      type: 'text', text: input.text + ':' + typeof navigator + ':' + typeof fetch,
    });`),
    );
    const source = await decodePluginArtifact(
      compressed,
      pluginArtifactDigest(compressed),
    );
    const runtime = await RestrictedPluginRuntime.create(source);
    try {
      expect(
        parsePluginView(runtime.receive({ text: 'room-only-data' })),
      ).toEqual({
        type: 'text',
        text: 'room-only-data:undefined:undefined',
      });
    } finally {
      runtime.dispose();
    }
  });

  it('verifies compressed bytes then decompresses the bundled source', async () => {
    const source =
      'export default input => ({ type: "text", text: input.text });';
    const compressed = new Uint8Array(gzipSync(source));
    await expect(
      decodePluginArtifact(compressed, pluginArtifactDigest(compressed)),
    ).resolves.toBe(source);
  });

  it('rejects altered artifacts and raw source', async () => {
    const compressed = new Uint8Array(gzipSync('export default () => null;'));
    await expect(
      decodePluginArtifact(compressed, 'a'.repeat(64)),
    ).rejects.toThrow('digest mismatch');
    const raw = new TextEncoder().encode('export default () => null;');
    await expect(
      decodePluginArtifact(raw, pluginArtifactDigest(raw)),
    ).rejects.toThrow('must be gzip');
  });

  it('bounds both compressed and expanded artifacts', async () => {
    await expect(
      decodePluginArtifact(
        new Uint8Array(MAX_COMPRESSED_PLUGIN_BYTES + 1),
        'a'.repeat(64),
      ),
    ).rejects.toThrow('Invalid compressed');
    const bomb = new Uint8Array(
      gzipSync('x'.repeat(MAX_EXPANDED_PLUGIN_BYTES + 1)),
    );
    await expect(
      decodePluginArtifact(bomb, pluginArtifactDigest(bomb)),
    ).rejects.toThrow('Expanded plugin');
  });

  it('rejects corrupt gzip and invalid UTF-8 rather than executing repaired bytes', async () => {
    const broken = new Uint8Array([0x1f, 0x8b, 0x08, 0, 0]);
    await expect(
      decodePluginArtifact(broken, pluginArtifactDigest(broken)),
    ).rejects.toThrow();
    const invalid = new Uint8Array(gzipSync(new Uint8Array([0xff, 0xff])));
    await expect(
      decodePluginArtifact(invalid, pluginArtifactDigest(invalid)),
    ).rejects.toThrow();
  });
});
