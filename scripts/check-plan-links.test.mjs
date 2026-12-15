import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  applyRepairs, checkPlanLinks, markdownAnchors, markdownLinks, registryPath, runCheck,
} from './check-plan-links.mjs';

const phaseName = 'phase-01-example.md';
const phaseText = '# Example\n\n## Gate\n\nBody.\n';
const registry = (path = `../complete/${phaseName}`, fragment = 'gate') =>
  `# Registry\n\n## phase-01\n\nStatus: complete\nFile: [Example](${path})\n\n` +
  `## phase-01--gate\n\nPhase: [phase-01](#phase-01)\nFragment: \`${fragment}\`\n`;
const fixture = (t, index = registry()) => {
  const root = mkdtempSync(join(tmpdir(), 'plan-links-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put(`docs/complete/${phaseName}`, phaseText);
  put(registryPath, index);
  put('README.md', '[Gate](docs/planned-phases/INDEX.md#phase-01--gate)\n');
  return { root, put };
};
const messages = (result) => result.issues.map((issue) => issue.message).join('\n');
const interaction = async (root, answers, interactive = true) => {
  const prompts = [];
  const logs = [];
  const status = await runCheck({
    root, interactive, log: (line) => logs.push(line),
    ask: async (prompt) => {
      prompts.push(prompt);
      assert.ok(answers.length, `Unexpected prompt: ${prompt}`);
      return answers.shift();
    },
  });
  return { status, prompts, logs };
};

test('Markdown links preserve offsets, support definitions/angles/parentheses and ignore code', () => {
  const text = '[a](<file (one).md>)\n[b]: target.md#gate "title"\n[c](dir/file(one).md)\n' +
    '`[skip](bad.md)`\n```md\n[skip](bad.md)\n```\n<!-- [skip](bad.md) -->';
  const links = markdownLinks(text);
  assert.deepEqual(links.map((link) => link.target), ['file (one).md', 'target.md#gate', 'dir/file(one).md']);
  for (const link of links) assert.equal(text.slice(link.start, link.end), link.target);
  assert.equal(links[1].line, 2);
  assert.deepEqual([...markdownAnchors('# One **two**!\n## One two\n## phase-01--gate\n<a id="custom"></a>')],
    ['one-two', 'one-two-1', 'phase-01--gate', 'custom']);
});

test('valid completed/deferred mappings, encoded paths and local assets', (t) => {
  const { root, put } = fixture(t);
  put('docs/planned-phases/[DEFERRED] mls-implementation-status.md', '# MLS\n');
  put(registryPath, registry() + '\n## mls-status\n\nStatus: deferred\nFile: [MLS](%5BDEFERRED%5D%20mls-implementation-status.md)\n');
  put(`docs/complete/${phaseName}`, phaseText + '\n![asset](../planned-phases/assets/image.svg)\n');
  put('docs/planned-phases/assets/image.svg', '<svg/>');
  const checked = checkPlanLinks(root);
  assert.equal(messages(checked), '');
  assert.equal(checked.repairs.length, 0);
});

test('Windows CRLF registry and document files preserve valid IDs and offsets', async (t) => {
  const { root, put } = fixture(t, registry(phaseName).replaceAll('\n', '\r\n'));
  put('README.md', '[Gate](docs/planned-phases/INDEX.md#phase-01--gate)\r\n');
  assert.equal((await interaction(root, ['yes'])).status, 0);
  assert.equal(readFileSync(join(root, registryPath), 'utf8'), registry().replaceAll('\n', '\r\n'));
});

test('moving a phase and renaming its section changes only registry mappings', (t) => {
  const { root, put } = fixture(t);
  const before = readFileSync(join(root, 'README.md'), 'utf8');
  renameSync(join(root, `docs/complete/${phaseName}`), join(root, 'docs/complete/phase-91-renamed.md'));
  put('docs/complete/phase-91-renamed.md', phaseText.replace('## Gate', '## Renamed gate'));
  put(registryPath, registry('../complete/phase-91-renamed.md', 'renamed-gate'));
  assert.equal(messages(checkPlanLinks(root)), '');
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), before);
});

