/**
 * 新约引诗的排法（D.verses[].lines，core/diagram-cite.ts）：页首段落与逐节对照共用。
 * 两行以上的引诗每行包成 span.cite-line.cite-q1/2/3（块级、按级缩进），引诗之后正文包成 span.cite-resume 另起一行接回（不缩进）；
 * 一行的短诗句包成 span.cite-short，接在正文里（类名留给以后改样式）。
 */
import { zh } from './dom.js';
import { D } from './model.js';

type Verse = (typeof D.verses)[number];
type Line = NonNullable<Verse['lines']>[number];

export function citeClass(line: Line): string | null {
  if (line.kind === 'short') return 'cite-short';
  if (line.kind === 'line') return `cite-line cite-q${line.level ?? 1}`;
  return null;
}

/** 往 base() 里写；打开一行引诗后写进这一行，base() 换了（开新段）就自动回到段里。 */
export function createFlow(base: () => HTMLElement) {
  let open: HTMLElement | null = null;
  const current = () => {
    const host = base();
    if (open && open.parentElement !== host) open = null;
    return open ?? host;
  };
  return {
    get el(): HTMLElement {
      return current();
    },
    /** 按行首（line、short）开一行，end 收住。 */
    mark(line: Line): void {
      // 长引诗之后接回的正文另包一层 cite-resume：块级另起一行，但不带段首缩进（不是新段）；短诗句之后照旧接在段里
      const afterLines = open?.classList.contains('cite-line') && open.parentElement === base();
      open = null;
      const cls = citeClass(line) ?? (afterLines ? 'cite-resume' : null);
      if (!cls) return;
      const span = document.createElement('span');
      span.className = cls;
      base().append(span);
      open = span;
    },
    /** 节末收住短诗句（短诗句不跨节）。 */
    endVerse(): void {
      if (open?.classList.contains('cite-short')) open = null;
    },
  };
}

/** 各节引诗行首词 → 行。 */
export const linesByWord = (verse: Verse) => new Map((verse.lines ?? []).map((line) => [line.wordId, line]));

/** 一节译文按引诗切点写进 flow（不分段的逐节对照用；页首段落另在 text.ts 里与段首一起切）。 */
export function writeTranslation(flow: ReturnType<typeof createFlow>, verse: Verse, prefix = ''): void {
  const lines = (verse.lines ?? []).filter((line) => line.at !== null);
  const cuts = [...new Set([0, ...lines.map((line) => line.at!), verse.translation.length])].sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    lines.filter((line) => line.at === cuts[i]).forEach((line) => flow.mark(line));
    flow.el.insertAdjacentHTML('beforeend', `${i === 0 ? prefix : ''}${zh(verse.translation.slice(cuts[i], cuts[i + 1]))}`);
  }
  flow.endVerse();
}
