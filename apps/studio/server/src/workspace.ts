/**
 * 当前打开的工作目录：配置、数据库、文件存储、MCP 服务层依赖。应用里换工作目录时整体换掉。
 * 上次打开的工作目录与位置、界面偏好（ui）记在 ~/.config/bibleskill/studio.json（BS_STUDIO_STATE 可改）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { BibleDb, WorkFileStore, resolveConfig, type RuntimeConfig } from '@bs/core';
import { createDeps, type Deps } from '@bs/mcp-server/service';

export type Workspace = { workdir: string; config: RuntimeConfig; deps: Deps; close(): void };

export function openWorkspace(workdir: string): Workspace {
  const resolved = path.resolve(workdir.replace(/^~(?=\/|$)/, homedir()));
  if (!existsSync(path.join(resolved, 'config.json'))) {
    throw new Error(`${resolved} 不是工作目录（没有 config.json）：先运行 scripts/install.sh ${resolved}`);
  }
  const config = resolveConfig({ ...process.env, BS_WORKDIR: resolved, BS_DATA_DB: '' });
  const db = new BibleDb(config.dataDb);
  const deps = createDeps(db, new WorkFileStore(config.workdir), config.criticalText, config.models, config.lxx);
  return { workdir: config.workdir, config, deps, close: () => db.close() };
}

export type StudioState = { workdir?: string; range?: string; ui?: Record<string, string> };

/** 测试时用 BS_STUDIO_STATE 指到临时文件，不动用户的记录。 */
const stateFile = () => process.env.BS_STUDIO_STATE ?? path.join(homedir(), '.config/bibleskill/studio.json');

export function readState(): StudioState {
  try {
    return JSON.parse(readFileSync(stateFile(), 'utf8')) as StudioState;
  } catch {
    return {};
  }
}

export function writeState(patch: StudioState): void {
  mkdirSync(path.dirname(stateFile()), { recursive: true });
  writeFileSync(stateFile(), `${JSON.stringify({ ...readState(), ...patch }, null, 2)}\n`);
}

/** 默认工作目录：上次打开的，其次 ~/Documents/原文读经（存在时）。 */
export function defaultWorkdir(): string | undefined {
  const last = readState().workdir;
  if (last && existsSync(path.join(last, 'config.json'))) {
    return last;
  }
  const fallback = path.join(homedir(), 'Documents/原文读经');
  return existsSync(path.join(fallback, 'config.json')) ? fallback : undefined;
}
