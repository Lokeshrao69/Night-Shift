import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { draftStep } from '../src/c2.ts';

// Runs only in the disposable synthetic child, against actual post-restart proof pins.
const { base, head, evidence } = JSON.parse(readFileSync('.git/proofshift-ord/proof.json', 'utf8'));
const { ciBlob } = JSON.parse(readFileSync('.git/proofshift-ord/active.json', 'utf8'));
const branch = `proofshift/ord-001-${head.slice(0, 12)}`;
const target = { name: 'example/test', id: 1, project: 'sample', organization: 'org', actionsApp: 2, sonarApp: 3,
  workflow: 'ci.yml', workflowId: 4, workflowBlob: ciBlob, job: 'verify', sonarCheck: 'Quality Gate' };
const config = { github: 'api.github.com', sonar: 'sonarcloud.io', target,
  platform: { ...target, id: 5, project: 'platform', name: 'example/platform' } };
let hasBranch = false;
let hasDraft = false;
const read = async (path: string) => {
  if (path === '/repos/example/test') return { id: 1, full_name: target.name };
  if (path.endsWith('/branches/main')) return { commit: { sha: base } };
  if (path.endsWith(`/matching-refs/heads/${branch}`)) return hasBranch ? [{ ref: `refs/heads/${branch}`, object: { sha: head } }] : [];
  if (path.includes('/pulls?state=all&')) return hasDraft ? [{ number: 7 }] : [];
  if (path.endsWith('/pulls/7')) return { number: 7, state: 'open', draft: true, merged: false,
    head: { repo: target, ref: branch, sha: head }, base: { repo: target, ref: 'main', sha: base } };
  throw Error('unexpected read');
};
const grant = { repoId: target.id, base, branch, head, evidence, operation: 'create_bot_branch' } as const;
const review = await draftStep(read, config, []);
assert.equal(review.state, 'awaiting_approval');
await assert.rejects(draftStep(read, config, [], { ...grant, branch: 'main' }));
const first = await draftStep(read, config, [], grant);
assert.equal(first.state, 'intent_recorded');
assert.equal(first.intent, review.intent);
assert.equal((await draftStep(read, config, first.journal, grant)).state, 'ambiguous');
hasBranch = true; // late visibility after a lost response
const open = { ...grant, operation: 'open_draft' } as const;
const second = await draftStep(read, config, first.journal, open);
assert.equal(second.state, 'intent_recorded');
assert.notEqual(first.intent, second.intent);
assert.equal((await draftStep(read, config, second.journal, open)).state, 'ambiguous');
hasDraft = true;
assert.equal((await draftStep(read, config, second.journal, open)).state, 'reconciled');
if (process.argv[4] === 'c3') await import('./c3-scenario.ts');
else console.log(JSON.stringify({ intents: second.journal.length }));
