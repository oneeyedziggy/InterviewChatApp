import { copyFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const crate = join(root, 'mls-wasm');
const target = join(
  crate,
  'target',
  'wasm32-unknown-unknown',
  'release',
  'chat_mls_wasm.wasm',
);
const generated = join(crate, 'pkg');
const publicDir = join(root, 'public', 'mls-wasm');
const wasmBindgenVersion = '0.2.126';

const run = (command, args, cwd, capture = false) => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: capture ? 'utf8' : undefined,
    stdio: capture ? 'pipe' : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = capture ? `${result.stdout ?? ''}${result.stderr ?? ''}` : '';
    throw new Error(
      `${command} ${args.join(' ')} failed with exit code ${result.status ?? 1}.${output ? `\n${output}` : ''}`,
    );
  }
  return capture ? String(result.stdout).trim() : '';
};

let installedVersion;
try {
  installedVersion = run('wasm-bindgen', ['--version'], crate, true);
} catch (error) {
  if (error?.code === 'ENOENT') {
    throw new Error(
      `wasm-bindgen is missing. Install the pinned CLI with: cargo install wasm-bindgen-cli --version ${wasmBindgenVersion} --locked. See mls-wasm/README.md for the verified Windows release binary option.`,
    );
  }
  throw error;
}
if (installedVersion !== `wasm-bindgen ${wasmBindgenVersion}`) {
  throw new Error(
    `Expected wasm-bindgen ${wasmBindgenVersion}, found "${installedVersion}". Install the pinned CLI with: cargo install wasm-bindgen-cli --version ${wasmBindgenVersion} --locked.`,
  );
}

run(
  'cargo',
  ['build', '--locked', '--release', '--target', 'wasm32-unknown-unknown'],
  crate,
);
run(
  'wasm-bindgen',
  [
    '--target',
    'web',
    '--out-dir',
    generated,
    '--out-name',
    'chat_mls_wasm',
    target,
  ],
  crate,
);

await mkdir(publicDir, { recursive: true });
for (const name of ['chat_mls_wasm.js', 'chat_mls_wasm_bg.wasm']) {
  await copyFile(join(generated, name), join(publicDir, name));
}
console.log(`Built browser MLS runtime at ${publicDir}`);
