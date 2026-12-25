/**
 * 各章的版本（网站根目录的 versions.json）：公开内容变了，版本号加一，记进更新记录。
 * 比的是网站仓库里已提交的那一份，发布前反复生成不会把号越推越高；还没提交过就都是第 1 版。
 */
import { execFileSync } from 'node:child_process';

export const VERSIONS = 'versions.json';
export type Revision = { version: number; at: string; hash: string };
export type Versions = Record<string, Revision[]>;

export function committedVersions(outDir: string): Versions {
  try {
    // 输出目录自己就是仓库根时才算；放在别的仓库里面的试生成不算
    const git = (...args: string[]) => execFileSync('git', ['-C', outDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (git('rev-parse', '--show-prefix').trim() !== '') return {};
    return JSON.parse(git('show', `HEAD:${VERSIONS}`)) as Versions;
  } catch {
    return {};
  }
}

/** 撤下的章不留记录；重新公开时从第 1 版算起。 */
export function nextVersions(previous: Versions, current: Map<string, string>, today: string): Versions {
  return Object.fromEntries([...current].map(([key, hash]) => {
    const history = previous[key] ?? [];
    const last = history.at(-1);
    return [key, last?.hash === hash ? history : [...history, { version: (last?.version ?? 0) + 1, at: today, hash }]];
  }));
}
