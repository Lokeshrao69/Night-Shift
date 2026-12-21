// Test-only launcher for pinned, hash-checked fixture code. This is not an
// AppContainer demonstration. No production switches import this module.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
export function launch(root: string, args: string[], tools: string) {
  mkdirSync(resolve(root, 'dist'), { recursive: true });
  return { command: process.execPath, env: { SystemRoot: process.env.SystemRoot }, stdin: '', args: [
    '--preserve-symlinks-main', '--preserve-symlinks', '--permission', `--allow-fs-read=${root}`, `--allow-fs-read=${tools}`,
    `--allow-fs-write=${resolve(root, 'dist')}`, ...args
  ] };
}
