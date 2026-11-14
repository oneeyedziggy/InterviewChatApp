import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { root, stopOwnedProcess } from '../../../e2e/fixtures/server.mjs';
import vm from 'node:vm';

async function runtime(overrides = {}) {
  const calls = [];
  const actor = {
    serverId: 'default',
    userId: 'user',
    publicKey: 'public',
    privateKey: 'private',
    sessionId: 'a.b.c.d.e',
  };
  const manifest = {
    version: 2,
    serverId: 'default',
    runId: 'auth-test',
    baseUrl: 'http://127.0.0.1:3001',
    actors: [actor],
  };
  const context = vm.createContext({
    __ENV: {},
    __VU: 1,
    open: () => JSON.stringify(overrides.manifest || manifest),
  });
  const modules = new Map();
  const stubs = {
    'k6/crypto': {
      default: {
        sha256: (value) => createHash('sha256').update(value).digest('hex'),
      },
    },
    'k6/ws': { default: { connect: () => ({ status: 101 }) } },
    'k6/http': {
      default: {
        post: (url, body) => {
          calls.push({ url, body: JSON.parse(body) });
          const challenge =
            overrides.challenge ||
            `auth-login:v2|ZGVmYXVsdA|dXNlcg|1|${Date.now()}|${Date.now() + 120000}|${'a'.repeat(43)}`;
          return {
            status: 200,
            json: (field) =>
              field
                ? challenge
                : {
                    userId: 'user',
                    sessionId: 'fresh.jwe.session.token.value',
                  },
          };
        },
      },
    },
    'k6/encoding': {
      default: {
        b64decode: (value) => Buffer.from(value, 'base64url').toString('utf8'),
      },
    },
    'k6/x/signedauth': {
      default: {
        sign: (...args) => {
          calls.push({ sign: args });
          return {
            version: 'auth-request:v2',
            payload: args[5],
            operationId: args[6],
          };
        },
        signText: (...args) => {
          calls.push({ signText: args });
          return 'signature';
        },
      },
    },
  };
  async function load(url) {
    if (modules.has(url)) return modules.get(url);
    const module = stubs[url]
      ? new vm.SyntheticModule(
          Object.keys(stubs[url]),
          function () {
            for (const [name, value] of Object.entries(stubs[url]))
              this.setExport(name, value);
          },
          { context },
        )
      : new vm.SourceTextModule(await readFile(new URL(url), 'utf8'), {
          context,
          identifier: url,
        });
    modules.set(url, module);
    await module.link((specifier, parent) =>
      load(
        specifier.startsWith('.')
          ? new URL(specifier, parent.identifier).href
          : specifier,
      ),
    );
    return module;
  }
  const protocol = await load(new URL('./protocol.js', import.meta.url).href);
  await protocol.evaluate();
  return {
    protocol: protocol.namespace,
    fixtures: modules.get(new URL('./fixtures.js', import.meta.url).href)
      .namespace,
    actor,
    manifest,
    calls,
  };
}

test('all socket operations sign the complete payload using tenant-bound v2 auth', async () => {
  const { protocol, actor, calls } = await runtime();
  const sent = [];
  const socket = { send: (value) => sent.push(JSON.parse(value)) };
  protocol.requestInitialData(socket, actor);
  protocol.sendOpaqueMessage(socket, actor, 'room', 'ciphertext');
  const signed = calls.filter((call) => call.sign).map((call) => call.sign);
  assert.equal(signed[0][1], 'ws:clientRequestInitialData');
  assert.equal(signed[1][1], 'ws:clientMessage');
  assert.equal(signed[0][2], 'default');
  assert.equal(JSON.parse(signed[1][5]).encryptedMessage, 'ciphertext');
  assert.equal(JSON.parse(signed[1][5]).roomId, 'room');
  assert.deepEqual(Object.keys(sent[0].payload), ['auth']);
});

