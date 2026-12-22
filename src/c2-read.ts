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
function exact(value: object, names: string) {
  valid(Object.keys(value).sort().join(' ') === names);
}
export function approve(value: unknown): Approval {
  const config = value as Approval;
  exact(config, 'github platform sonar target');
  const { platform, target } = config;
  valid(config.github === 'api.github.com' && config.sonar === 'sonarcloud.io');
  for (const r of [platform, target]) {
    exact(r, 'actionsApp id job name organization project sonarApp sonarCheck workflow workflowBlob workflowId');
    valid(typeof r.name === 'string' && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i.test(r.name) &&
      [r.id, r.workflowId, r.actionsApp, r.sonarApp].every(id) && r.actionsApp !== r.sonarApp &&
      key(r.organization) && key(r.project) && typeof r.workflow === 'string' && /^[\w-]+\.ya?ml$/.test(r.workflow) &&
      typeof r.workflowBlob === 'string' && /^[a-f0-9]{40}$/.test(r.workflowBlob) && r.job !== r.sonarCheck &&
      [r.job, r.sonarCheck].every(s => typeof s === 'string' && /^[\w .()-]{1,100}$/.test(s) && s.trim()));
  }
  valid(platform.id !== target.id && platform.name.toLowerCase() !== target.name.toLowerCase() && platform.project !== target.project);
  return config;
}

export type Read = (path: string) => Promise<any>;
// Operator only. Bind each bearer to a literal origin, never follow redirects or provider-supplied links.
export function reader(host: 'api.github.com' | 'sonarcloud.io', token: string, send = fetch): Read {
  valid(['api.github.com', 'sonarcloud.io'].includes(host) && typeof token === 'string' && /^[\w.-]+$/.test(token));
  return async path => {
    valid(path.startsWith(host === 'api.github.com' ? '/repos/' : '/api/issues/search?') && !path.includes('..'));
    for (let attempt = 0; attempt < 3; attempt++) {
      let wait = 250 * 2 ** attempt;
      try {
        const response = await send(`https://${host}${path}`, { redirect: 'error', signal: AbortSignal.timeout(10000),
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
