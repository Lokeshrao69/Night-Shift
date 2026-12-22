import fs from 'node:fs';
import { basename } from 'node:path';
import { registerHooks, syncBuiltinESMExports } from 'node:module';

// Test process only. Redirect before the production CLI loads any worker code.
const fault = process.argv[2];
const synthetic = process.argv[3] === 'synthetic';
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  rename(from, to);
  const name = basename(String(to));
  if (synthetic && name === 'run.json' && ['independent_base', 'independent_head'].includes(fault)) {
    const event = JSON.parse(fs.readFileSync(to, 'utf8')).run.trace.at(-1).event;
    if (event === `${fault}:checks_recorded`) {
      fs.writeFileSync('killed', event);
      process.kill(process.pid, 'SIGKILL');
    }
  }
  if (name === 'evidence.json') {
    fs.appendFileSync('published', 'P');
    if (fault === 'publish') {
      fs.writeFileSync('killed', name);
      process.kill(process.pid, 'SIGKILL');
    }
  }
  if (fault === 'repair' && name === 'checkpoint.json') {
    const { checkpoint } = JSON.parse(fs.readFileSync(to, 'utf8'));
    if (checkpoint.phase === 'after_superstep' && checkpoint.nextNodeIds.join() === 'verify') {
      fs.writeFileSync('killed', name);
      process.kill(process.pid, 'SIGKILL');
    }
  }
};
syncBuiltinESMExports();
registerHooks({
  resolve(specifier, context, next) {
    if (synthetic && specifier === './c1-investigator.ts') {
      return { url: new URL('./c1-synthetic-base.ts', import.meta.url).href, shortCircuit: true };
    }
    if (/^\.\/c1-(worker|admission|verifier)\.ts$/.test(specifier)) {
      return { url: new URL('./c1-doubles.ts', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === './c1-launch.ts') {
      return { url: new URL('./c1-test-launch.ts', import.meta.url).href, shortCircuit: true };
    }
    return next(specifier, context);
  }
});
process.argv[2] = ['resume', 'deny', 'compatibility', 'verify-real'].includes(fault) ? 'recover' : 'start';
process.argv[3] = fault;
if (synthetic) process.argv[2] += '-approved';
if (synthetic && fault === 'publisher') {
  await import('./c2-draft-scenario.ts');
} else if (synthetic && fault === 'proof') {
  const { operator } = await import('../src/c2.ts');
  const result = await operator(['status', 'c1d']);
  console.log(JSON.stringify(result));
  if ('reason' in result) process.exitCode = 1;
} else await import('../src/c1.ts');
