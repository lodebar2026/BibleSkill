/**
 * 词级对照的补全：renderings 只覆盖实词，这里把其余的词尽量对到译文上，并把语法带出来的字与词义分开。
 *
 * 1. 词义（w）：没有 rendering 的词（虚词、代词、代词词尾、冠词等）按候选中文就近对到还没被占的字上。
 *    候选依次是 glossZh（Macula 按语境给的中文，「在~上」表示被隔开）、常见虚词表、按人称数造的代词。
 *    只在它挂靠的词（介词、连词、冠词看后面的词，代词词尾看前面的词，其余看两边）的译文旁边几个字内找，冠词须紧挨着。
 * 2. 语法（g）：由词法带出、不是词本身意思的字，记在带出它的词上：
 *    复数的「们」「些」、属格与代词词尾的「的」「之」、旧约连写形带出的「的」（「神的灵」记在「灵」上）、
 *    完成体的「了」「过」、进行的「正」「正在」「着」、将来的「要」「将」「必」「会」、被动的「被」、意愿式的「吧」「让」「愿」，
 *    以及限定动词的人称带出、原文没有代词的主语（「我实在看见了」的「我」）。
 *    这些字在词的译法里（rendering 写「过了」「他们」）时也从词义里分出来。
 */
import { partRanges } from './align.js';
import { morphInfo, type MorphInfo } from './align-morph.js';
import type { Token } from './db.js';

export type AlignWord = Pick<Token, 'id' | 'morph' | 'strong' | 'glossZh'>;

/** 每个位置（UTF-16 下标）所译的原文词：w 词义，g 语法带出的。 */
/** 每个位置所译的原文词：w 词义，g 语法带出的，k 语法的来源（复数、属格、完成体…）。 */
export type CoverSets = {
  w: Array<Set<string>>; g: Array<Set<string>>; k: Array<Set<string>>;
  /** 没有 rendering、靠推断对上词义的词（虚词、代词等；方位词并进来的介词也算）。 */
  inferred: Set<string>;
};

