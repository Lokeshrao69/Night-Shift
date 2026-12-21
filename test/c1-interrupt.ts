import fs from 'node:fs';
import { basename } from 'node:path';
import { registerHooks, syncBuiltinESMExports } from 'node:module';

// Test process only. Redirect before the production CLI loads any worker code.
const fault = process.argv[2];
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  rename(from, to);
  const name = basename(String(to));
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
await import('../src/c1.ts');
