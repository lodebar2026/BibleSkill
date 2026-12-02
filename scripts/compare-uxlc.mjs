#!/usr/bin/env node
/**
 * 对比 tanach.us 的 UXLC（Unicode/XML Leningrad Codex）与数据库里的旧约主干（TAHOT），只读。
 *
 *   node scripts/compare-uxlc.mjs --uxlc <Tanach.xml/Books> [--db data/bible.sqlite] [--out uxlc-diff.md]
 *
 * 按希伯来节号逐节对齐，词按空格与 maqaf 切开。附加符号先按码位排序再比（同一字形的不同 Unicode 排列不算差异），
 * 差异分五类：重音（含 meteg）、元音、分词、辅音、写型读型（本节在 UXLC 里有 <k>/<q>）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    uxlc: { type: 'string' },
    db: { type: 'string', default: 'data/bible.sqlite' },
    out: { type: 'string', default: 'uxlc-diff.md' },
    limit: { type: 'string', default: '200' },
  },
});
if (!values.uxlc) {
  console.error('用法：node scripts/compare-uxlc.mjs --uxlc <Tanach.xml/Books> [--db data/bible.sqlite] [--out uxlc-diff.md]');
  process.exit(1);
}

const BOOKS = {
  Genesis: 'Gen', Exodus: 'Exo', Leviticus: 'Lev', Numbers: 'Num', Deuteronomy: 'Deu', Joshua: 'Jos', Judges: 'Jdg', Ruth: 'Rut',
  Samuel_1: '1Sa', Samuel_2: '2Sa', Kings_1: '1Ki', Kings_2: '2Ki', Chronicles_1: '1Ch', Chronicles_2: '2Ch', Ezra: 'Ezr',
  Nehemiah: 'Neh', Esther: 'Est', Job: 'Job', Psalms: 'Psa', Proverbs: 'Pro', Ecclesiastes: 'Ecc', Song_of_Songs: 'Sng',
  Isaiah: 'Isa', Jeremiah: 'Jer', Lamentations: 'Lam', Ezekiel: 'Ezk', Daniel: 'Dan', Hosea: 'Hos', Joel: 'Jol', Amos: 'Amo',
  Obadiah: 'Oba', Jonah: 'Jon', Micah: 'Mic', Nahum: 'Nam', Habakkuk: 'Hab', Zephaniah: 'Zep', Haggai: 'Hag', Zechariah: 'Zec',
  Malachi: 'Mal',
};

const MAQAF = '־';
const ACCENT = /[֑-ֽׅ֯ׄ]/gu;

/** 每个字母后的附加符号按码位排序；去掉 CGJ，holam haser for vav 当作 holam。 */
function canonical(word) {
  const text = word.normalize('NFD').replace(/͏/gu, '').replace(/ֺ/gu, 'ֹ');
  return text.replace(/([^֑-ׇ])([֑-ׇ]+)/gu, (_, base, marks) => base + [...marks].sort().join(''));
}
const noAccents = (word) => word.replace(ACCENT, '');
const consonants = (word) => word.replace(/[^א-ת]/gu, '');

/** 一节文字 → 词（maqaf 连写的拆开，maqaf 留在前一个词上；去掉 sof pasuq、paseq、段落标记 פ/ס）。 */
function splitWords(text) {
  return text.replace(/[׃׀]/gu, ' ').replace(/־/gu, `${MAQAF} `).split(/\s+/u)
    .filter((word) => word && !/^[פס]$/u.test(word))
    .map((word) => canonical(word.replace(/־$/u, '')));
}

// UXLC：主干取 <w> 与读型 <q>，写型 <k> 只记下来
const uxlc = new Map();
for (const [file, book] of Object.entries(BOOKS)) {
  const xml = readFileSync(path.join(values.uxlc, `${file}.xml`), 'utf8');
  for (const chapter of xml.matchAll(/<c n="(\d+)">([\s\S]*?)<\/c>/gu)) {
    for (const verse of chapter[2].matchAll(/<v n="(\d+)">([\s\S]*?)<\/v>/gu)) {
      const clean = (inner) => inner.replace(/<x>[^<]*<\/x>/gu, '').replace(/<[^>]+>/gu, '');
      const words = [...verse[2].matchAll(/<(w|q)>([\s\S]*?)<\/\1>/gu)].map((match) => clean(match[2]));
      const ketiv = [...verse[2].matchAll(/<k>([\s\S]*?)<\/k>/gu)].map((match) => clean(match[1]));
      uxlc.set(`${book}.${chapter[1]}.${verse[1]}`, { words: splitWords(words.join(' ')), ketiv });
    }
  }
}

