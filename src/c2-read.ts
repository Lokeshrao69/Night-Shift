import { setTimeout as sleep } from 'node:timers/promises';

export type Repo = {
  name: string; id: number; project: string; organization: string; actionsApp: number; sonarApp: number;
  workflow: string; workflowId: number; workflowBlob: string; job: string; sonarCheck: string;
};
type Approval = { github: string; sonar: string; platform: Repo; target: Repo };
export function valid(ok: unknown): asserts ok {
  if (!ok) throw Error('blocked');
}
export const id = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
const key = (s: unknown) => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(s);
function exact(value: object, names: string[]) {
  valid(typeof value === 'object' && value !== null && Reflect.ownKeys(value).length === names.length &&
    names.every(name => Object.hasOwn(value, name)));
}
function validateScope(r: Repo) {
  valid(typeof r.name === 'string' && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i.test(r.name) &&
    key(r.organization) && key(r.project) && typeof r.workflow === 'string' && /^[\w-]+\.ya?ml$/.test(r.workflow));
}
export function approve(value: unknown): Approval {
  const config = value as Approval;
  exact(config, ['github', 'platform', 'sonar', 'target']);
  const { platform, target } = config;
  valid(config.github === 'api.github.com' && config.sonar === 'sonarcloud.io');
  for (const r of [platform, target]) {
    exact(r, ['actionsApp', 'id', 'job', 'name', 'organization', 'project', 'sonarApp', 'sonarCheck',
      'workflow', 'workflowBlob', 'workflowId']);
    validateScope(r);
    valid([r.id, r.workflowId, r.actionsApp, r.sonarApp].every(id) && r.actionsApp !== r.sonarApp &&
      typeof r.workflowBlob === 'string' && /^[a-f0-9]{40}$/.test(r.workflowBlob) && r.job !== r.sonarCheck &&
      [r.job, r.sonarCheck].every(s => typeof s === 'string' && /^[\w .()-]{1,100}$/.test(s) && s.trim()));
  }
  valid(platform.id !== target.id && platform.name.toLowerCase() !== target.name.toLowerCase() && platform.project !== target.project);
  return config;
}

export type Read = (path: string) => Promise<any>;
function numeric(segment: string) {
  valid(id(Number(segment)) && String(Number(segment)) === segment);
  return encodeURIComponent(segment);
}

function cloudUrl(repo: Repo, request: string) {
  const page = /&p=([1-9]|10)$/.exec(request);
  valid(page);
  const url = new URL('https://sonarcloud.io/api/issues/search');
  url.search = new URLSearchParams({ organization: repo.organization, componentKeys: repo.project,
    resolved: 'false', statuses: 'OPEN', ps: '100', p: page[1] }).toString();
  valid(url.protocol === 'https:' && url.origin === 'https://sonarcloud.io' && url.pathname === '/api/issues/search' &&
    request === url.pathname + url.search);
  return url;
}

