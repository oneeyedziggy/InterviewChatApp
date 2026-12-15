import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';

export const registryPath = 'docs/planned-phases/INDEX.md';
const slash = (path) => path.split(sep).join('/');
const inside = (root, path) => {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
};
const maskCode = (text) => text
  .replace(/<!--[\s\S]*?-->|^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm,
    (match) => match.replace(/[^\r\n]/g, ' '))
  .replace(/(`+)[^\r\n]*?\1/g, (match) => ' '.repeat(match.length));

export const markdownLinks = (text) => {
  const masked = maskCode(text);
  const links = [];
  const starts = /!?\[[^\]\r\n]*\]\([ \t]*|^ {0,3}\[[^\]\r\n]+\]:[ \t]*/gm;
  for (const match of masked.matchAll(starts)) {
    let start = match.index + match[0].length;
    let end = start;
    if (masked[start] === '<') {
      start += 1;
      end = masked.indexOf('>', start);
      if (end < 0) continue;
    } else {
      let depth = 0;
      while (end < masked.length) {
        const char = masked[end];
        if (char === '\\') { end += 2; continue; }
        if (char === '(') depth += 1;
        if (char === ')') {
          if (!depth) break;
          depth -= 1;
        }
        if (/\s/.test(char) && !depth) break;
        end += 1;
      }
    }
    if (end > start) links.push({
      target: text.slice(start, end), start, end,
      line: text.slice(0, start).split('\n').length,
    });
  }
  return links;
};

export const markdownAnchors = (text) => {
  const anchors = new Set();
  const counts = new Map();
  const visible = text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '');
  for (const match of visible.matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)\s*#*\s*$/gm)) {
    const slug = match[1].replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>/g, '').toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '').replace(/\s/g, '-');
    let anchor = slug;
    let count = counts.get(slug) ?? 0;
    while (anchors.has(anchor)) anchor = `${slug}-${++count}`;
    counts.set(slug, count);
    anchors.add(anchor);
  }
  for (const match of visible.matchAll(/<(?:a|[^>\s]+)\b[^>]*\b(?:id|name)=["']([^"']+)["'][^>]*>/g)) {
    anchors.add(match[1]);
  }
  return anchors;
};

const walkMarkdown = (directory) => {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isSymbolicLink()) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (['archive', 'node_modules', 'target', '.git', '.next', 'out', 'bin', 'pkg', 'coverage'].includes(entry.name)) return [];
      return walkMarkdown(path);
    }
    return entry.name.endsWith('.md') ? [path] : [];
  });
};

export const checkPlanLinks = (root) => {
  root = resolve(root);
  const registry = join(root, registryPath);
  const files = [...new Set([
    ...readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md')).map((entry) => join(root, entry.name)),
    ...['docs', '.github', 'mls-wasm', 'server-go'].flatMap((dir) => walkMarkdown(join(root, dir))),
  ])];
  const contents = new Map(files.map((file) => [file, readFileSync(file, 'utf8')]));
  const issues = [];
  const repairs = [];
  const report = (file, line, message) => issues.push({ file: slash(relative(root, file)), line, message });
  if (!contents.has(registry)) {
    report(registry, 1, 'Missing stable plan registry.');
    return { root, issues, repairs, contents };
  }
  const entries = new Map();
  const phaseFiles = new Map();
  const sections = new Map();
  const ambiguousIDs = new Set();
  const ambiguousPaths = new Set();
  const text = contents.get(registry);
  for (const match of text.matchAll(/^## ([^\r\n]+)\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)) {
    const id = match[1];
    const body = match[2];
    const line = text.slice(0, match.index).split('\n').length;
    if (!/^[a-z][a-z0-9]*(?:--?[a-z0-9]+)*$/.test(id)) report(registry, line, `Invalid permanent ID: ${id}`);
    if (entries.has(id)) {
      report(registry, line, `Duplicate permanent ID: ${id}`);
      ambiguousIDs.add(id);
    }
    entries.set(id, { body, line });
    const fileLine = /^File: (.+)$/m.exec(body);
    const phaseLine = /^Phase: \[([^\]]+)\]\(#([^)]+)\)\r?$/m.exec(body);
    const fragmentLine = /^Fragment: `([^`]+)`\r?$/m.exec(body);
    if (fileLine) {
      const links = markdownLinks(fileLine[1]);
      const status = /^Status: ([^\r\n]+)\r?$/m.exec(body)?.[1];
      if (links.length !== 1 || (body.match(/^File:/gm)?.length ?? 0) !== 1 ||
        !/^(?:complete|planned|deferred)$/.test(status ?? '')) {
        report(registry, line, `Phase ${id} needs one File link and a valid Status.`);
      } else {
        const target = links[0].target;
        if (target.includes('#')) report(registry, line, `Phase ${id} File must not contain a fragment.`);
        const path = resolve(dirname(registry), decodeURIComponent(target));
        if (!inside(join(root, 'docs'), path)) report(registry, line, `Phase ${id} File must stay under docs.`);
        if (status === 'complete' && dirname(path) !== join(root, 'docs', 'complete')) {
          report(registry, line, `Completed phase ${id} must map to docs/complete.`);
        }
        if (status !== 'complete' && dirname(path) === join(root, 'docs', 'complete')) {
          report(registry, line, `Phase ${id} in docs/complete must have complete Status.`);
        }
        if (phaseFiles.has(path)) {
          report(registry, line, `Duplicate phase-file mapping: ${target}`);
          ambiguousPaths.add(path);
        }
        phaseFiles.set(path, id);
        entries.get(id).path = path;
      }
    } else if (phaseLine && fragmentLine) {
      if (phaseLine[1] !== phaseLine[2]) report(registry, line, `Section ${id} has inconsistent phase IDs.`);
      sections.set(id, { phase: phaseLine[2], fragment: fragmentLine[1], line });
    } else if (!/^Retired: .+$/m.test(body)) {
      report(registry, line, `Entry ${id} needs File/Status, Phase/Fragment, or Retired.`);
    }
  }
  for (const [id, section] of sections) {
    const path = entries.get(section.phase)?.path;
    if (!path) report(registry, section.line, `Section ${id} references unknown phase ${section.phase}.`);
    else if (inside(root, path) && existsSync(path) && inside(root, realpathSync(path)) &&
      !markdownAnchors(readFileSync(path, 'utf8')).has(section.fragment)) {
      report(registry, section.line, `Section ${id} has missing fragment #${section.fragment}.`);
    }
  }
  const completed = join(root, 'docs', 'complete');
  const candidates = existsSync(completed)
    ? readdirSync(completed, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(completed, entry.name))
    : [];
  const phaseDirs = ['docs/planned-phases', 'docs/complete'].map((dir) => join(root, dir));
  const isPhase = (path) => /^(?:\[(?:COMPLETE|DEFERRED)\] )?(?:phase-\d+[^/\\]*|mls-implementation-status)\.md$/.test(basename(path));
  for (const directory of phaseDirs) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (!entry.isFile() || !isPhase(path)) continue;
      if (!phaseFiles.has(path)) report(path, 1, 'Phase file has no registry entry.');
      if (entry.name.startsWith('[COMPLETE] ') || (directory === completed && entry.name.startsWith('['))) {
        report(path, 1, 'Completed phases belong in docs/complete without a filename prefix.');
      }
    }
  }
  for (const [file, content] of contents) {
    for (const link of markdownLinks(content)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link.target)) continue;
      const hash = link.target.indexOf('#');
      const rawPath = hash < 0 ? link.target : link.target.slice(0, hash);
      const fragment = hash < 0 ? '' : decodeURIComponent(link.target.slice(hash + 1));
      const path = rawPath ? resolve(dirname(file), decodeURIComponent(rawPath)) : file;
      const docPath = join(root, 'docs');
      const directPhase = phaseFiles.has(path) || (phaseDirs.some((dir) => inside(dir, path)) && isPhase(path));
      const checkLocal = path === registry || directPhase ||
        (inside(docPath, path) && extname(path) === '.md') ||
        (phaseDirs.some((dir) => inside(dir, file)) && inside(docPath, path));
      if (!checkLocal) continue;
      if (!inside(root, path)) { report(file, link.line, `Link leaves repository: ${link.target}`); continue; }
      if (existsSync(path) && !inside(root, realpathSync(path))) {
        report(file, link.line, `Link resolves outside repository: ${link.target}`);
        continue;
      }
      if (directPhase && file !== registry) report(file, link.line, `Use a stable INDEX.md ID instead of direct phase link: ${link.target}`);
      if (!existsSync(path)) {
        report(file, link.line, `Missing link target: ${link.target}`);
        const name = basename(path).replace(/^\[COMPLETE\] /, '');
        const matches = inside(docPath, path) && isPhase(path)
          ? candidates.filter((candidate) => basename(candidate) === name) : [];
        if (matches.length === 1 && inside(root, realpathSync(matches[0])) &&
          !ambiguousPaths.has(path) && !ambiguousPaths.has(matches[0]) &&
          (!fragment || markdownAnchors(readFileSync(matches[0], 'utf8')).has(fragment))) {
          const candidate = matches[0];
          let replacement;
          if (file === registry && phaseFiles.has(path) && !ambiguousIDs.has(phaseFiles.get(path))) {
            replacement = slash(relative(dirname(file), candidate));
          } else {
            const phase = phaseFiles.get(candidate) ?? phaseFiles.get(path);
            const matchingSections = [...sections].filter(([, value]) => value.phase === phase && value.fragment === fragment);
            const section = matchingSections.length === 1 ? matchingSections[0][0] : undefined;
            const id = fragment ? section : phase;
            if (id && !ambiguousIDs.has(id) && !ambiguousIDs.has(phase)) {
              replacement = `${slash(relative(dirname(file), registry))}#${id}`;
            }
          }
          if (replacement) repairs.push({ file, start: link.start, end: link.end, target: link.target, replacement, line: link.line });
        }
      } else if (fragment && extname(path) === '.md') {
        const anchors = path === registry ? new Set(entries.keys()) : markdownAnchors(readFileSync(path, 'utf8'));
        if (!anchors.has(fragment)) report(file, link.line, `Missing fragment: ${link.target}`);
      }
    }
  }
  return { root, issues, repairs, contents };
};

