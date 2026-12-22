import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { base as trusted } from './c1-investigator.ts';
import { git } from './c1-verifier.ts';
import { digest } from './workflow.ts';

const ci = '.github/workflows/ci.yml';
const operator = resolve('.git/proofshift-ord');
const sha = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
function requirePin(ok: unknown): asserts ok {
  if (!ok) throw Error('invalid operator pins');
}
function exact(value: unknown, keys: string[]) {
  return typeof value === 'object' && value !== null && Reflect.ownKeys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
}
function regular(path: string) {
  const info = lstatSync(path);
  requirePin(info.isFile() && info.nlink === 1);
  return path;
}
function manifest(name: string) {
  for (const path of [resolve('.git'), operator]) requirePin(lstatSync(path).isDirectory());
  return readFileSync(regular(resolve(operator, name)), 'utf8');
}

// Fixed, operator-managed Git metadata only; no CLI, environment or worktree override.
export function approval() {
  const raw = manifest('active.json');
  const p: { trusted: string; base: string; ciBlob: string; runId: string } = JSON.parse(raw);
  requirePin(exact(p, ['base', 'ciBlob', 'runId', 'trusted']) && p.trusted === trusted &&
    sha(p.base) && p.base !== trusted && sha(p.ciBlob) && typeof p.runId === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(p.runId));
  return Object.freeze({ ...p, binding: digest(raw), state: resolve(operator, `run-${p.runId}`),
    bundle: regular(resolve(operator, `${p.runId}.bundle`)) });
}
export type Approval = ReturnType<typeof approval>;
export function proofPins(p: Approval) {
  const pins = JSON.parse(manifest('proof.json'));
  requirePin(exact(pins, ['base', 'binding', 'checkpoint', 'evidence', 'head', 'run', 'runId', 'test', 'tree']) &&
    pins.runId === p.runId && pins.binding === p.binding && pins.base === p.base && sha(pins.head) && sha(pins.tree) &&
    [pins.run, pins.evidence, pins.test, pins.checkpoint].every(s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)));
  return pins;
}

export function admit(repo: string, p: Approval) {
  // No linked Git directories, external object pools or synthetic parent lists.
  requirePin(lstatSync(resolve(repo, '.git')).isDirectory() &&
    ['commondir', 'info/grafts', 'objects/info/alternates', 'objects/info/http-alternates'].every(name =>
      !existsSync(resolve(repo, '.git', name))));
  requirePin(git(repo, 'rev-parse', 'HEAD') === p.base && git(repo, 'rev-parse', '--is-shallow-repository') === 'false');
  git(repo, 'merge-base', '--is-ancestor', trusted, p.base);
  requirePin(git(repo, 'diff-tree', '--no-commit-id', '--no-renames', '-r', '--name-status', trusted, p.base) === `M\t${ci}` &&
    git(repo, 'ls-tree', p.base, '--', ci) === `100644 blob ${p.ciBlob}\t${ci}` &&
    git(repo, 'rev-parse', `${trusted}:${ci}`) !== p.ciBlob);
  // Compare sibling tree entries too: a recursive file diff would hide extra empty trees.
  for (const [prefix, child] of [['', '.github'], [':.github', 'workflows'], [':.github/workflows', 'ci.yml']]) {
    const siblings = (rev: string) => git(repo, 'ls-tree', '-z', rev + prefix).split('\0')
      .filter(row => !row.endsWith(`\t${child}`)).join('\0');
    requirePin(siblings(trusted) === siblings(p.base));
  }
}
