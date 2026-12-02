// Lets one checkout be used from both Windows and WSL (shared node_modules).
// npm installs only the current OS's native optional packages (esbuild, Rspack,
// lightningcss, ...) and removes the other OS's, so after install this restores
// both OSes' variants at the exact lockfile versions, verified against the
// lockfile integrity hashes.
// Runs on Windows when WSL is installed and inside WSL; otherwise does nothing.
// Set CROSS_PLATFORM_NATIVE=0 to skip.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

const otherPlatform = () => {
  if (process.platform === 'win32') {
    const wsl = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe');
    return existsSync(wsl) ? 'linux' : null;
  }
  if (process.platform === 'linux') {
    const isWsl =
      Boolean(process.env.WSL_DISTRO_NAME) ||
      /microsoft/i.test(existsSync('/proc/version') ? readFileSync('/proc/version', 'utf8') : '');
    return isWsl ? 'win32' : null;
  }
  return null;
};

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout ?? ''}${result.stderr ?? ''}`);
  }
  return result.stdout;
};

const installedVersion = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
};

const main = () => {
  if (process.env.CROSS_PLATFORM_NATIVE === '0') return;
  const os = otherPlatform();
  if (!os) return;
  // Include the current OS too: an install from the other side removes its packages.
  const platforms = [process.platform, os];
  const lockPath = join(root, 'package-lock.json');
  if (!existsSync(lockPath)) return;

  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const wanted = Object.entries(lock.packages ?? {}).filter(
    ([path, entry]) =>
      path.includes('node_modules/') &&
      entry.optional &&
      entry.os?.some((value) => platforms.includes(value)) &&
      (!entry.cpu || entry.cpu.includes(process.arch)) &&
      entry.integrity &&
      installedVersion(join(root, path)) !== entry.version,
  );
  if (wanted.length === 0) return;

  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    console.warn('[cross-platform-native] Run through npm (npm install) to add Windows/Linux native packages.');
    return;
  }
  // Windows tar.exe; a Git-for-Windows tar earlier on PATH misreads "C:" as a remote host.
  const tar = process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
  const tmp = mkdtempSync(join(tmpdir(), 'cross-native-'));
  try {
    for (const [path, entry] of wanted) {
      const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
      const packed = JSON.parse(
        run(process.execPath, [npmCli, 'pack', `${name}@${entry.version}`, '--json', '--ignore-scripts', '--pack-destination', tmp], { cwd: tmp }),
      );
      const tarball = join(tmp, packed[0].filename);
      const [algorithm, expected] = entry.integrity.split(/-(.*)/s);
      const actual = createHash(algorithm).update(readFileSync(tarball)).digest('base64');
      if (actual !== expected) throw new Error(`Integrity mismatch for ${name}@${entry.version}`);

      const dest = join(root, path);
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(dest, { recursive: true });
      run(tar, ['-xzf', tarball, '-C', dest, '--strip-components=1']);
      console.log(`[cross-platform-native] Added ${name}@${entry.version} (${entry.os.join(', ')}).`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};

try {
  main();
} catch (error) {
  // Never fail the install for the current platform because of the other one.
  console.warn(`[cross-platform-native] Skipped: ${error.message}`);
}
