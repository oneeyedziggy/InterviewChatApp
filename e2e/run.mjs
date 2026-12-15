import { spawnSync } from 'node:child_process';
import { access, cp, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const testArguments = process.argv.slice(2);
const useExistingMls = testArguments.includes('--use-existing-mls');
const env = {
  ...process.env,
  APP_BASE_PATH: '',
  NEXT_PUBLIC_APP_BASE_PATH: '',
};
function run(args, cwd = root) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}
const directory = await mkdtemp(join(tmpdir(), 'interview-chat-spa-build-'));
let status;
try {
  if (run([join(root, 'scripts/build-builtin-plugins.mjs')], root) !== 0)
    throw new Error('Built-in plugin build failed');
  // MLS assets only: reuse skips a fresh wrapper build, not the SPA build below.
  if (useExistingMls) {
    await access(join(root, 'public/mls-wasm/chat_mls_wasm.js'));
    const bytes = await readFile(
      join(root, 'public/mls-wasm/chat_mls_wasm_bg.wasm'),
    );
    if (bytes.subarray(0, 4).toString('hex') !== '0061736d')
      throw new Error('Invalid prebuilt MLS Wasm');
    console.warn(
      'E2E only: reusing existing MLS assets; fresh crypto-wrapper build is not verified.',
    );
    status = 0;
  } else {
    status = run([join(root, 'scripts/build-mls-wasm.mjs')], root);
  }
  if (status === 0) {
    for (const name of [
      'src',
      'public',
      'e2e',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'rsbuild.config.ts',
      'postcss.config.mjs',
      'vitest.config.ts',
      'vitest.setup.ts',
      'playwright.config.ts',
    ]) {
      await cp(join(root, name), join(directory, name), { recursive: true });
    }
    await symlink(
      join(root, 'node_modules'),
      join(directory, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    status = run(
      [
        join(root, 'node_modules/@rsbuild/core/bin/rsbuild.js'),
        'build',
        '--logLevel',
        'warn',
      ],
      directory,
    );
    if (status === 0) {
      env.E2E_OUT_DIR = join(directory, 'out');
      status = run([
        join(root, 'node_modules/@playwright/test/cli.js'),
        'test',
        ...testArguments.filter(
          (argument) => argument !== '--use-existing-mls',
        ),
      ]);
    }
  }
} finally {
  await rm(directory, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
process.exitCode = status;
