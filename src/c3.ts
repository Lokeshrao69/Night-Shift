import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { approval } from './c1-policy.ts';
import { safeDirectory, workspace } from './c1-state.ts';
import { draftStep, operationKey, plan } from './c2.ts';
import { gate } from './c2-gate.ts';
import { localProof, pending } from './c2-proof.ts';
import { approve, id, valid, type Read } from './c2-read.ts';
import { connect, DraftUnavailable, payload, type Connect } from './c3-provider.ts';
import { digest } from './workflow.ts';

const root = resolve('.git/proofshift-ord');
const operations = ['create_bot_branch', 'open_draft'] as const;
type Operation = typeof operations[number];
function text(path: string) {
  const stat = lstatSync(path);
  valid(stat.isFile() && stat.nlink === 1);
  const bytes = readFileSync(path);
  valid(bytes.equals(Buffer.from(bytes.toString())));
  return bytes.toString();
}
function review() {
  const proof = localProof('c1d');
  valid('runId' in proof && proof.runId && proof.format === 'c1d' && proof.disposition === pending);
  const dir = resolve('.proofshift-c2');
  safeDirectory(dir, true);
  const raw = text(resolve(dir, 'approved.json'));
  const config = approve(JSON.parse(raw));
  const repo = config.target;
  const receipt = plan(repo, proof);
  valid(text(resolve(dir, `${receipt.intent}.json`)) === JSON.stringify(receipt));
  const scope = { repoId: repo.id, base: proof.base, branch: receipt.branch, head: proof.head, evidence: proof.evidence };
  const binding = digest(JSON.stringify({ receipt, proof, config: digest(raw), pins: digest(text(resolve(root, 'proof.json'))),
    request: payload(proof.head) }));
  function entry(operation: Operation) {
    const grant = { ...scope, operation };
    const key = operationKey(receipt.intent, grant);
    return { operation, key, binding, grant: digest(JSON.stringify({ binding, key })) };
  }
  const entries = operations.map(entry);
  const journal = resolve(root, `c3-${repo.id}-${proof.head.slice(0, 12)}`);
  return { config, repo, receipt, proof, binding, scope, entries, journal, sample: workspace(approval()).repo };
}

type Review = ReturnType<typeof review>;
function append(path: string, value: unknown) {
  writeFileSync(path, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
}
function history(r: Review) {
  const dir = r.journal;
  if (!lstatSync(dir, { throwIfNoEntry: false })) return { keys: [] as string[], number: undefined };
  safeDirectory(dir, true);
  const files = new Set(readdirSync(dir));
  const keys: string[] = [];
  for (const entry of r.entries) {
    const name = `${entry.operation}.json`;
    if (!files.delete(name)) continue;
    valid(text(resolve(dir, name)) === JSON.stringify({ entry, previous: keys }));
    keys.push(entry.key);
  }
  let number: number | undefined;
  if (files.delete('observed.json')) {
    const raw = text(resolve(dir, 'observed.json'));
    number = JSON.parse(raw).number;
    valid(id(number) && raw === JSON.stringify({ binding: r.binding, keys, number }));
  }
  valid(files.size === 0 && (keys.length || number));
  return { keys, number };
}

// OS-owned lock disappears on process death. Exclusive intent creation is the
// persistent, cross-restart barrier, including death before the first send.
async function locked<T>(r: Review, work: () => Promise<T>) {
  const server = createServer(socket => socket.destroy());
  const name = `proofshift-${r.repo.id}-${r.proof.head.slice(0, 12)}`;
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : `\0${name}`, ok);
  });
  try { return await work(); }
  finally { await new Promise<void>(done => server.close(() => done())); }
}