test('each process refreshes fixture sessions through signed public challenges', async () => {
  const { protocol, manifest, calls } = await runtime();
  const fresh = protocol.authenticateActors(manifest);
  assert.notEqual(fresh.actors[0].sessionId, manifest.actors[0].sessionId);
  assert.equal(calls[0].body.publicKey, 'public');
  assert.equal(calls[1].signText[0], 'private');
  assert.equal(calls[2].body.signature, 'signature');
  assert.equal(calls[2].body.encryptedUUID, undefined);
});

test('rejects wrong-purpose challenges and legacy fixture manifests', async () => {
  const { protocol, manifest, calls } = await runtime({
    challenge: 'legacy-challenge',
  });
  assert.throws(() => protocol.authenticateActors(manifest), /challenge/);
  assert.equal(
    calls.some((call) => call.signText),
    false,
  );
  const old = await runtime({ manifest: { ...manifest, version: 1 } });
  assert.throws(
    () => old.fixtures.loadFixtureManifest('fixture.json'),
    /unsupported/,
  );
});

test(
  'real k6 smoke and workload use fresh v2 sessions across processes',
  {
    skip: !process.env.K6_AUTH_BINARY,
    timeout: 120000,
  },
  async () => {
    const execute = promisify(execFile);
    const directory = await mkdtemp(join(tmpdir(), 'chat-k6-auth-'));
    const runId = `auth-${randomUUID()}`;
    const env = {
      ...process.env,
      PERFORMANCE_TEST_MODE: '1',
      PERFORMANCE_RUN_ID: runId,
      SERVER_DATA_DIR: directory,
      OUT_DIR: directory,
      APP_BASE_PATH: '',
      CLEAR_ON_START: 'false',
      DIAGNOSTICS_ADDR: '',
    };
    let child;
    let logs = '';
    try {
      await writeFile(
        join(directory, '.interview-chat-performance-data'),
        runId,
        { mode: 0o600 },
      );
      const binary = join(
        directory,
        process.platform === 'win32' ? 'server.exe' : 'server',
      );
      await execute('go', ['build', '-o', binary, '.'], {
        cwd: join(root, 'server-go'),
        env,
        timeout: 60000,
      });
      const reservation = createServer();
      reservation.listen(0, '127.0.0.1');
      await once(reservation, 'listening');
      const port = reservation.address().port;
      await new Promise((resolve, reject) =>
        reservation.close((error) => (error ? reject(error) : resolve())),
      );
      const url = `http://127.0.0.1:${port}`;
      child = spawn(binary, ['-port', String(port)], {
        cwd: directory,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', (value) => {
        logs += value.toString();
      });
      child.stderr.on('data', (value) => {
        logs += value.toString();
      });
      const deadline = Date.now() + 30000;
      let ready = false;
      while (Date.now() < deadline) {
        if (child.exitCode !== null)
          throw new Error(`Fixture server exited: ${logs}`);
        try {
          ready = (
            await fetch(`${url}/api/server-status`, {
              signal: AbortSignal.timeout(1000),
            })
          ).ok;
        } catch {}
        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(ready, true, 'fixture server readiness');
      await execute(
        'go',
        ['run', './cmd/perf-fixtures', '-base-url', url, '-actors', '2'],
        { cwd: join(root, 'server-go'), env, timeout: 30000 },
      );
      const common = [
        'run',
        '--no-usage-report',
        '--summary-mode=disabled',
        '-e',
        `FIXTURE_MANIFEST=${join(directory, 'fixtures.json')}`,
        '-e',
        `PERFORMANCE_RUN_ID=${runId}`,
      ];
      for (let run = 0; run < 2; run++) {
        await execute(
          process.env.K6_AUTH_BINARY,
          [...common, join(root, 'performance/k6/protocol-smoke.js')],
          { cwd: root, env, timeout: 30000 },
        );
      }
      await execute(
        process.env.K6_AUTH_BINARY,
        [
          ...common,
          '-e',
          'SCENARIO=seed',
          '-e',
          'SEED_MESSAGES=2',
          '-e',
          'VUS=2',
          join(root, 'performance/k6/load.js'),
        ],
        { cwd: root, env, timeout: 30000 },
      );
    } finally {
      await stopOwnedProcess(child);
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    }
  },
);