test('reports duplicates, unindexed phases, invalid IDs, fragments and direct links', (t) => {
  const { root, put } = fixture(t);
  put(registryPath, registry() + registry().replace('# Registry\n\n', '') +
    '\n## Bad ID!\n\nRetired: no successor.\n');
  put('docs/planned-phases/phase-02-unindexed.md', '# Other\n');
  put('README.md', `[Direct](docs/complete/${phaseName}#missing)\n[Missing](docs/planned-phases/INDEX.md#unknown)\n`);
  const checked = checkPlanLinks(root);
  const errors = messages(checked);
  for (const expected of ['Duplicate permanent ID', 'Duplicate phase-file mapping', 'Invalid permanent ID',
    'no registry entry', 'Use a stable', 'Missing fragment']) assert.ok(errors.includes(expected), errors);
  assert.equal(checked.issues.find((issue) => issue.file === 'README.md').line, 1);
});

test('invalid section mappings, missing local docs/assets and wrong status are reported', (t) => {
  const { root, put } = fixture(t, registry('../complete/phase-01-example.md', 'missing'));
  put('docs/complete/phase-01-example.md', phaseText + '[Missing](../missing.md)\n![Missing](../planned-phases/assets/missing.svg)\n');
  assert.match(messages(checkPlanLinks(root)), /missing fragment/);
  assert.match(messages(checkPlanLinks(root)), /Missing link target/);
  put(registryPath, registry().replace('Status: complete', 'Status: planned').replace('(#phase-01)', '(#unknown)'));
  assert.match(messages(checkPlanLinks(root)), /complete Status/);
  assert.match(messages(checkPlanLinks(root)), /unknown phase/);
});

test('autofix is offered first, updates only canonical path, and succeeds after revalidation', async (t) => {
  const stale = '%5BCOMPLETE%5D%20phase-01-example.md';
  const { root } = fixture(t, registry(stale));
  const before = readFileSync(join(root, 'README.md'), 'utf8');
  assert.equal(checkPlanLinks(root).repairs.length, 1);
  const result = await interaction(root, ['yes']);
  assert.equal(result.status, 0);
  assert.equal(result.prompts.length, 1);
  assert.match(result.prompts[0], /Autofix/);
  assert.equal(readFileSync(join(root, registryPath), 'utf8'), registry());
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), before);
});

test('legacy direct section links repair to existing permanent section IDs', async (t) => {
  const { root, put } = fixture(t);
  put('README.md', '[Same label](docs/planned-phases/%5BCOMPLETE%5D%20phase-01-example.md#gate)\n');
  const result = await interaction(root, ['y']);
  assert.equal(result.status, 0);
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'),
    '[Same label](docs/planned-phases/INDEX.md#phase-01--gate)\n');
});

test('completed-file recovery works from a different stale docs directory', async (t) => {
  const { root } = fixture(t, registry('../old-plans/phase-01-example.md'));
  assert.equal((await interaction(root, ['yes'])).status, 0);
  assert.equal(readFileSync(join(root, registryPath), 'utf8'), registry());
});

test('refusing autofix precedes override prompt; either override choice leaves sources untouched', async (t) => {
  const { root } = fixture(t, registry(phaseName));
  for (const [answer, expected] of [['yes', 0], ['no', 1]]) {
    const result = await interaction(root, ['no', answer]);
    assert.equal(result.status, expected);
    assert.equal(result.prompts.length, 2);
    assert.match(result.prompts[0], /Autofix/);
    assert.match(result.prompts[1], /Proceed/);
    assert.equal(readFileSync(join(root, registryPath), 'utf8'), registry(phaseName));
  }
  assert.equal((await interaction(root, [''])).prompts.length, 1);
});

test('accepted repair with remaining errors stops without an override', async (t) => {
  const { root, put } = fixture(t, registry(phaseName));
  put('README.md', '[Missing](docs/planned-phases/INDEX.md#unknown)\n');
  const result = await interaction(root, ['yes']);
  assert.equal(result.status, 1);
  assert.equal(result.prompts.length, 1);
  assert.ok(result.logs.some((line) => line.includes('without an override')));
});

