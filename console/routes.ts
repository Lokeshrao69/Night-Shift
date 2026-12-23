export const reportFormats = Object.freeze(['json','html','md'] as const);

function runPath(key: string) {
  if (typeof key !== 'string' || !/^[a-f0-9]{24}$/.test(key)) throw Error('Invalid run key');
  return `/api/snapshot/${encodeURIComponent(key)}`;
}

export function snapshotPath(key?: string) {
  return key === undefined ? '/api/snapshot' : runPath(key);
}

export function reportPath(key: string, format: string) {
  const extension = reportFormats.find(value => value === format);
  if (!extension) throw Error('Invalid report format');
  return `${runPath(key)}/report.${encodeURIComponent(extension)}`;
}
