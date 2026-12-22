// Loaded only by the temporary-history child. Production has no alternate trust root.
import { readFileSync } from 'node:fs';
export { implementation, regression, investigate } from '../src/c1-investigator.ts';
export const base = readFileSync('synthetic-root', 'utf8');