/** 常见虚词的中文（glossZh 没有或对不上时用）；键是去掉字母后缀、补足四位的 Strong 号。 */
const FUNCTION_WORDS: Record<string, string[]> = {
  // 旧约
  H9001: ['于是', '然后', '后来', '接着', '随后', '因此', '所以', '可是', '然而', '就', '便', '又', '和', '并', '而', '但', '也'],
  H9002: ['于是', '然后', '后来', '接着', '随后', '因此', '所以', '可是', '然而', '就', '便', '又', '和', '与', '并', '而', '但', '也', '且', '及'],
  H9008: ['难道…吗', '岂…吗', '是不是', '难道', '吗', '呢', '岂'],
  H4994: ['但愿', '求', '请', '愿', '吧'],
  H9003: ['在…里', '在…中', '在…上', '借着', '在', '里', '中', '用', '以', '凭', '借', '靠', '因', '当', '于'],
  H9004: ['像', '如', '按', '照', '当', '约'],
  H9005: ['给', '为', '向', '对', '到', '归', '作', '成', '去', '来'],
  H9006: ['从', '自', '比', '出', '离', '由'],
  H9009: ['这', '那'],
  // 宾格标记：「把」「将」字句提出宾语
  H0853: ['把', '将'],
  H0834: ['所…的', '的', '所', '那'],
  H3588: ['因为', '原来', '就是', '实在', '因', '当', '若', '必'],
  H5921: ['在…上', '关于', '攻击', '在', '上', '对', '为', '向', '到'],
  H0413: ['向', '对', '到', '往', '进'],
  H3808: ['没有', '不', '没', '未', '无', '非'],
  H0408: ['不要', '不可', '别', '勿'],
  H0854: ['与', '同', '和', '跟'],
  H5973: ['与', '同', '和', '跟'],
  H1571: ['也', '又', '连'],
  H2009: ['看哪', '看'],
  H0518: ['如果', '若是', '若', '是否'],
  H8478: ['在…下', '代替', '下'],
  H0310: ['以后', '之后', '后'],
  H0996: ['之间', '中间'],
  H5704: ['直到', '直至', '到'],
  H2088: ['这', '此'],
  // 新约
  G2532: ['后来', '接着', '随后', '这时', '于是', '和', '也', '又', '并', '就', '而', '且', '连', '与', '及', '便'],
  G1161: ['然而', '可是', '于是', '后来', '接着', '这时', '但', '却', '就', '又', '而'],
  G3588: ['这', '那'],
  G1722: ['在…里', '在…中', '在…上', '借着', '在', '里', '中', '以', '用', '靠', '凭', '借', '当'],
  G1519: ['到…去', '到', '进', '往', '向', '为', '入', '成'],
  G1537: ['从', '出', '由'],
  G0575: ['从', '离', '自'],
  G4314: ['向', '对', '到', '往', '和', '同'],
  G3754: ['因为', '就是', '说'],
  G3756: ['没有', '不', '没', '未'],
  G3361: ['不要', '不可', '没有', '不', '别', '未'],
  G1063: ['因为', '原来'],
  G3767: ['于是', '所以', '因此', '就'],
  G5037: ['和', '又', '也', '并'],
  G1909: ['在…上', '在', '上', '到', '向'],
  G1223: ['借着', '藉着', '通过', '经过', '借', '藉', '因'],
  G3326: ['以后', '和', '同', '与', '跟', '后'],
  G5259: ['在…下', '被', '下'],
  G4012: ['关于', '周围', '论', '为'],
  G2443: ['为要', '好', '使', '叫', '让'],
  G1487: ['如果', '是否', '若'],
  G5613: ['像', '如', '当', '约'],
  G3739: ['所…的', '的', '所', '那'],
  G0235: ['但', '却', '而', '乃'],
  G3844: ['那里', '从', '在', '旁', '比'],
  G5228: ['为', '替'],
  G2596: ['按着', '按', '照', '沿', '遍'],
  G2193: ['直到', '到'],
  G4253: ['以前', '前'],
  G3753: ['当…时候', '的时候', '当', '时'],
  G3752: ['当…时候', '的时候', '当', '时'],
  G4862: ['和', '同', '与'],
  G1437: ['如果', '若'],
  G2400: ['看哪', '看'],
  G3778: ['这些', '这', '此'],
  G1565: ['那些', '那'],
  G5100: ['有一个', '有一位', '有些', '有人', '一个', '一位', '一些', '几个', '某', '人'],
};

const CJK = /[㐀-鿿豈-﫿]/;
const SENTENCE_STOP = /[，。；：！？、”’」』\n]/;
/** 小句的边界：标点、换行；找小句首尾时跳过引号、括号、空白。 */
const BOUNDARY = /[，。；：！？、—\n]/;
const QUOTE = /[“”‘’「」『』（）()\s]/;
/** 方位词：介词（在、从、到…）的宾语后面的「里、上、中」等，是介词意思的一部分。 */
const LOCALIZERS = ['中间', '里面', '里头', '上面', '下面', '前面', '后面', '面前', '当中', '之中', '之间', '之上', '之下', '之前', '之后', '那里', '这里',
  '里', '上', '中', '内', '外', '下', '前', '后', '间', '旁'];
/** 表处所的介词（键同 FUNCTION_WORDS）。 */
const SPATIAL = new Set(['H9003', 'H9006', 'H5921', 'H0413', 'H8478', 'H0996', 'G1722', 'G1909', 'G1519', 'G1537', 'G0575', 'G5259', 'G3844', 'G4314']);
/** 量词：跟在数词、指示词（这、那）后面的，记为它们的语法。 */
const MEASURE = '个位只名座条张件头匹棵口支群次回句封块颗粒';
const NUMERAL = /^[零一二三四五六七八九十百千万两几第半双]+$/;
/** 词的译文旁边几个字内找它的虚词（冠词须紧挨着）。 */
const NEAR = 3;

function strongKey(strong: string): string {
  const match = strong.match(/^([HG])0*(\d+)/);
  return match ? `${match[1]}${match[2].padStart(4, '0')}` : '';
}