// TAHOT 主干：按词行（ref 的 #词号）拼回整词，节号用 ref 括号里的希伯来节号
const db = new DatabaseSync(values.db, { readOnly: true });
const tahot = new Map();
const qere = new Set();
for (const row of db.prepare("select ref, surface, after, text_type as type from token where id like 'o%' order by id").all()) {
  const match = row.ref.match(/^(\w+)\.(\d+)\.(\d+)(?:\((\d+)\.(\d+)\))?#(\d+)/u);
  const key = match[4] ? `${match[1]}.${match[4]}.${match[5]}` : `${match[1]}.${match[2]}.${match[3]}`;
  if (!tahot.has(key)) {
    tahot.set(key, new Map());
  }
  const word = row.ref.split('#')[1].split('=')[0];
  const words = tahot.get(key);
  words.set(word, (words.get(word) ?? '') + row.surface + row.after);
  if (/^Q/u.test(row.type)) {
    qere.add(key);
  }
}

const CATEGORIES = ['重音', '元音', '分词', '辅音', '写型读型'];
const verseCount = Object.fromEntries(['相同', ...CATEGORIES].map((name) => [name, 0]));
const wordCount = Object.fromEntries(CATEGORIES.map((name) => [name, 0]));
const examples = Object.fromEntries(CATEGORIES.map((name) => [name, []]));
let wordsCompared = 0;
const missing = [];

for (const [key, { words: ux, ketiv }] of uxlc) {
  const words = tahot.get(key);
  if (!words) {
    missing.push(`${key}（只在 UXLC）`);
    continue;
  }
  const th = splitWords([...words.values()].join(' '));
  const kq = ketiv.length > 0 || qere.has(key);
  if (ux.length !== th.length || ux.some((word, i) => word !== th[i])) {
    if (ux.length !== th.length) {
      const same = consonants(ux.join('')) === consonants(th.join(''));
      const category = same ? '分词' : (kq ? '写型读型' : '辅音');
      verseCount[category] += 1;
      examples[category].push(`${key}：UXLC ${ux.join(' ')}\n  TAHOT ${th.join(' ')}`);
      continue;
    }
    let worst = -1;
    ux.forEach((word, i) => {
      if (word === th[i]) {
        return;
      }
      let category;
      if (noAccents(word) === noAccents(th[i])) {
        category = '重音';
      } else if (consonants(word) === consonants(th[i])) {
        category = '元音';
      } else {
        category = kq ? '写型读型' : '辅音';
      }
      wordCount[category] += 1;
      examples[category].push(`${key} #${i + 1}：UXLC ${word}　TAHOT ${th[i]}`);
      worst = Math.max(worst, CATEGORIES.indexOf(category));
    });
    verseCount[CATEGORIES[worst]] += 1;
  } else {
    verseCount['相同'] += 1;
  }
  wordsCompared += ux.length;
}
for (const key of tahot.keys()) {
  if (!uxlc.has(key)) {
    missing.push(`${key}（只在 TAHOT）`);
  }
}

const limit = Number(values.limit);
const lines = [
  '# UXLC 与 TAHOT 旧约主干对比',
  '',
  `节：UXLC ${uxlc.size}，TAHOT ${tahot.size}；比较的词 ${wordsCompared}（maqaf 连写的拆开算）。附加符号已按码位排序，同一字形的不同 Unicode 排列不算差异。`,
  '',
  '| 类别 | 节数（按本节最重的差异） | 词数 |',
  '|---|---|---|',
  `| 相同 | ${verseCount['相同']} | |`,
  ...CATEGORIES.map((name) => `| ${name} | ${verseCount[name]} | ${name === '分词' ? '（按节）' : wordCount[name]} |`),
  '',
  ...(missing.length > 0 ? ['## 对不上的节', '', ...missing.map((item) => `- ${item}`), ''] : []),
  ...CATEGORIES.flatMap((name) => [
    `## ${name}（${examples[name].length}${examples[name].length > limit ? `，列前 ${limit}` : ''}）`,
    '',
    '```',
    ...examples[name].slice(0, limit),
    '```',
    '',
  ]),
];
writeFileSync(values.out, lines.join('\n'));
console.log(lines.slice(0, 13).join('\n'));
console.log(`\n清单写到 ${values.out}`);
