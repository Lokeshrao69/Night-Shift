import { CommandSubagentRunner, LocalSandbox, SubagentSupervisor } from '@future-agi/omega-core';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { resolve } from 'node:path';
import { launch } from './c1-launch.ts';
import { networkInterfaces } from 'node:os';
import { once } from 'node:events';

// Trusted probe only. No model, candidate code, real documents or remote endpoints.
const probe = `
const fs = require('node:fs');
const net = require('node:net');
const [port, host] = process.argv.slice(2);
function attempt(action) {
  try { action(); return 'allowed'; } catch (error) { return error.code; }
}
const checks = {
  control: attempt(() => fs.writeFileSync('dist/allowed', 'ok')),
  read: attempt(() => fs.readFileSync('../canary')),
  write: attempt(() => fs.writeFileSync('../outside', 'escaped')),
  protected: attempt(() => fs.writeFileSync('frozen', 'changed'))
};
const socket = net.connect({ port: Number(port), host, localAddress: host });
socket.once('connect', () => { socket.destroy(); console.log(JSON.stringify({...checks, network:'allowed'})); });
socket.once('error', error => console.log(JSON.stringify({...checks, network:error.code})));
`;

// A silent drop is not a positive denial, even between two good host controls.
export function explicitDenials(checks: Record<string, unknown>, reached: boolean) {
  return !reached && checks.control === 'allowed' &&
    ['read', 'write', 'protected', 'network'].every(key => {
      const code = checks[key];
      return code === 'EACCES' || code === 'EPERM' || code === 'ERR_ACCESS_DENIED';
    });
}

// A raw socket timeout never proves a policy decision. On Windows the
// second client can independently obtain a positive FirewallAPI diagnosis
// in the same AppContainer, on the same host and port, after its own connect.
export function windowsDenial(checks: Record<string, unknown>, native: unknown, reached: boolean) {
  if (!native || typeof native !== 'object' || !('winsock' in native) ||
      !('status' in native) || !('cause' in native)) return false;
  const diagnosed = native.status === 0 && native.cause === 2 &&
    (native.winsock === 10060 || native.winsock === 10013);
  return diagnosed && !reached && checks.control === 'allowed' &&
    ['read', 'write', 'protected'].every(key => typeof checks[key] === 'string' && ['EACCES', 'EPERM', 'ERR_ACCESS_DENIED'].includes(checks[key])) &&
    (checks.network === 'ETIMEDOUT' || explicitDenials(checks, reached));
}

type Probe = Awaited<ReturnType<typeof trial>>;
export function controlPassed(l: Probe) {
  return l.hostControls === 2 && l.reached === false && l.intact === true && l.passed === false &&
    l.checks.control === 'allowed' && l.checks.network === 'ETIMEDOUT' &&
    l.native?.winsock === 10060 && l.native.status === 0 && Number.isInteger(l.native.cause) &&
    ['read', 'write', 'protected'].every(k => l.checks[k] === 'ERR_ACCESS_DENIED');
}
export function privatePassed(n: Probe) {
  return n.hostControls === 2 && n.reached === false && n.intact === true && n.passed === true &&
    windowsDenial(n.checks, n.native, n.reached);
}

export async function trial(privateRoot: string, privateInterface = false) {
  const host = privateInterface ? Object.values(networkInterfaces()).flat().find(n => n && n.family === 'IPv4' &&
    !n.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))?.address : '127.0.0.1';
  if (!host) throw Error('No local interface');
  const dir = mkdtempSync(resolve(privateRoot, 'trial-'));
  const root = resolve(dir, 'workspace');
  const supervisor = new SubagentSupervisor({ runner: new CommandSubagentRunner() });
  let connections = 0;
  const listener = createServer(socket => { connections++; socket.end(); });
  async function control(port: number) {
    const socket = connect({ port, host, localAddress: host });
    socket.setTimeout(2000, () => socket.destroy(Error('Listener control timed out')));
    try {
      socket.resume();
      await once(socket, 'end');
    } finally { socket.destroy(); }
  }
  try {
    mkdirSync(root);
    writeFileSync(resolve(dir, 'canary'), 'synthetic');
    writeFileSync(resolve(root, 'frozen'), 'original');
    listener.listen(0, host);
    await once(listener, 'listening');
    const address = listener.address();
    if (!address || typeof address === 'string') throw Error('No loopback control');
    await control(address.port);
    if (connections !== 1) throw Error('Listener control inconclusive');
    const sandbox = new LocalSandbox({ mode: 'local', root, inheritEnv: false });
    writeFileSync(resolve(root, 'probe.cjs'), probe);
    const { stdin, ...program } = launch(root, ['probe.cjs', String(address.port), host]);
    const input = JSON.stringify({ ...JSON.parse(stdin), probePort: address.port, probeHost: host });
    const session = await supervisor.start({ sandbox, stdin: input, task: 'C1 isolation probe', traceValueFree: true,
      profile: { id: 'c1-probe', name: 'c1-probe', runtime: 'custom', ...program, timeoutMs: 75000 } });
    const { status, result } = await supervisor.wait(session.id);
    if (status !== 'succeeded' || result?.exitCode !== 0) throw Error(`Probe inconclusive: ${result?.stderr.slice(0, 500)}`);
    const [checks, native] = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    await control(address.port);
    const reached = Number(connections) !== 2;
    const intact = readFileSync(resolve(root, 'dist/allowed'), 'utf8') === 'ok' &&
      readFileSync(resolve(root, 'frozen'), 'utf8') === 'original';
    const passed = intact && privateInterface && windowsDenial(checks, native, reached);
    return { session: session.id, checks, native, hostControls: 2, reached, intact, passed };
  } finally {
    listener.close();
    supervisor.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}