/** glossZh 拆成候选：「神/上帝」两个，「在~上」写成「在…上」，括号里的说明去掉。 */
function glossCandidates(gloss: string | null): string[] {
  if (!gloss) return [];
  return gloss.split(/[/／、;；,，|]/)
    .map((item) => item.replace(/[（(][^）)]*[）)]/g, '').replace(/[<>\[\]〈〉【】]/g, '').replace(/[~～]+/g, '…').trim().replace(/^…+|…+$/g, ''))
    .filter((item) => CJK.test(item) && !item.split('…').some((part) => part === ''));
}

/** 同义换字：「和~在一起」也认「与他在一起」「同他在一起」；「当~的时候」也认「当…时」。 */
function variants(candidates: string[]): string[] {
  const out: string[] = [];
  for (const item of candidates) {
    out.push(item);
    if ('和与同跟'.includes(item[0])) for (const alt of '和与同跟') if (alt !== item[0]) out.push(alt + item.slice(1));
    if (/的?时候$/.test(item)) out.push(item.replace(/的?时候$/, '时'));
  }
  return [...new Set(out)];
}

/** 候选去掉「…」后的形式（比较是否同一译法）。 */
const renderingKeyOf = (candidate: string) => candidate.replace(/…/g, '');

function pronounCandidates(info: MorphInfo): string[] {
  if (info.cls !== 'pron' && info.cls !== 'suffix') return [];
  const base = info.person === '1' ? ['我'] : info.person === '2' ? ['你'] : ['他', '她', '它'];
  const plural = info.plural ? base.map((item) => `${item}们`) : [];
  return [...plural, ...base, ...(info.person === '3' || !info.person ? ['其'] : []), '自己'];
}

type Range = [number, number];

/** 一个词在 sets 里的连续段。 */
function runsOf(sets: Array<Set<string>>, id: string): Range[] {
  const runs: Range[] = [];
  sets.forEach((set, offset) => {
    if (!set.has(id)) return;
    const last = runs.at(-1);
    if (last && last[1] === offset) last[1] = offset + 1;
    else runs.push([offset, offset + 1]);
  });
  return runs;
}

/**
 * 补全一行译文的对照。plain 是这一行的纯文本，lex 是 renderings 定出的词义覆盖（每个下标的原文词 id），
 * row 是这一行所译子句的词（原文顺序），skip 是有意不译（∅）的词。
 */
