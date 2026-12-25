/** 词典：全站共用，按 Strong 号分片。UBS（CC BY-SA）与 STEPBible（CC BY）分开放，各附许可说明。 */
import { BibleDb, type DiagramLexiconEntry, lexiconEntries } from '@bs/core';
import { asset } from './html.js';
import type { SiteFiles } from './output.js';
import { shardOf } from './shard.js';
import { allStrongs } from './source.js';

export const LEXICON_SOURCES: Record<string, 'ubs' | 'stepbible'> = { 'UBS-zh': 'ubs', TBESH: 'stepbible', TBESG: 'stepbible' };

export function lexiconFiles(dbPath: string): SiteFiles {
  const db = new BibleDb(dbPath);
  const shards = new Map<string, Record<string, DiagramLexiconEntry>>();
  for (const strong of allStrongs(dbPath)) {
    // 两边都建分片（可以是空的），页面不必先查有没有
    for (const dir of ['ubs', 'stepbible']) {
      const name = `${dir}/${shardOf(strong)}`;
      if (!shards.has(name)) shards.set(name, {});
    }
    for (const entry of lexiconEntries(db, strong)) {
      const dir = LEXICON_SOURCES[entry.source];
      if (!dir) throw new Error(`词典来源不在公开之列：${entry.source}`);
      shards.get(`${dir}/${shardOf(strong)}`)![strong] = entry;
    }
  }
  const files: SiteFiles = new Map([['lexicon/ubs/LICENSE.txt', asset('licenses/ubs.txt')], ['lexicon/stepbible/LICENSE.txt', asset('licenses/stepbible.txt')]]);
  for (const [name, entries] of shards) {
    const [dir, shard] = name.split('/');
    files.set(`lexicon/${name}.js`, `BSLexicon(${JSON.stringify(dir)},${JSON.stringify(shard)},${JSON.stringify(entries)});\n`);
  }
  return files;
}
