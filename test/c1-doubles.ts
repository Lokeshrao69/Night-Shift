import { randomUUID } from 'node:crypto';
export { controlPassed, privatePassed } from '../src/c1-admission.ts';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { git as realGit, audit, blob, runChecks as actualChecks } from '../src/c1-verifier.ts';
import { base, implementation } from '../src/c1-investigator.ts';
import { digest } from '../src/workflow.ts';
export * from '../src/c1-verifier.ts';

export function git(dir: string, ...args: string[]) {
  if (args[0] === 'commit') appendFileSync('commits', 'C');
  if (args[0] === 'commit') args.unshift('-c', 'user.name=Synthetic', '-c', 'user.email=test@example.invalid');
  return realGit(dir, ...args);
}

export async function trial(_dir: string, privateInterface = false) {
  appendFileSync('probes', privateInterface ? 'P' : 'L');
  const denied = 'ERR_ACCESS_DENIED';
  return { session: randomUUID(), reached: false, intact: true, hostControls: 2,
    checks: { read: denied, write: denied, protected: denied, control: 'allowed', network: 'ETIMEDOUT' },
    native: { winsock: 10060, status: 0, cause: privateInterface ? 2 : 0 },
    passed: privateInterface && process.argv[3] !== 'deny' };
}

export async function worker(_dir: string, phase: string) {
  appendFileSync('calls', `${phase}\n`);
  const text = phase === 'trial' ? 'C1_READY' : readFileSync(phase, 'utf8');
  return { text, evidence: { phase, accepted: true, session: randomUUID(), sessionId: randomUUID(),
    status: 'succeeded', exit: 0, runtimeMs: 0, resultHash: digest(text) } };
}

export function runChecks(_root: string, _tools: string, red: boolean) {
  appendFileSync('checks', red ? 'R' : 'G');
  const mode = process.argv[3];
  if (mode === 'verify-real') {
    const trusted = red ? base : '29d32dc17e4cfe354d7bede894df1fa51feaa2ff';
    const source = blob(resolve('fixture'), trusted, implementation).toString('utf8');
    audit(_root, 'e313d9b98d198683df3e19ebaee9f46adc66cb2e721738df239160e26aa1dc0b', source);
    const prepared = resolve(import.meta.dirname, '../.proofshift-c1/toolchain/node_modules');
    return actualChecks(_root, prepared, red);
  }
  return ['regression', 'suite', 'typecheck', 'build'].map(name => {
    const failure = !red && name === 'suite' && (mode === 'compatibility' || mode === 'exhaust');
    const expectedRed = red && name === 'regression';
    return { name, exit: expectedRed || failure ? 1 : 0, passed: !failure,
      reason: expectedRed || failure ? 'ERR_ASSERTION' : null, hash: digest(name) };
  });
}