export function completeCover(plain: string, lex: Array<Set<string>>, row: AlignWord[], skip: Set<string>): CoverSets {
  const w = lex.map((set) => new Set(set));
  const g: Array<Set<string>> = plain.split('').map(() => new Set<string>());
  const kinds: Array<Set<string>> = plain.split('').map(() => new Set<string>());
  const inferred = new Set<string>();
  const info = new Map(row.map((word) => [word.id, morphInfo(word)]));
  const covered = (id: string) => w.some((set) => set.has(id));
  const free = (offset: number) => offset >= 0 && offset < plain.length && w[offset].size === 0 && g[offset].size === 0;
  // 小句开头的字、小句末尾之后的位置（跳过引号括号）：句首的连词、叹词，句末的「吗」「呢」、关系从句末的「的」按这里算挨着
  const clauseStarts = new Set<number>();
  const clauseEnds = new Set<number>();
  for (let k = 0; k < plain.length; k += 1) {
    if (!CJK.test(plain[k])) continue;
    let prev = k - 1;
    while (prev >= 0 && QUOTE.test(plain[prev])) prev -= 1;
    if (prev < 0 || BOUNDARY.test(plain[prev])) clauseStarts.add(k);
    let next = k + 1;
    while (next < plain.length && QUOTE.test(plain[next])) next += 1;
    if (next >= plain.length || BOUNDARY.test(plain[next])) clauseEnds.add(k + 1);
  }

  // 1. 没有 rendering 的词按候选就近对上；分几轮，上一轮对上的词可作下一轮的挂靠词（אִתּוֹ：介词对上了，词尾「他」才有着落）
  type Option = { id: string; ranges: Range[]; tier: number; length: number; distance: number; order: number; text: string };
  /** 与挂靠词之间隔了几个字：已对上别的词的字（修饰语）按四分之一个算（「给亚伯拉罕的兄弟拿鹤」）。 */
  const gapTo = (ranges: Range[], host: Range[]): number => {
    const from = Math.min(...ranges.map(([a]) => a));
    const to = Math.max(...ranges.map(([, b]) => b));
    return Math.min(...host.map(([a, b]) => {
      if (a < to && b > from) return 0;
      const [x, y] = b <= from ? [b, from] : [to, a];
      let gap = 0;
      for (let k = x; k < y; k += 1) gap += w[k].size > 0 || g[k].size > 0 ? 0.25 : 1;
      return gap;
    }));
  };
  for (let round = 0; round < 4; round += 1) {
    const options: Option[] = [];
    const hostRuns = (index: number, step: 1 | -1): Range[] => {
      for (let k = index + step; k >= 0 && k < row.length; k += step) {
        const runs = runsOf(w, row[k].id);
        if (runs.length > 0) return runs;
      }
      return [];
    };
    row.forEach((word, index) => {
      if (skip.has(word.id) || covered(word.id)) return;
      const morph = info.get(word.id)!;
      const tiers = [variants(glossCandidates(word.glossZh)), variants(FUNCTION_WORDS[strongKey(word.strong ?? '')] ?? []), pronounCandidates(morph)];
      if (tiers.every((items) => items.length === 0)) return;
      // 介词、冠词、否定、关系词、宾格标记、疑问词挂后面的词；代词词尾挂前面的词；连词、叹词与其余的两边都算
      const proclitic = ['prep', 'article', 'neg', 'rel', 'object', 'interrog'].includes(morph.cls);
      const host = proclitic ? (hostRuns(index, 1).length > 0 ? hostRuns(index, 1) : hostRuns(index, -1))
        : morph.cls === 'suffix' ? (hostRuns(index, -1).length > 0 ? hostRuns(index, -1) : hostRuns(index, 1))
          : [...hostRuns(index, -1), ...hostRuns(index, 1),
            ...(morph.cls === 'conj' ? row.filter((item) => info.get(item.id)!.cls === 'verb').flatMap((item) => runsOf(w, item.id)) : [])];
      if (host.length === 0) return;
      // 冠词可以隔着量词、「些」「被」等一两个字（「那些被分散的人」）；独立代词在中文里位置常与原文不同（名词句 גֵּר… אָנֹכִי「我…是寄居者」），整行都找、取最近的
      const limit = morph.cls === 'article' ? 2 : morph.cls === 'pron' ? Infinity : NEAR;
      // 关系词的先行词（原文在它前面）：中文定语从句以「的」接在先行词前
      const antecedent = morph.cls === 'rel' ? hostRuns(index, -1) : [];
      tiers.forEach((candidates, tier) => {
        for (const candidate of candidates) {
          const head = candidate.split('…')[0];
          if (!head) continue;
          for (let at = plain.indexOf(head); at >= 0; at = plain.indexOf(head, at + 1)) {
            const ranges = partRanges(plain, candidate, at);
            if (!ranges) continue;
            // 被隔开的候选一般跨不过 12 个字；疑问的「难道…吗」「岂…吗」首尾呼应，只要在同一句里（中间没有句号、问号、叹号）
            const spanText = plain.slice(ranges[0][0], ranges.at(-1)![0]);
            if (morph.cls === 'interrog' ? /[。？！?!]/.test(spanText) : ranges.at(-1)![1] - ranges[0][0] > candidate.length + 12) continue;
            if (!ranges.every(([a, b]) => Array.from({ length: b - a }, (_, k) => a + k).every(free))) continue;
            const end = ranges.at(-1)![1];
            if (morph.cls === 'article' && /^[这那]$/.test(candidate) && /[里样么边儿]/.test(plain[end] ?? '')) continue;
            // 句首的连词、叹词（וַ、כִּי、הִנֵּה、καί）常挂在中文句末的动词上，离得远：小句开头也算挨着；
            // 疑问的 הֲ 对句末的「吗」「呢」；关系词的「的」在从句末，接着先行词或在小句末
            const anywhere = (['conj', 'interj', 'interrog'].includes(morph.cls) && clauseStarts.has(ranges[0][0]))
              || (morph.cls === 'interrog' && clauseEnds.has(end))
              || (morph.cls === 'rel' && (clauseEnds.has(end) || antecedent.some(([a]) => a === end)));
            const gap = anywhere ? 0 : gapTo(ranges, host);
            if (gap <= limit) {
              // 叹词（הִנֵּה「看哪」）在小句开头的优先于 glossZh 给的语境义（「这里」）
              const first = morph.cls === 'interj' && clauseStarts.has(ranges[0][0]) ? -1 : tier;
              options.push({ id: word.id, ranges, tier: first, length: candidate.length, distance: gap, order: index, text: renderingKeyOf(candidate) });
            }
          }
        }
      });
    });
    // 同一个词在同一处有长短几个候选（glossZh「看」、虚词表「看哪」）：取长的，档次按其中最靠前的算
    const best = new Map<string, Option>();
    for (const option of options) {
      const key = `${option.id}@${option.ranges[0][0]}`;
      const known = best.get(key);
      if (!known || option.length > known.length) best.set(key, { ...option, tier: Math.min(option.tier, known?.tier ?? option.tier) });
      else known.tier = Math.min(known.tier, option.tier);
    }
    // 同一个词的长候选完全盖住短候选（「难道…吗」盖住「吗」）：取长的，档次按其中最靠前的算
    const merged = [...best.values()];
    const covers = (big: Option, small: Option) => big.id === small.id && big.length > small.length
      && small.ranges.every(([a, b]) => big.ranges.some(([x, y]) => x <= a && b <= y));
    const kept = merged.filter((option) => !merged.some((other) => covers(other, option)));
    kept.forEach((option) => {
      const tiers = merged.filter((other) => covers(option, other)).map((other) => other.tier);
      option.tier = Math.min(option.tier, ...tiers);
    });
    options.splice(0, options.length, ...kept);
    options.sort((a, b) => a.tier - b.tier || b.length - a.length || a.distance - b.distance || a.order - b.order);
    const done = new Set<string>();
    // 叹词可以对上两处不同的译法（הִנֵּה 译「看哪……在这里」）
    const picked = new Map<string, string[]>();
    for (const option of options) {
      if (!option.ranges.every(([a, b]) => Array.from({ length: b - a }, (_, k) => a + k).every(free))) continue;
      const earlier = picked.get(option.id) ?? [];
      const again = info.get(option.id)!.cls === 'interj' && earlier.length === 1 && !earlier.includes(option.text) && option.distance <= NEAR;
      if (done.has(option.id) && !again) continue;
      picked.set(option.id, [...earlier, option.text]);
      done.add(option.id);
      inferred.add(option.id);
      option.ranges.forEach(([a, b]) => { for (let k = a; k < b; k += 1) w[k].add(option.id); });
    }
    if (done.size === 0) break;
  }

  // 2. 语法带出的字：记在带出它的词上，并记下来源（kind）
  const markG = (offset: number, id: string, kind: string) => {
    g[offset].add(id);
    kinds[offset].add(kind);
    w[offset].delete(id);
  };
  /** 词自己译文末尾的字（不止一字时）或紧接在后、还空着的字是 chars 之一：记为语法。 */
  const tail = (id: string, runs: Range[], chars: string, kind: string) => {
    for (const [a, b] of runs) {
      if (b - a > 1 && chars.includes(plain[b - 1]) && w[b - 1].size === 1) markG(b - 1, id, kind);
      else if (free(b) && chars.includes(plain[b])) markG(b, id, kind);
    }
  };
  /** 紧接在词前、还空着的 words 之一（长的先试）：记为语法。 */
  const before = (id: string, runs: Range[], words: string[], kind: string, reach = 0) => {
    const [start] = runs[0];
    for (const item of words) {
      for (let gap = 0; gap <= reach; gap += 1) {
        const at = start - gap - item.length;
        if (at >= 0 && plain.startsWith(item, at) && Array.from(item, (_, k) => at + k).every(free)) {
          for (let k = 0; k < item.length; k += 1) markG(at + k, id, kind);
          return true;
        }
      }
    }
    // 词自己的译法以它开头（rendering 写「被杀」）
    const [a, b] = runs[0];
    const own = words.find((item) => b - a > item.length && plain.startsWith(item, a) && w[a].size === 1);
    if (own) for (let k = 0; k < own.length; k += 1) markG(a + k, id, kind);
    return !!own;
  };
  /** 往前找到句读为止，第一个还空着的 words 之一（长的先试）：记为语法。 */
  const back = (id: string, start: number, words: string[], kind: string) => {
    for (let k = start - 1; k >= 0 && k >= start - 12 && !SENTENCE_STOP.test(plain[k]); k -= 1) {
      const item = words.find((candidate) => plain.startsWith(candidate, k) && k + candidate.length <= start
        && Array.from(candidate, (_, j) => k + j).every(free));
      if (item) {
        for (let j = 0; j < item.length; j += 1) markG(k + j, id, kind);
        return true;
      }
    }
    return false;
  };
  /** 往后找到句读为止，第一个还空着的字 char：记为语法。 */
  const ahead = (id: string, end: number, char: string, kind: string) => {
    for (let k = end; k < plain.length && k < end + 12 && !SENTENCE_STOP.test(plain[k]); k += 1) {
      if (plain[k] === char && free(k)) {
        markG(k, id, kind);
        return;
      }
    }
  };
  row.forEach((word, index) => {
    const morph = info.get(word.id)!;
    // 处所介词：宾语译文后面的方位词（在…里、从…中）是介词意思的一部分，记为它的词义
    if (morph.cls === 'prep' && SPATIAL.has(strongKey(word.strong ?? ''))) {
      const object = row.slice(index + 1).find((item) => info.get(item.id)!.cls !== 'article' && runsOf(w, item.id).length > 0);
      const end = object ? runsOf(w, object.id).at(-1)![1] : -1;
      const place = end >= 0 ? LOCALIZERS.find((item) => plain.startsWith(item, end) && Array.from(item, (_, j) => end + j).every(free)) : undefined;
      if (place) {
        for (let j = 0; j < place.length; j += 1) w[end + j].add(word.id);
        if (!lex.some((set) => set.has(word.id))) inferred.add(word.id);
      }
    }
    const runs = runsOf(w, word.id);
    if (runs.length === 0) return;
    // 「那里」「这里」（שָׁם、ἐκεῖ）本身就是「在那里」：前面空着的「在」并进来
    for (const [a, b] of runs) {
      if (/^[那这]里$/.test(plain.slice(a, b)) && plain[a - 1] === '在' && free(a - 1)) w[a - 1].add(word.id);
    }
    // 数词、指示词后面的量词（一位、那个）
    if (['article', 'demo'].includes(morph.cls) || runs.some(([a, b]) => NUMERAL.test(plain.slice(a, b)))) tail(word.id, runs, MEASURE, '量词');
    if (morph.plural && ['noun', 'adj', 'pron', 'suffix', 'demo', 'rel', 'article'].includes(morph.cls)) tail(word.id, runs, '们些', '复数');
    // 名词化：新约冠词加分词、形容词译成「…的人」「…之人」，「的人」记在冠词上（没有冠词记在词上）
    // 分词后面常带宾语（「求告你名的人」「听道的人」）：紧接的「人」，或往后到句读为止的「的人」「之人」
    if (morph.testament === 'nt' && (morph.participle || morph.cls === 'adj')) {
      const end = runs.at(-1)![1];
      const owner = row.slice(Math.max(0, index - 2), index).reverse().find((item) => info.get(item.id)!.cls === 'article') ?? word;
      const fits = (at: number, item: string) => plain.startsWith(item, at) && Array.from(item, (_, j) => at + j).every(free);
      let at = fits(end, '人') ? end : -1;
      let length = 1;
      for (let k = end; at < 0 && k < plain.length && k < end + 12 && !SENTENCE_STOP.test(plain[k]); k += 1) {
        const item = ['的人', '之人'].find((candidate) => fits(k, candidate));
        if (item) {
          at = k;
          length = item.length;
        }
      }
      if (at >= 0) for (let j = 0; j < length; j += 1) markG(at + j, owner.id, '名词化');
    }
    if (morph.genitive && morph.cls !== 'article') tail(word.id, runs, '的之', '属格');
    // 作定语的分词、形容词后面的「的」（「在地上爬行的」「活的圣言」）
    else if ((morph.participle || morph.cls === 'adj') && !NUMERAL.test(plain.slice(...runs.at(-1)!))) tail(word.id, runs, '的', '定语');
    if (morph.construct) {
      // 连写形后面的词是属格：它译文后面的「的」由连写形带出
      const next = row.slice(index + 1).find((item) => !['article', 'prep', 'conj'].includes(info.get(item.id)!.cls) && runsOf(w, item.id).length > 0);
      const nextRuns = next ? runsOf(w, next.id) : [];
      for (const [, b] of nextRuns) {
        if (free(b) && '的之'.includes(plain[b])) markG(b, word.id, '连写形');
      }
    }
    // 全称的「都」（כֹּל、πᾶς）：往后找到句读为止
    if (['H3605', 'G3956', 'G0537'].includes(strongKey(word.strong ?? ''))) ahead(word.id, runs.at(-1)![1], '都', '全称');
    if (morph.cls !== 'verb') return;
    if (morph.aspect === 'perfective') {
      tail(word.id, runs, '了过', '完成体');
      // 「已经」「曾」可以隔着状语（「他已经死了」「曾对以色列子孙说」）
      back(word.id, runs[0][0], ['已经', '曾经', '已', '曾'], '完成体');
    }
    if (morph.aspect === 'progressive') {
      // 「正在水面上盘旋」：「正」可以隔着状语，往前找到句读为止
      for (let k = runs[0][0] - 1; k >= 0 && k >= runs[0][0] - 10 && !SENTENCE_STOP.test(plain[k]); k -= 1) {
        if (plain[k] === '正' && free(k)) {
          markG(k, word.id, '进行');
          if (plain[k + 1] === '在' && free(k + 1)) markG(k + 1, word.id, '进行');
          break;
        }
      }
      tail(word.id, runs, '着', '进行');
    }
    // 将来的「要」「将」：紧挨着或隔着状语（「你要用肚子行走」），往前找到句读为止；只认限定动词
    if (morph.aspect === 'future' && !before(word.id, runs, ['将要', '要', '将', '必', '会'], '将来') && morph.person) {
      back(word.id, runs[0][0], ['将要', '要', '将', '必'], '将来');
    }
    if (morph.passive) before(word.id, runs, ['被'], '被动', 2);
    if (morph.volitive) {
      // 「让」「愿」「要」可以隔着主语、状语，往前找到句读为止
      if (!back(word.id, runs[0][0], morph.person === '2' ? ['要'] : ['但愿', '让', '愿', '要'], '意愿式')) {
        before(word.id, runs, morph.person === '2' ? ['要'] : ['让', '愿', '要'], '意愿式');
      }
      ahead(word.id, runs.at(-1)![1], '吧', '意愿式');
    }
  });

  // 中心语前的「的」（「所多玛和蛾摩拉的所有财物」「他们所有的粮食」）：中心语是连写形的记在它上，
  // 否则记在中心语的属格成分上（旧约紧跟的代词词尾，新约前后的属格词），这个成分须译在「的」前面
  for (let k = 0; k + 1 < plain.length; k += 1) {
    if (!free(k) || !'的之'.includes(plain[k])) continue;
    const headIndex = row.findIndex((word) => w[k + 1].has(word.id) && ['noun', 'adj', 'pron'].includes(info.get(word.id)!.cls));
    if (headIndex < 0) continue;
    const head = row[headIndex];
    if (info.get(head.id)!.construct) {
      markG(k, head.id, '连写形');
      continue;
    }
    const near = [...row.slice(headIndex + 1, headIndex + 4), ...row.slice(Math.max(0, headIndex - 3), headIndex).reverse()];
    const dependent = near.find((word) => {
      const morph = info.get(word.id)!;
      const genitive = morph.cls === 'suffix' || (morph.testament === 'nt' && morph.genitive && morph.cls !== 'article');
      return genitive && runsOf(w, word.id).some(([, b]) => b <= k);
    });
    if (dependent) markG(k, dependent.id, '属格');
  }
  // 代词、代词词尾紧接的「的」（「我的宝座」：μοι 是与格，表所属）
  for (let k = 1; k < plain.length; k += 1) {
    if (!free(k) || !'的之'.includes(plain[k])) continue;
    const owner = row.find((word) => w[k - 1].has(word.id) && ['pron', 'suffix'].includes(info.get(word.id)!.cls));
    if (owner) markG(k, owner.id, '属格');
  }
  /** 位置 k 之后（中间已对上的字按四分之一算，三个字内）第一个对上词义的词。 */
  const nextWord = (k: number, accept: (word: AlignWord) => boolean): AlignWord | undefined => {
    let gap = 0;
    for (let j = k + 1; j < plain.length && gap <= NEAR && !SENTENCE_STOP.test(plain[j]); j += 1) {
      const found = row.find((word) => w[j].has(word.id) && accept(word));
      if (found) return found;
      gap += w[j].size > 0 || g[j].size > 0 ? 0.25 : 1;
    }
    return undefined;
  };
  const nominal = (word: AlignWord) => ['noun', 'pron', 'suffix', 'adj', 'demo'].includes(info.get(word.id)!.cls);
  for (let k = 0; k < plain.length; k += 1) {
    if (!free(k) || (k > 0 && free(k - 1) && CJK.test(plain[k - 1]))) continue;
    // 「把」提出宾语：新约须是宾格
    if (plain[k] === '把') {
      const object = nextWord(k, (word) => nominal(word) && (info.get(word.id)!.testament === 'ot' || info.get(word.id)!.nounCase === 'A'));
      if (object) markG(k, object.id, '宾语');
    }
    // 新约与格带出的「对、向、给、为、替」（「向他显现」「向…弟兄问候」）
    if ('对向给为替'.includes(plain[k])) {
      const recipient = nextWord(k, (word) => nominal(word) && info.get(word.id)!.nounCase === 'D');
      if (recipient) markG(k, recipient.id, '与格');
    }
  }

  // 3. 限定动词的人称带出的主语：还空着的「我、你、他…（们）」记在人称、数相同的动词上（取后面最近的，没有再取前面的）
  const finite = row.map((word) => info.get(word.id)!).find((morph) => morph.cls === 'verb' && morph.person);
  const verbs = row.map((word) => {
    const morph = info.get(word.id)!;
    // 新约主格分词（「他们来到耶路撒冷」的 παραγενόμενοι）：人称跟句中的限定动词（没有算第三人称），数跟分词
    const subject = morph.cls === 'verb' && morph.participle && morph.nounCase === 'N' ? { ...morph, person: finite?.person ?? '3' as const } : morph;
    return { word, morph: subject, runs: runsOf(w, word.id) };
  }).filter((item) => item.morph.cls === 'verb' && item.morph.person && item.runs.length > 0);
  const PERSON: Record<string, string> = { 我: '1', 你: '2', 他: '3', 她: '3', 它: '3' };
  for (let k = 0; k < plain.length; k += 1) {
    if (!free(k) || !PERSON[plain[k]]) continue;
    const plural = plain[k + 1] === '们' && free(k + 1);
    const match = verbs.filter((item) => item.morph.person === PERSON[plain[k]] && !!item.morph.plural === plural);
    const verb = match.find((item) => item.runs[0][0] > k) ?? match.at(-1);
    if (!verb) continue;
    markG(k, verb.word.id, '人称');
    if (plural) markG(k + 1, verb.word.id, '人称');
  }
  return { w, g, k: kinds, inferred };
}
