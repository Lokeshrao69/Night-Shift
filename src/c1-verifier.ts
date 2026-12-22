import { execFileSync, spawnSync } from 'node:child_process';
import { launch } from './c1-launch.ts';
import { cpSync, mkdtempSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { base, implementation, regression } from './c1-investigator.ts';
import { digest } from './workflow.ts';

const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
  GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file' };
export function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
    cwd, env: args[0] === 'commit' ? { ...env, GIT_CONFIG_GLOBAL: undefined, USERPROFILE: process.env.USERPROFILE,
      HOME: process.env.USERPROFILE } : env, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe']
  }).trimEnd();
}
export function blob(repo: string, sha: string, path: string) {
  return execFileSync('git', ['cat-file', 'blob', `${sha}:${path}`], { cwd: repo, env, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
}
export function checkout(root: string, name: string, sha = base) {
  const dest = resolve(root, name);
  git(root, 'worktree', 'add', '--detach', dest, sha);
  if (git(dest, 'rev-parse', 'HEAD') !== sha) throw Error('Wrong checkout');
  return dest;
}
export function read(root: string, file: string) { return readFileSync(resolve(root, file), 'utf8'); }

// Walk even ignored entries. The worktree pointer is host-owned, not worker input.
export function audit(root: string, frozen: string, candidate: string, revision = base) {
  const base = revision;
  const tracked = new Set(git(root, 'ls-tree', '-r', '--name-only', base).split('\n'));
  tracked.add(regression);
  function visit(prefix: string) {
    for (const entry of readdirSync(resolve(root, prefix), { withFileTypes: true })) {
      const file = prefix + entry.name;
      const stat = lstatSync(resolve(root, file));
      if (stat.isSymbolicLink()) throw Error('Link rejected');
      if (stat.isDirectory()) { visit(file + '/'); continue; }
      if (!stat.isFile() || stat.nlink !== 1) throw Error('Special file rejected');
      if (file === '.git') continue;
      if (!tracked.delete(file)) throw Error('Unexpected file');
      const content = read(root, file);
      if (file === regression ? digest(content) !== frozen : file === implementation ? content !== candidate :
          git(root, 'hash-object', '--no-filters', '--', file) !== git(root, 'rev-parse', `${base}:${file}`)) {
        throw Error('Unauthorized change');
      }
    }
  }
  visit('');
  if (tracked.size) throw Error('Missing files');
}

export function patch(source: string, expression: string) {
  if (!/^[() *+0-9\-a-z]{1,80}$/.test(expression) || /\*\*|--|\+\+/.test(expression) ||
      /[a-z]/.test(expression.replace(/\b(page|limit)\b/g, ''))) throw Error('Outside pagination policy');
  const line = /^( +: )[^;]+;$/gm;
  if (source.match(line)?.length !== 1) throw Error('Ambiguous edit');
  return source.replace(line, (_, indent) => `${indent}${expression};`);
}

export function matchRed(output: string, exit: number | null) {
  const lines = output.split(/\r?\n/).map(line => line.trim());
  return exit === 1 && lines.includes('not ok 1 - ORD-001') && lines.includes('# fail 1') &&
    lines.includes('# tests 1') && lines.includes("code: 'ERR_ASSERTION'") &&
    lines.includes("operator: 'deepStrictEqual'") &&
    /expected:\s+0: 'ORD-1004'\s+1: 'ORD-1005'\s+2: 'ORD-1006'\s+actual:\s+0: 'ORD-1003'\s+1: 'ORD-1004'\s+2: 'ORD-1005'\s+operator:/.test(output);
}

export function runChecks(root: string, prepared: string, red: boolean) {
  const tools = resolve(mkdtempSync(resolve(root, '../compiler-')), 'node_modules');
  cpSync(prepared, tools, { recursive: true });
  const test = ['--test', '--test-isolation=none', '--test-reporter=tap'];
  const compiler = [resolve(tools, 'typescript/lib/tsc.js'), '--preserveSymlinks', '--typeRoots', resolve(tools, '@types')];
  const commands = {
    regression: [...test, regression], suite: [...test, 'test/orders.test.ts'],
    typecheck: [...compiler, '--noEmit'], build: compiler
  };
  const results = [];
  for (const [name, args] of Object.entries(commands)) {
    const program = launch(root, args, tools);
    const child = spawnSync(program.command, program.args, { cwd: root, env: program.env,
      input: program.stdin, encoding: 'utf8', timeout: 45000 });
    const passed = !child.error && !child.signal && !child.stderr && (name === 'regression' && red
      ? matchRed(child.stdout, child.status) : child.status === 0 && (!args.includes('--test') ||
        child.stdout.includes(`# pass ${name === 'suite' ? 5 : 1}\n`) && child.stdout.includes('# fail 0')));
    const reason = child.stderr?.match(/\b(?:EPERM|EACCES|ERR_[A-Z_]+|Win32 \d+)\b/)?.[0] ??
      child.stdout?.match(/\b(?:TS\d+|ERR_[A-Z_]+)\b/)?.[0] ?? null;
    results.push({ name, exit: child.status, passed, reason, hash: digest(child.stdout ?? '') });
  }
  return results;
}

// Only allow a pure, direct assertion. Do not execute arbitrary generated JS.
export function validateTest(text: string) {
  const imports = /^import test from 'node:test';\s*import assert from 'node:assert\/strict';\s*import \{\s*request\s*\} from '\.\.\/src\/orders\.ts';\s*/;
  const start = /^test\('ORD-001',\s*\(\)\s*=>\s*\{\s*const result = request\('\/orders\?page=2&limit=3'\);\s*/;
  const assertion = /^assert\.deepEqual\(\s*result\.body\.items!\.map\(item => item\.id\),\s*\['ORD-1004',\s*'ORD-1005',\s*'ORD-1006'\]\s*\);\s*\}\);$/;
  if (!imports.test(text)) return false;
  const body = text.replace(imports, '');
  return start.test(body) && assertion.test(body.replace(start, ''));
}

export function installTest(root: string, text: string) {
  if (!validateTest(text)) throw Error('Test outside policy');
  writeFileSync(resolve(root, regression), text, { flag: 'wx' });
  return digest(text);
}