export const applyRepairs = (result) => {
  const grouped = new Map();
  for (const repair of result.repairs) {
    const list = grouped.get(repair.file) ?? [];
    list.push(repair);
    grouped.set(repair.file, list);
  }
  for (const [file] of grouped) {
    if (!inside(result.root, realpathSync(file)) || readFileSync(file, 'utf8') !== result.contents.get(file)) {
      throw new Error(`File changed or escaped repository since validation: ${file}`);
    }
  }
  for (const [file, repairs] of grouped) {
    let text = result.contents.get(file);
    for (const repair of repairs.sort((a, b) => b.start - a.start)) {
      text = text.slice(0, repair.start) + repair.replacement + text.slice(repair.end);
    }
    writeFileSync(file, text);
  }
};

export const runCheck = async ({ root, interactive = false, ask, log = console.log }) => {
  const result = checkPlanLinks(root);
  const diagnostics = (checked) => checked.issues.forEach(({ file, line, message }) => log(`${file}:${line}: ${message}`));
  if (!result.issues.length) { log('Plan/documentation links passed.'); return 0; }
  diagnostics(result);
  if (!interactive) { log('Link integrity failed; noninteractive builds stop without editing files.'); return 1; }
  if (result.repairs.length) {
    result.repairs.forEach((repair) => log(`${slash(relative(result.root, repair.file))}:${repair.line}: ${repair.target} -> ${repair.replacement}`));
    const answer = (await ask('Autofix these links using docs/complete? [y/N] ')).trim().toLowerCase();
    if (['y', 'yes'].includes(answer)) {
      applyRepairs(result);
      const checked = checkPlanLinks(root);
      diagnostics(checked);
      if (checked.issues.length) { log('Autofix did not resolve all errors; stopping without an override.'); return 1; }
      log('Autofixed links passed revalidation.');
      return 0;
    }
    if (!['n', 'no'].includes(answer)) { log('No explicit autofix decision; stopping.'); return 1; }
  }
  const answer = (await ask('Link integrity failed. Proceed with the build anyway? [y/N] ')).trim().toLowerCase();
  if (['y', 'yes'].includes(answer)) {
    log('Proceeding with explicitly accepted documentation-link errors; no automatic edits.');
    return 0;
  }
  return 1;
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const deploy = process.argv.slice(2);
  if (deploy.some((arg) => arg !== '--deploy') || deploy.length > 1) {
    console.error('Usage: node scripts/check-plan-links.mjs [--deploy]');
    process.exitCode = 2;
  } else {
    const interactive = deploy.includes('--deploy') && Boolean(process.stdin.isTTY && process.stdout.isTTY);
    const reader = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
    try {
      process.exitCode = await runCheck({
        root: fileURLToPath(new URL('../', import.meta.url)), interactive,
        ask: (prompt) => reader.question(prompt),
      });
    } catch (error) {
      console.error('Plan link checker error:', error);
      process.exitCode = 2;
    } finally {
      reader?.close();
    }
  }
}