test('no exact safe completed match goes directly to failure prompt; no guessing by number', async (t) => {
  const { root } = fixture(t, registry('phase-01-other-title.md'));
  const checked = checkPlanLinks(root);
  assert.equal(checked.repairs.length, 0);
  const result = await interaction(root, ['no']);
  assert.equal(result.status, 1);
  assert.equal(result.prompts.length, 1);
  assert.match(result.prompts[0], /Proceed/);
});

test('bad fragments or unknown canonical section IDs are not autofixed', (t) => {
  const { root, put } = fixture(t);
  put('README.md', `[Broken](docs/planned-phases/${phaseName}#missing)\n`);
  assert.equal(checkPlanLinks(root).repairs.length, 0);
  put(registryPath, registry().split('## phase-01--gate')[0]);
  put('README.md', `[Unknown section](docs/planned-phases/${phaseName}#gate)\n`);
  assert.equal(checkPlanLinks(root).repairs.length, 0);
});

test('duplicate file mappings or section identities never produce guessed repairs', (t) => {
  const { root, put } = fixture(t);
  put(registryPath, registry(phaseName) + `\n## phase-02\n\nStatus: complete\nFile: [Other](${phaseName})\n`);
  assert.equal(checkPlanLinks(root).repairs.length, 0);
  put(registryPath, registry() + '\n## alternate-gate\n\nPhase: [phase-01](#phase-01)\nFragment: `gate`\n');
  put('README.md', `[Ambiguous](docs/planned-phases/${phaseName}#gate)\n`);
  assert.equal(checkPlanLinks(root).repairs.length, 0);
});

test('noninteractive failures never prompt or mutate; clean runs never prompt', async (t) => {
  const { root, put } = fixture(t, registry(phaseName));
  const result = await interaction(root, [], false);
  assert.equal(result.status, 1);
  assert.equal(result.prompts.length, 0);
  assert.equal(readFileSync(join(root, registryPath), 'utf8'), registry(phaseName));
  put(registryPath, registry());
  assert.equal((await interaction(root, [])).status, 0);
});

test('repairs reject intervening source changes and malformed registry errors never prompt', async (t) => {
  const { root, put } = fixture(t, registry(phaseName));
  const checked = checkPlanLinks(root);
  put(registryPath, registry(phaseName) + '\nChanged.\n');
  assert.throws(() => applyRepairs(checked), /File changed/);
  put(registryPath, registry('%FF.md'));
  await assert.rejects(() => interaction(root, []), URIError);
});

test('archives and unrelated pre-plan IDs are not phase mappings', (t) => {
  const { root, put } = fixture(t);
  put('docs/archive/old.md', '[Historical](missing.md)\n');
  put('docs/unplanned-phases/pre-plan/phase-02-future.md', '# Future\n');
  put('README.md', '[Future](docs/unplanned-phases/pre-plan/phase-02-future.md)\n');
  assert.equal(messages(checkPlanLinks(root)), '');
});

test('deploy CLI fails closed with piped affirmative input and reports checker errors distinctly', (t) => {
  const { root, put } = fixture(t, registry(phaseName));
  put('scripts/check-plan-links.mjs', '');
  const script = join(root, 'scripts/check-plan-links.mjs');
  copyFileSync(new URL('./check-plan-links.mjs', import.meta.url), script);
  const run = () => spawnSync(process.execPath, [script, '--deploy'], { encoding: 'utf8', input: 'yes\nyes\n' });
  let result = run();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /noninteractive builds stop/);
  assert.doesNotMatch(result.stdout, /Autofix these|Proceed with/);
  assert.equal(readFileSync(join(root, registryPath), 'utf8'), registry(phaseName));
  put(registryPath, registry('%FF.md'));
  result = run();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Plan link checker error/);
  assert.doesNotMatch(result.stdout, /Autofix these|Proceed with/);
  put(registryPath, registry());
  result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /links passed/);
});
