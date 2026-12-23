import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { ref } from './c1-state.ts';
import { branchFor } from './c2-gate.ts';
import { githubUrl, valid, type Read, type Repo } from './c2-read.ts';

export type Provider = { read: Read; push(): Promise<void>; open(): Promise<void> };
export type Connect = (repo: Repo, sample: string, head: string) => Provider;
export class DraftUnavailable extends Error {}

export function payload(head: string) {
  valid(/^[a-f0-9]{40}$/.test(head));
  return { title: 'ORD-001: Correct repeated orders across batches',
    body: 'Controlled ORD-001 incident. The regression failed on main and passed on the repair in independent local checks. Remote CI and Sonar verification pending.',
    head: branchFor({ head, base: '' }), base: 'main', draft: true };
}

const git = 'C:\\Program Files\\Git\\cmd\\git.exe';
const gh = 'C:\\Program Files\\GitHub CLI\\gh.exe';
function execute(file: string, cwd: string, args: string[], input?: string): Promise<string> {
  const { SystemRoot, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, TMP } = process.env;
  const env = { SystemRoot, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, TMP,
    PATH: 'C:\\Program Files\\Git\\cmd;C:\\Windows\\System32;C:\\Windows',
    GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL', GIT_NO_REPLACE_OBJECTS: '1',
    GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ALLOW_PROTOCOL: 'https' };
  return new Promise((accept, reject) => {
    const child = execFile(file, args, { cwd, env, shell: false, windowsHide: true,
      timeout: 30000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (error, out, err) => {
      if (!error) return accept(out);
      if (input && /draft pull requests? (?:are |is )?not (?:supported|available|enabled)/i.test(err + out)) {
        return reject(new DraftUnavailable());
      }
      reject(Error('provider unavailable'));
    });
    child.stdin?.on('error', () => reject(Error('input failed'))).end(input);
  });
}

export const connect: Connect = (repo, sample, head) => {
  valid(process.platform === 'win32');
  const body = payload(head);
  const root = `/repos/${repo.name}`;
  const api = (method: 'GET' | 'POST', endpoint: string, input?: string) =>
    execute(gh, resolve('.'), ['api', '--hostname', 'github.com', '--method', method,
      ...(input ? ['--input', '-'] : []), endpoint], input);
  return {
    async read(path) {
      const workflow = `${root}/actions/workflows/${repo.workflowId}`;
      if (path === workflow) return JSON.parse(await api('GET', workflow));
      const url = githubUrl(repo, path);
      return JSON.parse(await api('GET', url.pathname + url.search));
    },
    async push() {
      const run = (...args: string[]) => execute(git, sample, args);
      // No includes, URL aliases, credential overrides, push options or remote-specific helpers.
      const keys = await run('config', '--local', '--no-includes', '--name-only', '--null', '--list');
      valid(keys.endsWith('\0') && keys.slice(0, -1).split('\0').every(key =>
        /^core\.(autocrlf|repositoryformatversion|filemode|bare|logallrefupdates|symlinks|ignorecase|precomposeunicode)$/.test(key)));
      valid((await run('rev-parse', '--verify', ref)).trim() === head);
      const dest = `refs/heads/${body.head}`;
      // Use the resolved object, not a movable source name, for the actual transfer.
      await run('-c', 'credential.helper=manager', '-c', 'http.followRedirects=false', '-c', 'core.hooksPath=NUL',
        'push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', `--force-with-lease=${dest}:`,
        `https://github.com/${repo.name}.git`, `${head}:${dest}`);
    },
    async open() {
      await api('POST', `${root}/pulls`, JSON.stringify(body));
    }
  };
};
