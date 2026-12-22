import { digest } from './workflow.ts';

export const base = 'c23a8676590b9ffbfc8684ad3563ec82d514d0fd';
export const regression = 'test/ord-001.test.ts';
export const implementation = 'src/orders.ts';
const ids = ['ORD-003', 'ORD-001'] as const;

// The caller must validate the baseline before assigning brief identity. Never derive a path,
// command, permission, or routing destination from inbound text.
export function investigate(data: unknown, revision = base) {
  const base = revision;
  if (!Array.isArray(data)) throw Error('Invalid incident feed');
  return ids.map(id => {
    const matches = data.filter(row => row?.id === id);
    const distinct = new Set(matches.map(row => digest(JSON.stringify(row))));
    const row = matches[0];
    const sufficient = row?.controlledSample === true &&
      [row.source, row.description, row.expected, row.observed].every(value =>
        typeof value === 'string' && value.trim() && value.length <= 1024);
    const reviewed = sufficient && id === 'ORD-001' && distinct.size === 1 &&
      row.source === 'Synthetic warehouse support' &&
      row.description === 'A picker receives the same order on consecutive batches. GET /orders?page=1&limit=3 then /orders?page=2&limit=3.' &&
      row.expected === '1001 through 1003, then 1004 through 1006, with no repeated IDs.' &&
      row.observed === 'Page two returns ORD-1003, ORD-1004 and ORD-1005.';
    return {
      id, base, key: digest(`${base}:${id}`), source: 'fixtures/issues.json',
      disposition: distinct.size > 1 ? 'human_review' : !sufficient ? 'insufficient_evidence' :
        reviewed ? 'admitted' : 'human_review',
      severity: reviewed ? 'medium' : 'unknown', risk: reviewed ? 'duplicate fulfillment' : 'unknown',
      authorization: reviewed ? 'local test and pagination expression only' : 'none',
      files: reviewed ? [regression, implementation] : [],
      reproduction: reviewed ? ['/orders?page=1&limit=3', '/orders?page=2&limit=3'] : [],
      expected: reviewed ? String(row.expected) : null, observed: reviewed ? String(row.observed) : null
    };
  });
}
