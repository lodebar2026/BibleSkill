/**
 * 原文语法文章的稿子（docs/原文语法/希伯来文/H1.md、希腊文/G1.md……，每章一个文件）：读出章名、各条、状态与编号，
 * 供页面、目录和检查使用。稿子的写法见 docs/原文语法/总则.md。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type GrammarLanguage = { dir: string; slug: 'hebrew' | 'greek'; letter: 'H' | 'G'; name: string; isOT: boolean };
export const LANGUAGES: GrammarLanguage[] = [
  { dir: '希伯来文', slug: 'hebrew', letter: 'H', name: '希伯来文', isOT: true },
  { dir: '希腊文', slug: 'greek', letter: 'G', name: '希腊文', isOT: false },
];

export type GrammarItem = { code: string; title: string };
export type GrammarChapter = {
  language: GrammarLanguage; code: string; title: string; slug: string;
  /** 正文（去掉章名与状态行）从稿子第几行起，报错时写行号用。 */
  body: string[]; firstLine: number;
  items: GrammarItem[]; reviewed: boolean; date: string;
  /** 状态行里除去写作进度以外的话，如“次数来自词形标注统计。” */
  note: string;
  source: string;
};
export type Grammar = { chapters: GrammarChapter[]; anchors: Map<string, string>; books: string[] };

/** 编号对应的锚点：H4.1.3 → h4-1-3。 */
export const anchorOf = (code: string): string => code.toLowerCase().replaceAll('.', '-');
export const chapterKey = (chapter: Pick<GrammarChapter, 'language' | 'slug'>): string => `articles/grammar/${chapter.language.slug}/${chapter.slug}`;

export function parseGrammarChapter(language: GrammarLanguage, source: string, text: string): GrammarChapter {
  const lines = text.split(/\r?\n/);
  const head = /^# ([HG]\d+) (.+)$/.exec(lines[0]);
  if (!head) throw new Error(`${source}:1 第一行应是章名，如「# H1 动词形式」`);
  const at = lines.findIndex((line) => line.startsWith('状态：'));
  const status = /^状态：([^，]+)，(\d{4}-\d{2}-\d{2})。(.*)$/.exec(lines[at] ?? '');
  if (!status) throw new Error(`${source}：没有状态行，如「状态：未审校，2026-12-25。」`);
  const note = status[3].replace(/写法与编号见[^。]*。/, '').replace(/本章[^。]*写完。/, '').trim();
  return {
    language, code: head[1], title: head[2], slug: head[1].toLowerCase(), source, body: lines.slice(at + 1), firstLine: at + 2,
    items: lines.flatMap((line) => {
      const item = /^## ([HG]\d+\.\d+) (.+)$/.exec(line);
      return item ? [{ code: item[1], title: item[2] }] : [];
    }),
    // 只有写明「已审校」才算；「初审过一遍」等都还是未审校
    reviewed: status[1] === '已审校', date: status[2], note,
  };
}

/** 结论表一行里提到的、属于这一义项的细类编号。 */
export const childCodes = (line: string, code: string): string[] => [...new Set([...line.matchAll(/(?<![A-Za-z])[HG]\d+(?:\.\d+)+/g)].map((match) => match[0]).filter((item) => item.startsWith(`${code}.`)))];

/** 各级编号 → 所在页与锚点：章、条（标题）、义项（结论表第一列）、细类（写在义项那一行里）。 */
export function grammarAnchors(chapters: GrammarChapter[]): Map<string, string> {
  const anchors = new Map<string, string>();
  for (const chapter of chapters) {
    const page = `${chapterKey(chapter)}/`;
    anchors.set(chapter.code, page);
    const add = (code: string) => {
      if (anchors.has(code)) throw new Error(`${chapter.source}：编号 ${code} 出现了两次`);
      anchors.set(code, `${page}#${anchorOf(code)}`);
    };
    for (const item of chapter.items) add(item.code);
    let conclusion = false;
    for (const line of chapter.body) {
      if (!line.startsWith('|')) conclusion = false;
      else if (/^\| *编号 *\|/.test(line)) conclusion = true;
      const code = conclusion ? /^\| *([HG]\d+(?:\.\d+)+) *\|/.exec(line)?.[1] : undefined;
      if (!code) continue;
      add(code);
      // 细类（第四级）写在所属义项的说明里，如「……是常例（H4.1.3.1）」，锚点就放在那里
      for (const child of childCodes(line, code)) add(child);
    }
  }
  return anchors;
}

/** 总则里「用到的语法书」一表的书名（只取第一列）。 */
function booksOf(dir: string): string[] {
  const file = path.join(dir, '总则.md');
  if (!existsSync(file)) return [];
  const section = /^## [^\n]*用到的语法书\n(.*?)(?=^## |$(?![\s\S]))/ms.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
  return [...section.matchAll(/^\| *([^|]+?) *\|/gm)].map((match) => match[1]).filter((cell) => cell !== '书' && !/^-+$/.test(cell));
}

export function loadGrammar(dir: string): Grammar {
  const chapters = LANGUAGES.flatMap((language) => {
    const folder = path.join(dir, language.dir);
    if (!existsSync(folder)) return [];
    return readdirSync(folder).filter((name) => new RegExp(`^${language.letter}\\d+\\.md$`).test(name))
      .sort((a, b) => Number(a.slice(1, -3)) - Number(b.slice(1, -3)))
      .map((name) => parseGrammarChapter(language, `${language.dir}/${name}`, readFileSync(path.join(folder, name), 'utf8')));
  });
  if (chapters.length === 0) throw new Error(`${dir} 里没有语法稿（希伯来文/H1.md……）`);
  return { chapters, anchors: grammarAnchors(chapters), books: booksOf(dir) };
}
