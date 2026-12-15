import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { writeGeneratedFile } from './write-generated-file.mjs';
import {
  mergeBundledReleases,
  reuseEquivalentRelease,
} from './merge-bundled-releases.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, 'src/modules/bundled-releases.json');
let previous = [];
try {
  previous = JSON.parse(await readFile(output, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const sources = [
  {
    id: 'text@1',
    entry: resolve(root, 'src/modules/fixtures/text.plugin.ts'),
    displayName: 'Text',
    permissions: ['message:read'],
    externalChat: 'visible',
  },
  {
    id: 'chat-game@1',
    entry: resolve(root, '../chatGame/src/plugin.ts'),
    displayName: 'Tile World',
    permissions: ['message:read', 'room:events'],
    externalChat: 'collapsible',
    eventKinds: [
      { kind: 'move', ephemeral: true },
      { kind: 'presence', ephemeral: true },
      { kind: 'tile:mutate', ephemeral: false },
      { kind: 'snapshot', ephemeral: false },
    ],
  },
];
const releases = [];
for (const source of sources) {
  try {
    await access(source.entry);
  } catch {
    const retained = previous.filter(
      (release) => release.manifest.id === source.id,
    );
    if (retained.length) {
      releases.push(...retained);
      continue;
    }
    if (source.id === 'text@1')
      throw new Error('Text plugin source is missing');
    continue;
  }
  const result = await build({
    entryPoints: [source.entry],
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    minify: true,
  });
  if (
    Object.values(result.metafile.outputs).some((file) => file.imports.length)
  )
    throw new Error('Built-in plugin has external dependencies');
  const bytes = gzipSync(result.outputFiles[0].contents, { level: 9 });
  if (
    bytes.length > 512 * 1024 ||
    result.outputFiles[0].contents.length > 2 * 1024 * 1024
  )
    throw new Error('Built-in plugin exceeds limits');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const manifest = {
    specVersion: 1,
    id: source.id,
    kind: 'display',
    displayName: source.displayName,
    artifactDigest: digest,
    artifactEncoding: 'gzip',
    permissions: source.permissions,
    externalChat: source.externalChat,
    ...(source.eventKinds ? { eventKinds: source.eventKinds } : {}),
  };
  const release = reuseEquivalentRelease(
    { manifest, artifactBase64: bytes.toString('base64') },
    previous,
  );
  releases.push(release);
  console.log(
    `${source.id}: ${release.manifest.artifactDigest} (${Buffer.from(release.artifactBase64, 'base64').length} gzip bytes)`,
  );
}
await writeGeneratedFile(
  output,
  `${JSON.stringify(mergeBundledReleases(releases, previous), null, 2)}\n`,
);
