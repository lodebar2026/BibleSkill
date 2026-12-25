/** 词典按 Strong 号分片，点开词卡里的「词典」时才用 <script> 载入那一片；UBS 与 STEPBible 各在自己的目录，许可分开。 */
import type { DiagramLexiconEntry } from '@bs/core';
import { shardOf } from '../shard.js';

type Shard = Record<string, DiagramLexiconEntry>;
declare global {
  interface Window {
    BSLexicon?: (source: string, shard: string, entries: Shard) => void;
  }
}

const loaded = new Map<string, Shard>();
const pending = new Map<string, Promise<Shard>>();
window.BSLexicon = (source, shard, entries) => loaded.set(`${source}/${shard}`, entries);

function loadShard(root: string, name: string): Promise<Shard> {
  const known = pending.get(name);
  if (known) return known;
  const task = new Promise<Shard>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${root}lexicon/${name}.js`;
    script.onload = () => {
      const entries = loaded.get(name);
      if (entries) resolve(entries);
      else reject(new Error(name));
    };
    script.onerror = () => {
      script.remove();
      pending.delete(name);  // 网络不好时可以再试
      reject(new Error(name));
    };
    document.head.append(script);
  });
  pending.set(name, task);
  return task;
}

export async function loadLexicon(root: string, strong: string): Promise<DiagramLexiconEntry[]> {
  const shards = await Promise.all(['ubs', 'stepbible'].map((source) => loadShard(root, `${source}/${shardOf(strong)}`)));
  return shards.flatMap((entries) => (entries[strong] ? [entries[strong]] : []));
}
