import assert from 'node:assert/strict';
import test from 'node:test';
import { operator } from '../src/c3.ts';
import { payload } from '../src/c3-provider.ts';
import { operationKey } from '../src/c2.ts';

const head = 'a'.repeat(40);
const branch = 'proofshift/ord-001-aaaaaaaaaaaa';

test('malformed C3 commands stop before provider construction', async () => {
  let connects = 0;
  const token = 'b'.repeat(64);
  for (const args of [[], ['publish'], ['preview', token], ['watch', '7'], ['publish', token, token],
    ['publish', 'secret'], ['publish', token, 'regular'], ['ready'], ['merge']]) {
    const result = await operator(args, () => { connects++; throw Error('secret'); });
    assert.equal(result.disposition, 'blocked');
    assert.doesNotMatch(JSON.stringify(result), /secret/);
  }
  assert.equal(connects, 0);
});

test('only the derived draft branch enters the fixed pull request', () => {
  const body = payload(head);
  assert.equal(body.base, 'main');
  assert.equal(body.head, branch);
  assert.equal(body.draft, true);
  assert.match(body.body, /pending/);
  assert.deepEqual(payload('a'.repeat(12) + 'c'.repeat(28)), body);
  for (const bad of ['main', head.toUpperCase(), `${head}:refs/heads/main`, '']) assert.throws(() => payload(bad));
});

test('journal identities distinguish plans, grants, full heads and local evidence', () => {
  const grant = { repoId: 7, base: 'b'.repeat(40), branch, head, evidence: 'e'.repeat(64), operation: 'open_draft' } as const;
  const key = operationKey('plan', grant);
  assert.notEqual(key, operationKey('another', grant));
  assert.notEqual(key, operationKey('plan', { ...grant, operation: 'create_bot_branch' }));
  for (const change of [{ repoId: 8 }, { base: head }, { branch: 'main' }, { head: head.slice(0, -1) + 'c' }, { evidence: 'other' }]) {
    assert.notEqual(key, operationKey('plan', { ...grant, ...change }));
  }
});
