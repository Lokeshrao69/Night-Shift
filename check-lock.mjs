import { readFileSync } from 'node:fs';
const text = readFileSync('package-lock.json', 'utf8');
const lock = JSON.parse(text);
if (/@omega\//i.test(decodeURIComponent(JSON.stringify(lock)))) throw Error('Forbidden Omega scope');
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path) continue;
  if (!pkg.integrity || !pkg.resolved?.startsWith('https://registry.npmjs.org/')) throw Error(`Unexpected dependency: ${path}`);
  console.log(path, pkg.version);
}