// Read also serves offline fixtures. Match its exact wire grammar, but construct a fresh URL from approved fields.
export function githubUrl(repo: Repo, request: string) {
  const [owner, name] = repo.name.split('/');
  const root = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  valid(request.startsWith(root));
  const suffix = request.slice(root.length);
  function endpoint(route: string, params: Record<string, string> = {}, rawQuery?: string) {
    const url = new URL('https://api.github.com');
    url.pathname = root + route;
    url.search = new URLSearchParams(params).toString();
    valid(url.protocol === 'https:' && url.origin === 'https://api.github.com' && url.pathname === root + route &&
      suffix === route + (rawQuery ?? url.search));
    return url;
  }
  if (!suffix) return endpoint('');
  if (suffix === '/branches/main') return endpoint('/branches/main');
  const ref = /^\/git\/matching-refs\/heads\/proofshift\/(ord-001-[a-f0-9]{12})$/.exec(suffix);
  if (ref) return endpoint(`/git/matching-refs/heads/proofshift/${encodeURIComponent(ref[1])}`);
  const pull = /^\/pulls\/(\d+)$/.exec(suffix);
  if (pull) return endpoint(`/pulls/${numeric(pull[1])}`);
  const job = /^\/actions\/jobs\/(\d+)$/.exec(suffix);
  if (job) return endpoint(`/actions/jobs/${numeric(job[1])}`);
  const run = /^\/actions\/runs\/(\d+)$/.exec(suffix);
  if (run) return endpoint(`/actions/runs/${numeric(run[1])}`);
  const workflow = /\?ref=([a-f0-9]{40})$/.exec(suffix);
  if (workflow) return endpoint(`/contents/.github/workflows/${encodeURIComponent(repo.workflow)}`, { ref: workflow[1] });

  const page = /[?&]per_page=100&page=([1-9]|10)$/.exec(suffix);
  valid(page);
  const pagination = { per_page: '100', page: page[1] };
  if (suffix.startsWith('/issues?')) return endpoint('/issues', { state: 'open', ...pagination });
  if (suffix.startsWith('/actions/runs?')) return endpoint('/actions/runs', { status: 'failure', ...pagination });
  const checks = /^\/commits\/([a-f0-9]{40})\/check-runs\?/.exec(suffix);
  if (checks) return endpoint(`/commits/${encodeURIComponent(checks[1])}/check-runs`, { filter: 'all', ...pagination });
  const jobs = /^\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs\?/.exec(suffix);
  if (jobs) return endpoint(`/actions/runs/${numeric(jobs[1])}/attempts/${numeric(jobs[2])}/jobs`, pagination);
  const branch = /:(proofshift\/ord-001-[a-f0-9]{12})&/.exec(suffix);
  valid(branch);
  const head = `${owner}:${branch[1]}`;
  return endpoint('/pulls', { state: 'all', head, ...pagination }, `?state=all&head=${head}&per_page=100&page=${page[1]}`);
}

// Operator only. Bind each bearer to a literal origin, never follow redirects or provider-supplied links.
export function reader(host: 'api.github.com' | 'sonarcloud.io', approved: Repo, token: string, send = fetch): Read {
  valid(['api.github.com', 'sonarcloud.io'].includes(host) && typeof token === 'string' && /^[\w.-]+$/.test(token));
  const repo = { ...approved };
  validateScope(repo);
  return async path => {
    valid(typeof path === 'string');
    const url = host === 'api.github.com' ? githubUrl(repo, path) : cloudUrl(repo, path);
    for (let attempt = 0; attempt < 3; attempt++) {
      let wait = 250 * 2 ** attempt;
      try {
        const response = await send(url, { redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
        if (response.status === 200) {
          const data = await response.json();
          valid(!JSON.stringify(data).includes(token));
          return data;
        }
        await response.body?.cancel();
        if (![429, 500, 502, 503, 504].includes(response.status)) break;
        const delay = response.headers.get('retry-after');
        if (delay !== null) wait = Math.max(wait, Number(delay) * 1000);
        else if (response.status === 429) break;
        if (!Number.isFinite(wait) || wait > 3000) break;
      } catch (error) {
        if (!(error instanceof TypeError || error instanceof DOMException && error.name === 'TimeoutError')) break;
      }
      if (attempt < 2) await sleep(wait);
    }
    throw Error('provider read blocked');
  };
}

export async function pages(read: Read, path: string, field?: string) {
  const rows: any[] = [];
  let total: number | undefined;
  for (let page = 1; page <= 10; page++) {
    const data = await read(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    const batch = field ? data[field] : data;
    valid(Array.isArray(batch) && batch.length <= 100);
    rows.push(...batch);
    if (field) {
      total ??= data.total_count;
      valid(Number.isSafeInteger(total) && total === data.total_count);
      if (rows.length === total) return rows;
    } else if (batch.length < 100) return rows;
    valid(batch.length === 100);
  }
  throw Error('incomplete pagination');
}

export async function identity(read: Read, repo: Repo) {
  const data = await read(`/repos/${repo.name}`);
  valid(data.id === repo.id && data.full_name === repo.name);
}
