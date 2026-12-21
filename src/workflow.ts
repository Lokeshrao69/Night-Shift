import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, type AgentWorkflow, type AgentWorkflowCheckpoint, type ModelProvider } from '@future-agi/omega-core';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

export function save(path: string, data: unknown) {
  writeAtomic(path, JSON.stringify(data));
}

export function writeAtomic(path: string, text: string) {
  writeFileSync(`${path}.tmp`, text, { mode: 0o600, flush: true });
  renameSync(`${path}.tmp`, path);
}

const stages = ['triage', 'repair', 'verify'] as const;
type Stage = typeof stages[number];
const graph: AgentWorkflow = {
  id: 'proofshift-v1', name: 'Incident review', entryNodeIds: ['triage'], outputNodeId: 'verify',
  nodes: stages.map(id => ({ id, kind: 'agent', config: { agentId: id } })),
  edges: [
    { id: 'admitted', source: 'triage', target: 'repair' },
    { id: 'candidate', source: 'repair', target: 'verify' }
  ]
};

export async function execute(path: string, input: string, actions: Record<Stage, () => Promise<string>>) {
  const providers: ModelProvider[] = stages.map(id => ({
    id, supports: ['text'], billing: 'free',
    async generate() { return { content: await actions[id]() }; }
  }));
  const registry = new ProviderRegistry();
  for (const provider of providers) registry.register(provider);
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ providers: registry }),
    agents: stages.map(id => ({ id, name: id, model: id, instructions: id, tools: [] })),
    onCheckpoint(checkpoint) {
      if (checkpoint.phase === 'after_superstep' && checkpoint.nextNodeIds.length > 0) {
        const snapshot = { input, checkpoint };
        save(path, { ...snapshot, checksum: digest(JSON.stringify(snapshot)) });
      }
    }
  });
  if (!existsSync(path)) return runner.run(graph, { input });
  return runner.resume(graph, { input }, { checkpoint: readCheckpoint(path, input) });
}

export function readCheckpoint(path: string, input: string): AgentWorkflowCheckpoint {
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  const { checkpoint, checksum } = saved;
  if (saved.input !== input || checksum !== digest(JSON.stringify({ input, checkpoint }))) {
    throw Error('Checkpoint does not match the pinned round');
  }
  return checkpoint;
}
