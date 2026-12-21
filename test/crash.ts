import { appendFileSync } from 'node:fs';
import { execute } from '../src/workflow.ts';
const result = await execute('checkpoint.json', 'probe', {
  async triage() { appendFileSync('events', 'T'); return 'ready'; },
  async repair() {
    if (process.argv.includes('crash')) process.exit(42);
    appendFileSync('events', 'R'); return 'candidate';
  },
  async verify() { appendFileSync('events', 'V'); return 'verified'; }
});
if (result.status !== 'succeeded') throw Error(JSON.stringify(result.steps));
