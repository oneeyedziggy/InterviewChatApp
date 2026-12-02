// Client dev server and production build: node scripts/client.mjs <dev|build> [--mls] [...rsbuild args]
// MLS is opt-in (--mls or MLS_ENABLED=1): only then is the MLS Wasm runtime built and
// the client compiled to run MLS device setup against an MLS-enabled server.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const [command, ...args] = process.argv.slice(2);
if (command !== 'dev' && command !== 'build') {
  console.error('Usage: node scripts/client.mjs <dev|build> [--mls] [...rsbuild args]');
  process.exit(1);
}
const mls =
  args.includes('--mls') ||
  ['1', 'true', 'yes', 'on'].includes(String(process.env.MLS_ENABLED ?? '').trim().toLowerCase());
const env = { ...process.env, NEXT_PUBLIC_MLS_ENABLED: mls ? 'true' : 'false' };

const run = (script, scriptArgs = []) => {
  const result = spawnSync(process.execPath, [join(root, script), ...scriptArgs], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};

run('scripts/build-builtin-plugins.mjs');
if (mls) run('scripts/build-mls-wasm.mjs');
else console.log(`[${command}] MLS disabled; pass --mls or set MLS_ENABLED=1 to build and enable it.`);
run('node_modules/@rsbuild/core/bin/rsbuild.js', [
  command,
  ...args.filter((argument) => argument !== '--mls'),
]);
