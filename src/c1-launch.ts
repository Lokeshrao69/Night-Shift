import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

export function launch(root: string, args: string[], tools?: string) {
  const write = resolve(root, 'dist');
  mkdirSync(write, { recursive: true });
  const system = process.env.SystemRoot!;
  return {
    command: resolve(system, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-File', resolve('src/c1-container.ps1')],
    env: { SystemRoot: system, WINDIR: system, PATHEXT: '.EXE;.COM', PATH: resolve(system, 'System32'),
      USERPROFILE: process.env.USERPROFILE!, LOCALAPPDATA: process.env.LOCALAPPDATA!, APPDATA: process.env.APPDATA!,
      ProgramData: process.env.ProgramData!, SystemDrive: process.env.SystemDrive!,
      TEMP: process.env.TEMP!, TMP: process.env.TMP! },
    stdin: JSON.stringify({ cwd: root, node: process.execPath, read: tools ? [root, tools] : [root], write: [write],
      argv: ['--preserve-symlinks-main', '--preserve-symlinks', '--permission', `--allow-fs-read=${root}`, `--allow-fs-write=${write}`,
        ...(tools ? [`--allow-fs-read=${tools}`] : []), ...args] })
  };
}
