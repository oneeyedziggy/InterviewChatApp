import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

export async function compileBrowserTypeScript(file) {
  const { code } = await transform(await readFile(file, 'utf8'), {
    loader: 'ts',
    format: 'esm',
    target: 'es2022',
    sourcefile: file,
  });
  return code;
}
