import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalSandbox, SubagentSupervisor, omegaDurableTaskScheduleDueState, OmegaApp } from '@future-agi/omega-core';
import { InMemoryMemoryStore } from '@future-agi/omega-memory';
import * as sdk from '@future-agi/omega-sdk';

test('published entry points and daily boundary', () => {
  assert.ok(new InMemoryMemoryStore());
  assert.ok(Object.keys(sdk).length);
  const schedule = { taskId: 'check', scheduleId: 'night', cadence: 'daily', lastRunAt: '2026-12-19T01:00:00Z' } as const;
  assert.equal(omegaDurableTaskScheduleDueState(schedule, '2026-12-20T00:59:59Z').due, false);
  assert.equal(omegaDurableTaskScheduleDueState(schedule, '2026-12-20T01:00:00Z').due, true);
});

test('native handoff reaches only registered repair agent', async () => {
  const app = new OmegaApp({
    agents: [
      { id: 'triage', name: 'triage', instructions: 'Route', model: 'router', handoffs: ['repair'] },
      { id: 'repair', name: 'repair', instructions: 'Review', model: 'review' }
    ],
    providers: [
      { id: 'router', supports: ['text'], async generate() {
        return { content: '', toolCalls: [{ id: 'route', name: 'omega_handoff', arguments: { agent: 'repair', reason: 'timeout' } }] };
      } },
      { id: 'review', supports: ['text'], async generate() { return { content: 'reviewed' }; } }
    ]
  });
  const result = await app.run('triage', 'timeout', { maxHandoffs: 1 });
  assert.equal(result.agentId, 'repair');
  assert.equal(result.content, 'reviewed');
});

test('supervisor completes and cancels real child sessions', async () => {
  const supervisor = new SubagentSupervisor();
  const sandbox = new LocalSandbox({ mode: 'local', root: process.cwd(), inheritEnv: false });
  const start = (code: string) => supervisor.start({ sandbox, task: 'probe', traceValueFree: true,
    profile: { id: 'probe', name: 'probe', runtime: 'custom', command: process.execPath, args: ['-e', code], timeoutMs: 5000 } });
  try {
    const quick = await start('process.exitCode = 0');
    assert.equal((await supervisor.wait(quick.id)).status, 'succeeded');
    const slow = await start('setTimeout(() => {}, 30000)');
    await supervisor.cancel(slow.id);
    assert.equal((await supervisor.wait(slow.id)).status, 'cancelled');
  } finally {
    supervisor.dispose();
  }
});
