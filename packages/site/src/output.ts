/**
 * 把整站的文件写进输出目录：内容没变的不动，上次生成、这次没有的删掉。
 * 只删 manifest.json 里记着的（自己生成的）文件；目录里有别的东西而没有 manifest 时不写，免得选错目录。
 */
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MANIFEST = 'manifest.json';
export type SiteFiles = Map<string, string | Buffer>;

export async function readManifest(outDir: string): Promise<string[] | null> {
  const file = path.join(outDir, MANIFEST);
  return existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as { files: string[] }).files : null;
}

export async function writeSite(outDir: string, files: SiteFiles): Promise<{ written: string[]; removed: string[] }> {
  const previous = await readManifest(outDir);
  if (!previous && existsSync(outDir) && readdirSync(outDir).some((name) => name !== '.git' && name !== '.DS_Store')) {
    throw new Error(`${outDir} 里已有别的文件，又不是上次生成的网站：换一个空目录`);
  }
  const written: string[] = [];
  const all: SiteFiles = new Map([...files, [MANIFEST, `${JSON.stringify({ files: [...files.keys()].sort() }, null, 1)}\n`]]);
  for (const [name, content] of all) {
    const file = path.join(outDir, name);
    const next = Buffer.from(content);
    if (existsSync(file) && (await readFile(file)).equals(next)) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, next);
    written.push(name);
  }
  const removed = (previous ?? []).filter((name) => !all.has(name) && path.normalize(name) === name && !name.startsWith('..') && !path.isAbsolute(name));
  for (const name of removed) {
    await rm(path.join(outDir, name), { force: true });
    // 目录空了一并去掉
    for (let dir = path.dirname(name); dir !== '.'; dir = path.dirname(dir)) {
      if (!existsSync(path.join(outDir, dir)) || readdirSync(path.join(outDir, dir)).length > 0) break;
      await rmdir(path.join(outDir, dir));
    }
  }
  return { written, removed };
}
