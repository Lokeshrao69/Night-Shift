import { investigate } from './c1-investigator.ts';
import { id, identity, pages, valid, type Read, type Repo } from './c2-read.ts';

// No incoming text, paths or commands survive projection. C1 only authorizes controlled samples.
export async function discover(gh: Read, cloud: Read, repo: Repo) {
  await identity(gh, repo);
  const root = `/repos/${repo.name}`;
  const queue = new Map<string, object>();
  function review(source: string, sourceId: string | number, link: string | null) {
    const key = `${repo.id}:${source}:${sourceId}`;
    const row = { id: key, controlledSample: false, source };
    valid(investigate([row]).every(b => b.authorization === 'none'));
    queue.set(key, { ...row, sourceId, link, disposition: 'human_review', authorization: 'none' });
  }
  for (const issue of await pages(gh, `${root}/issues?state=open`)) {
    if (issue.pull_request) continue;
    valid(id(issue.id) && id(issue.number) && issue.state === 'open' &&
      issue.html_url === `https://github.com/${repo.name}/issues/${issue.number}`);
    review('github', issue.id, issue.html_url);
  }
  for (const run of await pages(gh, `${root}/actions/runs?status=failure`, 'workflow_runs')) {
    valid(run.repository.id === repo.id && run.conclusion === 'failure' && run.status === 'completed' &&
      id(run.id) && run.html_url === `https://github.com/${repo.name}/actions/runs/${run.id}`);
    review('actions', run.id, run.html_url);
  }
  const query = new URLSearchParams({ organization: repo.organization, componentKeys: repo.project,
    resolved: 'false', statuses: 'OPEN', ps: '100' });
  let total: number | undefined;
  let count = 0;
  for (let p = 1; p <= 10; p++) {
    const data = await cloud(`/api/issues/search?${query}&p=${p}`);
    total ??= data.paging.total;
    valid(data.paging.pageIndex === p && data.paging.total === total && Array.isArray(data.issues) && data.issues.length <= 100);
    for (const issue of data.issues) {
      valid(issue.project === repo.project && issue.status === 'OPEN' && !issue.resolution &&
        typeof issue.key === 'string' && /^[\w-]{1,128}$/.test(issue.key));
      // The search response may not supply a permalink. Do not manufacture one.
      review(`sonar:${repo.project}`, issue.key, null);
    }
    count += data.issues.length;
    if (count === total) return [...queue.values()];
    valid(data.issues.length === 100);
  }
  throw Error('incomplete discovery');
}
