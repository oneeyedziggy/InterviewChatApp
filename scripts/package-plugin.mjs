import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const [entry, destination] = process.argv.slice(2);
if (!entry || !destination || !destination.endsWith('.mjs.gz')) {
  throw new Error(
    'Usage: node scripts/package-plugin.mjs <entry.ts> <output.mjs.gz>',
  );
}
const result = await build({
  entryPoints: [resolve(entry)],
  bundle: true,
  write: false,
  metafile: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  minify: true,
  plugins: [
    {
      name: 'inline-plugin-assets',
      setup(builder) {
        builder.onLoad(
          { filter: /\.(png|jpe?g|gif|webp|woff2?|ttf|bin)$/i },
          async ({ path }) => {
            const bytes = await readFile(path);
            if (bytes.byteLength > 256 * 1024)
              throw new Error('Bundled asset exceeds 256 KiB limit');
            return {
              contents: `export default new Uint8Array(${JSON.stringify([...bytes])});`,
              loader: 'js',
            };
          },
        );
      },
    },
  ],
});
if (
  Object.values(result.metafile.outputs).some(
    (output) => output.imports.length !== 0,
  )
) {
  throw new Error(
    'Plugin must bundle all dependencies and assets; external imports are forbidden',
  );
}
const source = result.outputFiles[0].contents;
if (source.byteLength > 2 * 1024 * 1024)
  throw new Error('Expanded plugin exceeds 2 MiB limit');
const artifact = gzipSync(source, { level: 9 });
if (artifact.byteLength > 512 * 1024)
  throw new Error('Compressed plugin exceeds 512 KiB limit');
await mkdir(dirname(resolve(destination)), { recursive: true });
await writeFile(destination, artifact, { flag: 'wx' });
console.log(
  JSON.stringify(
    {
      artifact: resolve(destination),
      artifactEncoding: 'gzip',
      artifactDigest: createHash('sha256').update(artifact).digest('hex'),
      compressedBytes: artifact.byteLength,
      expandedBytes: source.byteLength,
      ...(process.argv.includes('--base64')
        ? { base64: artifact.toString('base64') }
        : {}),
    },
    null,
    2,
  ),
);
