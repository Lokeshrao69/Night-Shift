import fs from 'node:fs';
import { basename } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

// Instrument the actual filesystem boundary only in this disposable child.
const [, , fault, time] = process.argv;
const rename = fs.renameSync;
const remove = fs.rmSync;
function stop(point: string) {
  if (fault !== point) return;
  fs.writeFileSync('killed', point);
  process.kill(process.pid, 'SIGKILL');
}
fs.renameSync = (from, to) => {
  rename(from, to);
  const name = basename(String(to));
  if (['candidate.json', 'verification.json', 'report.json'].includes(name)) {
    fs.appendFileSync('writes', `${name}\n`);
    stop(name);
  }
};
fs.rmSync = (path, options) => {
  remove(path, options);
  if (basename(String(path)) === 'checkpoint.json') stop('cleanup');
};
syncBuiltinESMExports();
const { tick } = await import('../src/service.ts');
console.log(await tick(time));
