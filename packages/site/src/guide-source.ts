/**
 * 结构图说明的稿子（docs/结构图说明/*.md，每页一个文件）：第一行标题，第二行起有状态行，示例写成单独一行「图：得 1:14-16」，
 * 几行连着写就是同一张图的几段示例，页面上用按钮切换。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** 各页的次序、网址与适用范围；file 是稿子的文件名（不带 .md）。 */
export const GUIDE_PAGES = [
  { file: '总说', slug: '' },
  { file: '希伯来文叙事', slug: 'hebrew-narrative' },
  { file: '希伯来文诗歌', slug: 'hebrew-poetry' },
  { file: '希腊文叙事', slug: 'greek-narrative' },
  { file: '希腊文的平行与引诗', slug: 'greek-poetry' },
] as const;
export type GuideSlug = (typeof GUIDE_PAGES)[number]['slug'];

export type ExampleRef = { book: string; chapter: number; from: number; to: number };
export type GuideSource = {
  slug: GuideSlug; source: string; title: string; reviewed: boolean; date: string;
  /** 正文从稿子第几行起，报错时写行号用。 */
  body: string[]; firstLine: number;
  sections: string[]; examples: ExampleRef[];
};

const EXAMPLE = /^图：(\D+?) ?(\d+):(\d+)(?:[-–](\d+))?$/;
export const exampleOf = (line: string): ExampleRef | null => {
  const match = EXAMPLE.exec(line.trim());
  return match && { book: match[1], chapter: Number(match[2]), from: Number(match[3]), to: Number(match[4] ?? match[3]) };
};

export function parseGuide(slug: GuideSlug, source: string, text: string): GuideSource {
  const lines = text.split(/\r?\n/);
  const title = /^# (.+)$/.exec(lines[0])?.[1];
  if (!title) throw new Error(`${source}:1 第一行应是标题，如「# 怎样读结构图」`);
  const at = lines.findIndex((line) => line.startsWith('状态：'));
  const status = /^状态：([^，]+)，(\d{4}-\d{2}-\d{2})。/.exec(lines[at] ?? '');
  if (!status) throw new Error(`${source}：没有状态行，如「状态：未审校，2026-12-28。」`);
  const body = lines.slice(at + 1);
  const examples = body.flatMap((line) => exampleOf(line) ?? []);
  if (examples.length === 0) throw new Error(`${source}：没有示例，如「图：得 1:14-16」`);
  return {
    slug, source, title, reviewed: status[1] === '已审校', date: status[2], body, firstLine: at + 2, examples,
    sections: body.flatMap((line) => /^## (.+)$/.exec(line)?.[1] ?? []),
  };
}

export function loadGuide(dir: string): GuideSource[] {
  return GUIDE_PAGES.map(({ file, slug }) => {
    const name = path.join(dir, `${file}.md`);
    if (!existsSync(name)) throw new Error(`${dir} 里没有 ${file}.md`);
    return parseGuide(slug, `${file}.md`, readFileSync(name, 'utf8'));
  });
}