async function run(r: Review, mode: string, grants: string[], provider: Connect) {
  const { repo, proof, receipt } = r;
  const remote = provider(repo, r.sample, proof.head);
  const path = `/repos/${repo.name}`;
  let pr: number | undefined;
  const sent = new Set<Operation>();
  async function get(endpoint: string) {
    for (let attempt = 0; ; attempt++) {
      try { return await remote.read(endpoint); }
      catch {
        if (attempt === 2) throw Error('read unavailable');
        await wait(250 * (attempt + 1));
      }
    }
  }
  const read: Read = async endpoint => {
    const data = await get(endpoint);
    if (endpoint === path) valid(data.private === true && data.default_branch === 'main' && !data.archived && !data.disabled);
    if (endpoint === `${path}/branches/main`) valid(data.name === 'main');
    if (endpoint.startsWith(`${path}/pulls?`)) {
      for (const row of data) valid(row.state === 'open' && row.draft === true && row.head.sha === proof.head &&
        row.base.sha === proof.base && row.head.repo.id === repo.id && row.base.repo.id === repo.id &&
        row.head.ref === receipt.branch && row.base.ref === 'main');
    }
    if (endpoint.startsWith(`${path}/pulls/`)) {
      valid(id(data.number) && (!pr || pr === data.number));
      pr = data.number;
    }
    return data;
  };
  function record(name: string, value: unknown) {
    if (!lstatSync(r.journal, { throwIfNoEntry: false })) mkdirSync(r.journal, { mode: 0o700 });
    safeDirectory(r.journal, true);
    append(resolve(r.journal, name), value);
  }
  async function inspect(operation?: Operation) {
    const prior = history(r);
    const { keys } = prior;
    const workflow = await read(`${path}/actions/workflows/${repo.workflowId}`);
    valid(workflow.id === repo.workflowId && workflow.state === 'active' && workflow.path === '.github/workflows/ci.yml');
    const file = await read(`${path}/contents/.github/workflows/ci.yml?ref=${proof.base}`);
    valid(file.type === 'file' && file.sha === proof.ciBlob);
    const result = await draftStep(read, r.config, keys, operation && { ...r.scope, operation });
    valid(review().binding === r.binding && JSON.stringify(history(r)) === JSON.stringify(prior));
    if (prior.number) valid(result.state === 'reconciled' && prior.number === pr);
    return result;
  }
  let unavailable = false;
  for (;;) {
    let step = await inspect();
    for (const delay of [250, 750, 1500]) {
      if (step.state !== 'ambiguous') break;
      await wait(delay);
      step = await inspect();
    }
    if (unavailable) throw new DraftUnavailable();
    valid(step.state !== 'ambiguous');
    if (mode === 'preview') return { disposition: pending, receipt, evidence: proof.evidence,
      binding: r.binding, operations: r.entries, next: step.state === 'awaiting_approval' ? step.operation : step.state };
    if (step.state === 'reconciled') {
      valid(id(pr));
      const pull = `https://github.com/${repo.name}/pull/${pr}`;
      if (mode !== 'watch') {
        if (!history(r).number) record('observed.json', { binding: r.binding, keys: step.journal, number: pr });
        return { disposition: pending, pr, pull };
      }
      const verified = await gate(read, repo, { pr }, proof);
      valid((await inspect()).state === 'reconciled');
      const evidence = { ...verified, pull, binding: r.binding };
      append(resolve(root, `c3-verified-${randomUUID()}.json`), evidence);
      return evidence;
    }
    valid(mode === 'publish' && step.state === 'awaiting_approval');
    const operation = step.operation;
    const entry = r.entries.find(e => e.operation === operation);
    if (operation === 'open_draft' && step.journal.includes(r.entries[0].key) && !grants.includes(r.entries[1].grant)) {
      return { disposition: pending, next: operation };
    }
    valid(entry && grants.includes(entry.grant) && step.intent === entry.key);
    valid(!sent.has(operation) && !sent.has('open_draft'));
    const authorized = await inspect(operation);
    valid(authorized.state === 'intent_recorded' && authorized.intent === entry.key);
    record(`${operation}.json`, { entry, previous: step.journal });
    valid(JSON.stringify(history(r).keys) === JSON.stringify(authorized.journal));
    sent.add(operation);
    try {
      if (operation === 'create_bot_branch') await remote.push();
      else await remote.open();
    } catch (error) {
      // Neither a failure nor a success response establishes remote state.
      unavailable = error instanceof DraftUnavailable;
    }
  }
}

export async function operator(args: string[], provider: Connect = connect) {
  try {
    const [mode, ...grants] = args;
    valid((mode === 'preview' || mode === 'watch') && !grants.length ||
      mode === 'publish' && grants.length >= 1 && grants.length <= 2 && new Set(grants).size === grants.length &&
      grants.every(g => /^[0-9a-f]{64}$/.test(g)));
    const r = review();
    valid(grants.every(g => r.entries.some(entry => entry.grant === g)));
    const work = () => run(r, mode, grants, provider);
    return await (mode === 'publish' ? locked(r, work) : work());
  } catch (error) {
    return { disposition: 'blocked', reason: error instanceof DraftUnavailable ? 'drafts unavailable; no fallback' :
      'invalid request, missing approval, conflict or unverified state; reconcile before proceeding' };
  }
}

if (import.meta.main) {
  const result = await operator(process.argv.slice(2));
  console.log(JSON.stringify(result));
  if ('reason' in result) process.exitCode = 1;
}
