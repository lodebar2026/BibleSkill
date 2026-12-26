/**
 * 词级对照的补全：renderings 只覆盖实词，这里把其余的词尽量对到译文上，并把语法带出来的字与词义分开。
 *
 * 1. 词义（w）：没有 rendering 的词（虚词、代词、代词词尾、冠词等）按候选中文就近对到还没被占的字上。
 *    候选依次是 glossZh（Macula 按语境给的中文，「在~上」表示被隔开）、常见虚词表、按人称数造的代词。
 *    只在它挂靠的词（介词、连词、冠词看后面的词，代词词尾看前面的词，其余看两边）的译文旁边几个字内找，冠词须紧挨着。
 * 2. 语法（g）：由词法带出、不是词本身意思的字，记在带出它的词上：
 *    复数的「们」「些」、属格与代词词尾的「的」「之」、旧约附属形带出的「的」（「神的灵」记在「灵」上）、
 *    完成体的「了」「过」、进行的「正」「正在」「着」、将来的「要」「将」「必」「会」、被动的「被」、意愿式的「吧」「让」「愿」，
 *    以及限定动词的人称带出、原文没有代词的主语（「我实在看见了」的「我」）。
 *    这些字在词的译法里（rendering 写「过了」「他们」）时也从词义里分出来。
 * 3. 剩下的一个副词（w）：副词不要求写 rendering；整行只剩一个副词没着落、又只剩一段空着的字，两者对上（loneAdverb）。
 * 4. 半截的合成词（w）：名词的 rendering 只写了「话」「名」、译文是「话语」「名称」，剩下的字并进来（completeCompounds）。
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
  H9001: ['于是', '然后', '后来', '接着', '随后', '因此', '所以', '可是', '然而', '以及', '并且', '而且', '就', '便', '又', '和', '并', '而', '但', '也'],
  H9002: ['于是', '然后', '后来', '接着', '随后', '因此', '所以', '可是', '然而', '以及', '并且', '而且', '就', '便', '又', '和', '与', '并', '而', '但', '也', '且', '及'],
  H9008: ['难道…吗', '岂…吗', '是不是', '难道', '吗', '呢', '岂'],
  H4994: ['但愿', '求', '请', '愿', '吧', '这就', '务必'],
  H9003: ['在…里', '在…中', '在…上', '借着', '在', '里', '中', '用', '以', '凭', '借', '靠', '因', '当', '于'],
  H9004: ['如同…一样', '像…一样', '如…一样', '像…那样', '如同', '像', '如', '按', '照', '当', '约', '当…的时候', '的时候', '时候'],
  H0194: ['假如', '假使', '如果', '或许', '也许', '恐怕'],
  H2486: ['绝不至于', '断不至于', '绝不可', '断不可', '万不可', '绝不', '断不'],
  H4616: ['为要', '好使', '好叫', '以便', '为了', '使', '好'],
  H9005: ['各按', '按着', '给', '为', '向', '对', '到', '归', '作', '成', '去', '来', '按', '属于', '属'],
  H9006: ['从', '自', '比', '出', '离', '由'],
  H4480: ['从…中', '从…里', '从', '自', '比', '出', '离', '由'],
  // 表方向的 ה 接在地名、处所后面（אַרְצָה、סְדֹמָה）：中文「往…去」「到…上」
  H9011: ['到…那里', '往…那里', '到…去', '往…去', '到…上', '往…上', '到…里', '往…里', '到', '往', '向', '去'],
  H9009: ['这', '那'],
  // 宾格标记：「把」「将」字句提出宾语
  H0853: ['把', '将'],
  H0834: ['所…的', '的', '所', '那'],
  H3588: ['因为', '原来', '就是', '实在', '因', '当', '若', '必'],
  H5921: ['在…身上', '在…上', '关于', '攻击', '在', '上', '对', '为', '向', '到'],
  H0413: ['向', '对', '到', '往', '进'],
  H3808: ['没有', '不', '没', '未', '无', '非'],
  H0408: ['不要', '不可', '别', '勿'],
  H0854: ['在…中间', '在…当中', '与…同在', '与…一同', '与…一起', '与…在一起', '与…同', '与', '同', '和', '跟', '在一起', '一起', '对'],
  H5973: ['在…中间', '在…当中', '与…同在', '与…一同', '与…一起', '与…在一起', '与…同', '与', '同', '和', '跟', '在一起', '一起', '对', '向'],
  H1571: ['也', '又', '连', '甚至', '还'],
  H2009: ['看哪', '看', '只见'],
  H0518: ['如果', '若是', '若', '是否', '即使'],
  H8478: ['在…下', '代替', '下'],
  H0310: ['以后', '之后', '后'],
  H0996: ['之间', '中间'],
  H5704: ['直到', '直至', '到'],
  H2088: ['这', '此'],
  // 语境简义常给别的说法（מָה「何必」、פֶּן「恐怕」）
  H4100: ['为什么', '什么', '怎么', '怎样', '为何'],
  H6435: ['免得', '恐怕'],
  H0637: ['何况'],
  H0176: ['或者', '或是', '还是', '或'],
  H3644: ['如同', '像', '如'],
  // 新约
  G2532: ['后来', '接着', '随后', '这时', '于是', '以及', '并且', '而且', '和', '也', '又', '并', '就', '而', '且', '连', '与', '及', '便'],
  G1161: ['然而', '可是', '于是', '后来', '接着', '这时', '但', '却', '就', '又', '而'],
  G3588: ['那些', '这些', '这', '那'],
  G1722: ['在…里', '在…中', '在…上', '借着', '在', '里', '中', '以', '用', '靠', '凭', '借', '当', '在…的时候', '当…的时候', '的时候'],
  G1519: ['到…去', '到', '进', '往', '向', '为', '入', '成'],
  G1537: ['从', '出', '由'],
  G0575: ['从', '离', '自'],
  G4314: ['向', '对', '到', '往', '和', '同'],
  G3754: ['因为', '就是', '说'],
  G3756: ['没有', '不', '没', '未'],
  G3361: ['不要', '不可', '没有', '不', '别', '未', '免得', '难道…吗', '难道', '绝', '没'],
  G1063: ['因为', '原来'],
  G3767: ['于是', '所以', '因此', '就', '那么'],
  G5037: ['并且', '以及', '和', '又', '也', '并'],
  G1909: ['在…身上', '在…上', '在', '上', '到', '向', '因'],
  G1223: ['借着', '藉着', '通过', '经过', '因为', '借', '藉', '因'],
  G3326: ['与…一同', '与…一起', '与…同在', '以后', '和', '同', '与', '跟', '后', '带着'],
  G5259: ['在…下', '被', '下'],
  G4012: ['有关…事', '关于…事', '有关', '关于', '周围', '论', '为'],
  G2443: ['为要', '好', '使', '叫', '让', '好让', '免得', '要'],
  G1487: ['如果', '是否', '若'],
  G5613: ['像', '如', '当', '约', '当…的时候', '的时候', '时候'],
  G3739: ['所…的', '的', '所', '那'],
  G0235: ['但', '却', '而', '乃', '相反'],
  G3844: ['那里', '从', '在', '旁', '比'],
  G5228: ['为', '替'],
  G2596: ['在各…中', '按着', '按', '照', '沿', '遍', '各'],
  G5620: ['以致', '以至于', '甚至', '所以', '因此'],
  G3745: ['一切…的', '凡…的', '一切', '所有', '凡', '多少'],
  G3748: ['这些人', '那些人', '这人', '凡'],
  G2193: ['直到', '到'],
  G4253: ['以前', '前'],
  G3753: ['当…时候', '的时候', '当', '时'],
  G3752: ['当…时候', '的时候', '当', '时'],
  G4862: ['与…一同', '与…一起', '与…同在', '和', '同', '与'],
  G1437: ['如果', '若'],
  G2400: ['看哪', '看'],
  G3778: ['这些', '这', '此'],
  G1565: ['那些', '那'],
  // 副词（没有 rendering，glossZh 只给一种说法）
  H3651: ['因此', '所以', '这样', '那样', '如此', '照样', '果然'],
  H6258: ['从今以后', '现在', '如今', '这时', '今'],
  H8033: ['那里', '那儿', '其中'],
  H0227: ['那时', '当时', '这时', '于是'],
  H3541: ['这样', '如此'],
  H3162: ['一同', '一起', '一齐', '一块儿'],
  H7535: ['只是', '只有', '只', '仅'],
  H0389: ['只是', '只有', '不过', '只', '但'],
  G3568: ['现在', '如今', '这时', '今', '现'],
  G3570: ['现在', '如今'],
  G5119: ['那时', '当时', '这时', '于是', '然后', '就', '便'],
  G3779: ['这样', '那样', '如此', '这么', '那么', '照样'],
  G2112: ['立刻', '立即', '随即', '马上'],
  G3916: ['立刻', '立即', '随即', '当场', '马上'],
  G1824: ['立刻', '立即', '马上'],
  G1563: ['那里', '那儿'],
  G1564: ['从那里', '那里'],
  G3661: ['同心合意', '齐心', '同心', '一齐', '一致'],
  G3825: ['再次', '再', '又'],
  G2089: ['仍然', '还', '仍', '再'],
  G4594: ['今天', '今日'],
  G5100: ['有一个', '有一位', '有些', '有人', '有个', '一个', '一位', '一些', '几个', '某个', '某', '人', '什么人', '什么'],
  // 语境简义常给别的说法（ἀμήν「实在」）
  G0281: ['阿们'],
  G2531: ['正如', '如同', '照着'],
  G3694: ['跟在…后面', '在…后面', '后面'],
  G1799: ['在…面前', '面前'],
  G3704: ['好让', '好使', '好叫'],
  G2228: ['或者', '或是', '还是', '或'],
  G5565: ['离了'],
  G4133: ['不过'],
  G5101: ['为什么', '什么', '怎么', '怎样', '谁'],
  G1438: ['彼此'],
  G0302: ['无论', '凡'],
};

/**
 * 「就」作「关于」讲时（「就神的国的事讲论」）所译的介词、关系词、宾格标记；只用在 isTopical 认出的「就」上。
 * 关系词是先行词并在里面的（徒 22:15 ὧν「就你所看见、所听见的」）。
 */
const TOPIC_WORDS: Record<string, string[]> = {
  // τὰ περί「就神的国的事」
  G4012: ['就…事', '就'],
  G3739: ['就…所…的', '就…所'],
  H5921: ['就'],
  H0853: ['就'],
};

/** 别的词都对完了才试的：περί 的「事」（「耶稣的事」「将那些加利利人的事告诉他」），先试的话会抢走「周围」「为」。 */
const LATE_WORDS: Record<string, string[]> = { G4012: ['事'] };
/** TOPIC_WORDS 在候选各档里的序号。 */
const TOPIC_TIER = 3;
/** 译「……的时候」的连词 ὅτε、ὅταν：有它们时「时候」归它们，不归 ὡς、ἐν。 */
const WHEN = new Set(['G3752', 'G3753']);
/** 介词译在宾语后面的说法（方位词以外的）。 */
const POSTPOSED = /时候?$|怎样|一样|一起$/;

const CJK = /[㐀-鿿豈-﫿]/;
const SENTENCE_STOP = /[，。；：！？、”’」』\n]/;
/** 小句的边界：标点、换行；找小句首尾时跳过引号、括号、空白。 */
const BOUNDARY = /[，。；：！？、—\n]/;
const QUOTE = /[“”‘’「」『』（）()\s]/;
/** 方位词：介词（在、从、到…）的宾语后面的「里、上、中」等，是介词意思的一部分。 */
const LOCALIZERS = ['中间', '里面', '里头', '里边', '上面', '下面', '前面', '后面', '外面', '面前', '当中', '之中', '之间', '之上', '之下', '之前', '之后', '以后', '以前',
  '那里', '这里', '那边', '这边', '一边', '旁边', '身边', '身上', '里', '上', '中', '内', '外', '下', '前', '后', '间', '旁', '边'];
/** 表处所的介词（键同 FUNCTION_WORDS）。 */
const SPATIAL = new Set(['H9003', 'H9006', 'H4480', 'H5921', 'H0413', 'H8478', 'H0996', 'H5704', 'G1722', 'G1909', 'G1519', 'G1537', 'G0575', 'G5259', 'G3844', 'G4314',
  'G4862', 'G3326', 'G2596']);
/** 方位词前面的介词（「在洪水之后」「到城外」「从地上」）：方位词是原文的介词时，前面空着的这些字并进来。 */
const FRONT_PREPS = ['在', '到', '从', '往', '向', '于', '自'];
/** 一个词的译文整个是方位词（אַחַר「之后」、ἔξω「外」）。 */
const LOCALIZER_ONLY = new RegExp(`^(?:${LOCALIZERS.join('|')})$`);
/** 「对、把」等和前一个字合成一个词时（「针对」「以为」）不是介词。 */
const COMPOUNDS = new Set(['针对', '相对', '绝对', '反对', '面对', '应对', '以为', '认为', '成为', '作为', '因为', '行为', '称为', '更为', '大为', '极为', '甚为', '名为',
  '方向', '志向', '倾向', '一向', '一把', '火把', '代替', '接替', '轮替', '供给', '不对', '对对']);
/** 不定式前表目的的字（לְ、τοῦ、εἰς τό 加不定式：「要看」「好在全地上存活」「去修理」）。 */
const PURPOSE = ['为要', '以便', '为了', '好', '要', '去', '来', '而', '使', '以'];
/** 量词：跟在数词、指示词（这、那）后面的，记为它们的语法。 */
const MEASURE = '个位只名座条张件头匹棵口支群次回句封块颗粒';
const NUMERAL = /^[零一二三四五六七八九十百千万两几第半双]+$/;
/** 译文以数词收尾（「另一个后裔」的「另一」）。 */
const NUMERAL_END = /[一二三四五六七八九十百千万两几半双]$/;
/** 词的译文旁边几个字内找它的虚词（冠词须紧挨着）。 */
const NEAR = 3;

/** 分词器会并进名词的词、但后一个字另有所译的（方位词、介词、动词、助词）：「地上」「约在」「各回」；「起名叫」的「叫」是 קָרָא 的。 */
const NOT_NOUN_TAIL = /[上下里内外中前后旁边间在于到从向对和与是有为的之地得了着过们些都也就不所来去回要会能可时大叫]/;
let segmenter: Intl.Segmenter | undefined;

/**
 * 重叠的词，rendering 只写了一遍：同一个字紧挨着又出现、还空着的并进来（徒 18:6 记「抖」、译文「抖抖」；「进进出出」两个词各自重叠），
 * 两个字的词按 AABB 重叠（记「世代」、译文「世世代代」）。
 * 只认单字的译法或 AABB：「所有有翅膀的」里「所有」后面的「有」是另一个词。
 */
function completeReduplication(plain: string, w: Array<Set<string>>, free: (offset: number) => boolean, row: AlignWord[], info: Map<string, MorphInfo>): void {
  for (const { id } of row) {
    if (!['verb', 'noun', 'adj', 'other'].includes(info.get(id)!.cls)) continue;
    for (const [a, b] of runsOf(w, id)) {
      if (!CJK.test(plain[a])) continue;
      if (b - a === 1) {
        const at = [b, a - 1].find((k) => free(k) && plain[k] === plain[a]);
        if (at !== undefined) w[at].add(id);
      } else if (b - a === 2 && plain[a] !== plain[a + 1] && free(a - 1) && free(b) && plain[a - 1] === plain[a] && plain[b] === plain[b - 1]) {
        w[a - 1].add(id);
        w[b].add(id);
      }
    }
  }
}

/** 副词：新约 ADV，旧约 D。 */
const isAdverb = (morph: string) => /^ADV/.test(morph) || /^[HA]D/.test(morph);
const FOCUS = new Set(['H1571', 'H0637']);
/** 剩下的一段字最多几个字才算一个副词的译文。 */
const LONE_MAX = 4;

/**
 * 没有 rendering、候选也对不上的副词（προσφάτως：glossZh「新近」，译文「不久前」）：整行的词里只剩它没着落
 * （冠词、连词、小品词等常不译，不计），译文也只剩一段空着的字（两到四个字），两者对上。
 * 补词不算空着的字；גַּם、אַף（「也」「连」）常不译出，不按这条对。末尾的「是」不属副词（创 20:12「确实是」）。
 */
function loneAdverb(plain: string, row: AlignWord[], covered: (id: string) => boolean, free: (offset: number) => boolean, info: Map<string, MorphInfo>): { id: string; range: Range } | null {
  const left = row.filter((word) => !covered(word.id) && !['article', 'conj', 'object', 'para'].includes(info.get(word.id)!.cls));
  if (left.length !== 1 || !isAdverb(left[0].morph ?? '') || FOCUS.has(strongKey(left[0].strong ?? ''))) return null;
  const runs: Range[] = [];
  for (let k = 0; k < plain.length; k += 1) {
    if (!free(k) || !CJK.test(plain[k])) continue;
    const last = runs.at(-1);
    if (last && last[1] === k) last[1] = k + 1;
    else runs.push([k, k + 1]);
  }
  if (runs.length !== 1) return null;
  const [from, end] = runs[0];
  const to = end - from > 2 && plain[end - 1] === '是' ? end - 1 : end;
  return to - from >= 2 && to - from <= LONE_MAX ? { id: left[0].id, range: [from, to] } : null;
}

/**
 * 名词的 rendering 只记了合成词的前一半（λόγος 记「话」，译文是「话语」）：同一个词里后面还空着的字并进来。
 * 词的边界按 Intl.Segmenter；放在其余规则之后，只认没有别的来源的字。
 */
function completeCompounds(plain: string, w: Array<Set<string>>, free: (offset: number) => boolean, isNoun: (id: string) => boolean): void {
  segmenter ??= new Intl.Segmenter('zh', { granularity: 'word' });
  for (const { segment, index: from } of segmenter.segment(plain)) {
    const end = from + segment.length;
    const owners = [...w[from]];
    if (segment.length < 2 || owners.length === 0 || !owners.every(isNoun)) continue;
    let at = from;
    while (at < end && w[at].size === owners.length && owners.every((id) => w[at].has(id))) at += 1;
    const rest = Array.from({ length: end - at }, (_, k) => at + k);
    // 数词后面的是另一个词（「十天」「万人」）
    if (NUMERAL.test(plain.slice(from, at))) continue;
    if (rest.length === 0 || !rest.every((k) => free(k) && CJK.test(plain[k]) && !NOT_NOUN_TAIL.test(plain[k]))) continue;
    for (const k of rest) owners.forEach((id) => w[k].add(id));
  }
  // 名词译成重叠的量词：前面空着的「一」是同一个词（צְרֹרוֹת「一包包」）
  for (let k = 0; k + 2 < plain.length; k += 1) {
    if (plain[k] !== '一' || !free(k) || plain[k + 1] !== plain[k + 2]) continue;
    const owners = [...w[k + 1]];
    if (owners.length > 0 && owners.every((id) => isNoun(id) && w[k + 2].has(id))) owners.forEach((id) => w[k].add(id));
  }
}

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
    if (item === '以至于') out.push('以致', '以至');
  }
  return [...new Set(out)];
}

/** 候选去掉「…」后的形式（比较是否同一译法）。 */
const renderingKeyOf = (candidate: string) => candidate.replace(/…/g, '');

function pronounCandidates(info: MorphInfo): string[] {
  if (info.cls !== 'pron' && info.cls !== 'suffix') return [];
  const base = info.person === '1' ? ['我'] : info.person === '2' ? (info.gender === 'f' ? ['妳', '你'] : ['你', '妳']) : info.gender === 'f' ? ['她', '他', '它'] : info.gender === 'n' ? ['它', '他', '她'] : ['他', '她', '它'];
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
 * row 是这一行所译子句的词（原文顺序），skip 是有意不译（∅）的词，added 是补词所在的位置。
 */
export function completeCover(plain: string, lex: Array<Set<string>>, row: AlignWord[], skip: Set<string>, added: Set<number> = new Set()): CoverSets {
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

  /**
   * 这个「就」作「关于」讲，不是连词：在小句开头或「因为」之后，后面紧接名词、代词（「就神的国的事」「就你所看见的」）；
   * 连词的「就」后面接谓语；名词译成状语的（「就大声喊叫」「就永远活着」「就坦然地讲」）也是谓语的一部分，所以名词后面要接着「的、对、所」等。
   */
  const isTopical = (at: number): boolean => plain[at] === '就'
    && (clauseStarts.has(at) || plain.slice(0, at).endsWith('因为'))
    && (/[你我他她它妳]/.test(plain[at + 1] ?? '') || [...(w[at + 1] ?? [])].some((id) => info.get(id)?.cls === 'noun'
      && runsOf(w, id).some(([a, b]) => a === at + 1 && /[的对向所和与]/.test(plain[b] ?? ''))));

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
  const hasWhen = row.some((word) => WHEN.has(strongKey(word.strong ?? '')));
  /** 这个词能不能译「……的时候」：ἐν 后面要有不定式或关系词（ἐν τῷ εἶναι、ἐν ᾧ；ἐν τῷ ἱερῷ 是处所），语境简义给了的照简义；ὡς 后面不能紧接名词、形容词（ὡς πονηρόν「当作恶的」）。 */
  const canBeWhen = (key: string, index: number, byGloss: boolean): boolean => {
    if (WHEN.has(key)) return true;
    if (hasWhen) return false;
    const next = info.get(row[index + 1]?.id ?? '');
    if (key === 'G1722' && !byGloss) return next?.cls === 'rel' || row.slice(index + 1, index + 7).some((item, k, items) => k > 0 && info.get(item.id)!.infinitive && items.slice(0, k).some((it) => info.get(it.id)!.cls === 'article'));
    if (key === 'G5613') return !['noun', 'adj'].includes(next?.cls ?? '');
    return true;
  };
  let late = false;
  for (let round = 0; round < 5; round += 1) {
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
      // לְ、τοῦ 加不定式表目的：「要看」「好…存活」「去修理」
      const key = strongKey(word.strong ?? '');
      const purpose = (key === 'H9005' || (morph.cls === 'article' && morph.genitive)) && info.get(row[index + 1]?.id ?? '')?.infinitive ? PURPOSE : [];
      const tiers = [variants(glossCandidates(word.glossZh)), variants([...(FUNCTION_WORDS[key] ?? []), ...purpose]), pronounCandidates(morph), TOPIC_WORDS[key] ?? [], late ? LATE_WORDS[key] ?? [] : []];
      if (tiers.every((items) => items.length === 0)) return;
      // 介词、冠词、否定、关系词、宾格标记、疑问词挂后面的词；代词词尾、表方向的 ה 挂前面的词；连词、叹词与其余的两边都算
      const proclitic = ['prep', 'article', 'neg', 'rel', 'object', 'interrog'].includes(morph.cls);
      const host = proclitic ? (hostRuns(index, 1).length > 0 ? hostRuns(index, 1) : hostRuns(index, -1))
        : morph.cls === 'suffix' || morph.cls === 'dir' ? (hostRuns(index, -1).length > 0 ? hostRuns(index, -1) : hostRuns(index, 1))
          : [...hostRuns(index, -1), ...hostRuns(index, 1),
            ...(morph.cls === 'conj' ? row.filter((item) => info.get(item.id)!.cls === 'verb').flatMap((item) => runsOf(w, item.id)) : [])];
      // 整行一个词都没对上（「因为我与你同在」）：没有挂靠词，整行都找
      const orphan = host.length === 0;
      if (orphan && row.some((item) => runsOf(w, item.id).length > 0)) return;
      // 冠词可以隔着量词、「些」「被」等一两个字（「那些被分散的人」）；独立代词、指示词在中文里位置常与原文不同
      // （名词句 גֵּר… אָנֹכִי「我…是寄居者」、אֵלֶּה שְׁמוֹת「这些是…的名字」），整行都找、取最近的
      const limit = morph.cls === 'article' ? 2 : morph.cls === 'pron' || morph.cls === 'demo' || orphan ? Infinity : NEAR;
      // 关系词的先行词（原文在它前面）：中文定语从句以「的」接在先行词前
      const antecedent = morph.cls === 'rel' ? hostRuns(index, -1) : [];
      tiers.forEach((candidates, tier) => {
        for (const candidate of candidates) {
          const head = candidate.split('…')[0];
          if (!head) continue;
          if (/时候?$/.test(candidate) && !canBeWhen(key, index, tier === 0)) continue;
          for (let at = plain.indexOf(head); at >= 0; at = plain.indexOf(head, at + 1)) {
            const ranges = partRanges(plain, candidate, at);
            if (!ranges) continue;
            // 「就」作「关于」讲时归介词等，不归连词；TOPIC_WORDS 的译法只用在这种「就」上
            const topical = isTopical(at);
            if (topical ? morph.cls === 'conj' : tier === TOPIC_TIER) continue;
            // 被隔开的候选一般跨不过 12 个字；疑问的「难道…吗」「岂…吗」首尾呼应，只要在同一句里（中间没有句号、问号、叹号）
            const spanText = plain.slice(ranges[0][0], ranges.at(-1)![0]);
            if (morph.cls === 'interrog' ? /[。？！?!]/.test(spanText) : ranges.at(-1)![1] - ranges[0][0] > candidate.length + 12) continue;
            if (!ranges.every(([a, b]) => Array.from({ length: b - a }, (_, k) => a + k).every(free))) continue;
            const end = ranges.at(-1)![1];
            if (morph.cls === 'article' && /^[这那]$/.test(candidate) && /[里样么边儿]/.test(plain[end] ?? '')) continue;
            // 句首的连词、叹词（וַ、כִּי、הִנֵּה、καί）常挂在中文句末的动词上，离得远：小句开头也算挨着；
            // 疑问的 הֲ 对句末的「吗」「呢」；关系词的「的」在从句末，接着先行词或在小句末
            // 行首的副词（אוּלַי「假如」）也算
            const anywhere = topical || ((['conj', 'interj', 'interrog'].includes(morph.cls) || (morph.cls === 'other' && index === 0)) && clauseStarts.has(ranges[0][0]))
              || (morph.cls === 'interrog' && clauseEnds.has(end))
              || (morph.cls === 'rel' && (clauseEnds.has(end) || antecedent.some(([a]) => a === end)));
            // 形容词译文后面、又接着本句名词的「的」是形容词的定语标记（徒 13:7a「聪明的省长」），不是关系词的；属格的「的」另算
            if (morph.cls === 'rel' && !anywhere && plain[end - 1] === '的'
              && row.some((item) => info.get(item.id)!.cls === 'adj' && !info.get(item.id)!.genitive && w[end - 2]?.has(item.id))
              && row.some((item) => info.get(item.id)!.cls === 'noun' && w[end]?.has(item.id))) continue;
            const gap = anywhere || orphan ? 0 : gapTo(ranges, host);
            // 介词在宾语前面：同样近时取前面的（撒上 12:7 אִתְּכֶם「对你们和…」的「对」，不是后面的「和」）；方位词本来就在后面
            const behind = morph.cls === 'prep' && !anywhere && hostRuns(index, 1).length > 0 && ranges.length === 1 && !LOCALIZERS.includes(candidate) && !POSTPOSED.test(candidate) && host.length > 0
              && ranges[0][0] >= Math.max(...host.map(([, b]) => b)) ? 0.5 : 0;
            // 副词在中文里的位置常与原文不同（徒 10:9a τῇ ἐπαύριον「第二天」在句首）：两个字以上的说法整行都找
            if (gap <= limit || (isAdverb(word.morph ?? '') && renderingKeyOf(candidate).length >= 2)) {
              // 叹词（הִנֵּה「看哪」）在小句开头的优先于 glossZh 给的语境义（「这里」）
              const first = morph.cls === 'interj' && clauseStarts.has(ranges[0][0]) ? -1 : tier;
              options.push({ id: word.id, ranges, tier: first, length: candidate.length, distance: gap + behind, order: index, text: renderingKeyOf(candidate) });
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
    if (late) break;
    if (done.size === 0 || round === 3) late = true;
  }

  // 重叠的词放在语法字之前，后面的「了」「地」等才挨得上
  completeReduplication(plain, w, free, row, info);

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
  /** 介词宾语译文的起点：往前跨过同属这个介词短语的修饰语（原文在介词之后的词），前面空着的「在、到、从」并进介词。 */
  const frontPrep = (prep: AlignWord, index: number, object: AlignWord) => {
    const later = new Set(row.slice(index + 1).map((item) => item.id));
    let start = runsOf(w, object.id)[0][0];
    while (start > 0 && [...w[start - 1], ...g[start - 1]].some((id) => later.has(id))) start -= 1;
    const item = FRONT_PREPS.find((candidate) => plain.startsWith(candidate, start - candidate.length) && free(start - candidate.length));
    if (item) for (let j = 0; j < item.length; j += 1) w[start - item.length + j].add(prep.id);
  };
  row.forEach((word, index) => {
    const morph = info.get(word.id)!;
    const object = row.slice(index + 1).find((item) => !['article', 'conj'].includes(info.get(item.id)!.cls) && runsOf(w, item.id).length > 0);
    // 处所介词：宾语译文后面的方位词（在…里、从…中）是介词意思的一部分，记为它的词义；
    // 宾语后面紧跟的语法字（「长老们那里」的「们」）跨过去
    if (morph.cls === 'prep' && SPATIAL.has(strongKey(word.strong ?? '')) && object) {
      // 宾语是附属形、后跟属格时，方位词常在属格词后面（מִפְּרִי עֵץ־הַגָּן「园子里树上的果子」）
      const chain = [object];
      for (let at = row.indexOf(object) + 1; at < row.length; at += 1) {
        const item = row[at];
        const itemInfo = info.get(item.id)!;
        if (['article'].includes(itemInfo.cls)) continue;
        const last = info.get(chain.at(-1)!.id)!;
        if (runsOf(w, item.id).length === 0 || !(last.construct || (itemInfo.testament === 'nt' && itemInfo.genitive && itemInfo.cls === 'noun'))) break;
        chain.push(item);
      }
      const localizerAfter = (item: AlignWord) => {
        let end = runsOf(w, item.id).at(-1)![1];
        while (end < plain.length && (g[end].has(item.id) || (free(end) && '们些'.includes(plain[end])))) end += 1;
        const found = LOCALIZERS.find((candidate) => plain.startsWith(candidate, end) && Array.from(candidate, (_, j) => end + j).every(free));
        return found ? { end, place: found } : undefined;
      };
      const hit = chain.map(localizerAfter).find(Boolean);
      const end = hit?.end ?? -1;
      const place = hit?.place;
      // 「从那人身上」：介词已对上「上」，前面空着的「身」并进来
      for (const [a] of runsOf(w, word.id)) if ('上边'.includes(plain[a]) && plain[a - 1] === '身' && free(a - 1)) w[a - 1].add(word.id);
      if (place) {
        for (let j = 0; j < place.length; j += 1) w[end + j].add(word.id);
        if (!lex.some((set) => set.has(word.id))) inferred.add(word.id);
        // 介词自己没有对上前面的「在、到、从」时一并对上（「到长老们那里」）
        if (runsOf(w, word.id).every(([a]) => a >= end)) frontPrep(word, index, object);
      }
    }
    // 译文整个是方位词的介词、副词（אַחַר「之后」、ἔξω「外」）：宾语前面空着的「在、到、从」是它的一部分（「在洪水之后」「赶到城外」）
    const own = runsOf(w, word.id);
    if (['prep', 'other'].includes(morph.cls) && object && own.length > 0 && own.every(([a, b]) => LOCALIZER_ONLY.test(plain.slice(a, b)))
      && runsOf(w, object.id)[0][0] < own[0][0]) frontPrep(word, index, object);
    const runs = runsOf(w, word.id);
    if (runs.length === 0) return;
    // 「那里」「这里」（שָׁם、ἐκεῖ）本身就是「在那里」：前面空着的「在」并进来
    for (const [a, b] of runs) {
      if (/^[那这]里$/.test(plain.slice(a, b)) && plain[a - 1] === '在' && free(a - 1)) w[a - 1].add(word.id);
    }
    // 数词、指示词后面的量词（一位、那个）
    if (['article', 'demo'].includes(morph.cls) || runs.some(([a, b]) => NUMERAL_END.test(plain.slice(a, b)))) tail(word.id, runs, MEASURE, '量词');
    // 旧约指示词的词法码不带数（HTm）：אֵלֶּה 按复数算
    const plural = morph.plural || strongKey(word.strong ?? '') === 'H0428';
    if (plural && ['noun', 'adj', 'pron', 'suffix', 'demo', 'rel', 'article'].includes(morph.cls)) tail(word.id, runs, '们些', '复数');
    // 复数名词前的「一些」「各」「众」（「讲一些话」「各会堂」）
    if (morph.plural && morph.cls === 'noun') before(word.id, runs, ['一些', '有些', '些', '各', '众'], '复数');
    // 单数、不带冠词的名词前的「一个」「一位」（「行一件事」「一个公义…的人」）：可以隔着已对上的修饰语
    if (morph.cls === 'noun' && !morph.plural && !row.slice(Math.max(0, index - 2), index).some((item) => info.get(item.id)!.cls === 'article')) {
      for (let k = runs[0][0] - 1; k >= 1 && k >= runs[0][0] - 16 && !SENTENCE_STOP.test(plain[k]); k -= 1) {
        if (free(k) && MEASURE.includes(plain[k]) && plain[k - 1] === '一' && free(k - 1) && !'另第每唯统万同这那此'.includes(plain[k - 2] ?? '')) {
          markG(k - 1, word.id, '不定指');
          markG(k, word.id, '不定指');
          break;
        }
        if (free(k) && CJK.test(plain[k])) break;
      }
    }
    // 名词化：冠词加分词、形容词（旧约 הַצַּדִּיק、新约 οἱ ἀκούοντες）译成「…的人」「…之人」，「的人」记在冠词上（没有冠词记在词上）
    // 分词后面常带宾语（「求告你名的人」「听道的人」）：紧接的「人」，或往后到句读为止的「的人」「之人」，
    // 中间只能隔着原文在它后面的词（它的宾语、状语）；数词（「五十个公义的人」的「五十」，TAHOT 记作 HAc，连 יֵשׁ 也是）不算
    const cardinal = /^[HA]Ac/.test(word.morph ?? '') || runs.some(([a, b]) => NUMERAL.test(plain.slice(a, b)));
    if ((morph.participle || morph.cls === 'adj') && !cardinal) {
      const later = new Set(row.slice(index + 1).map((item) => item.id));
      const end = runs.at(-1)![1];
      // 冠词紧挨着它，或只隔一个非名词性的词（οἱ νῦν ὄντες）；「那五十个公义的人」的 הַ 属于数词
      const isArticle = (at: number) => at >= 0 && info.get(row[at].id)!.cls === 'article';
      const owner = isArticle(index - 1) ? row[index - 1]
        : isArticle(index - 2) && !['noun', 'adj', 'pron', 'demo'].includes(info.get(row[index - 1].id)!.cls) ? row[index - 2] : word;
      const fits = (at: number, item: string) => plain.startsWith(item, at) && Array.from(item, (_, j) => at + j).every(free);
      let at = fits(end, '人') ? end : -1;
      let length = 1;
      for (let k = end; at < 0 && k < plain.length && k < end + 12 && !SENTENCE_STOP.test(plain[k]); k += 1) {
        if ([...w[k], ...g[k]].some((id) => id !== word.id && !later.has(id))) break;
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
      // 附属形后面的词是属格：它译文后面的「的」由附属形带出
      const next = row.slice(index + 1).find((item) => !['article', 'prep', 'conj'].includes(info.get(item.id)!.cls) && runsOf(w, item.id).length > 0);
      const nextRuns = next ? runsOf(w, next.id) : [];
      for (const [, b] of nextRuns) {
        if (free(b) && '的之'.includes(plain[b])) markG(b, word.id, '附属形');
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
      // 动词前紧挨着的「在」（「有卫兵在看守」）
      if (!morph.participle && plain[runs[0][0] - 1] === '在' && free(runs[0][0] - 1)) markG(runs[0][0] - 1, word.id, '进行');
    }
    // 状语分词、不定式带出的「以后」「之后」「的时候」（「受洗以后」「他来到之后」「祝福他的时候」）
    if ((morph.testament === 'nt' && morph.participle) || (morph.testament === 'ot' && morph.infinitive)) {
      const end = runs.at(-1)![1];
      const item = ['以后', '之后', '的时候', '时候', '后', '时'].find((candidate) => plain.startsWith(candidate, end) && Array.from(candidate, (_, j) => end + j).every(free));
      if (item) {
        for (let j = 0; j < item.length; j += 1) markG(end + j, word.id, morph.participle ? '分词' : '不定式');
      }
    }
    // 新约状语分词前面补出的原因、让步、条件连词（徒 16:27「因为他以为」的 νομίζων）：原文真有 γάρ、ὅτι 等连词时，第 1 步已把它对上，这里只认还空着的
    if (morph.testament === 'nt' && morph.participle) {
      back(word.id, runs[0][0], ['因为', '既然', '虽然', '尽管', '如果', '若是', '倘若'], '分词');
    }
    // 连接未完成式表目的：「好让」「好叫」「以便」记为意愿式（创 30:3「好让她生在我膝上」）
    const purposed = morph.conjunctive && (back(word.id, runs[0][0], ['好让', '好叫', '好使', '以便'], '意愿式') || back(word.id, runs[0][0], ['让', '叫'], '意愿式'));
    // 将来的「要」「将」：紧挨着或隔着状语（「你要用肚子行走」），往前找到句读为止；只认限定动词
    if (!purposed && morph.aspect === 'future' && !before(word.id, runs, ['将要', '要', '将', '必', '会'], '将来') && morph.person) {
      back(word.id, runs[0][0], ['将要', '要', '将', '必'], '将来');
    }
    if (morph.passive) before(word.id, runs, ['被', '受到', '遭到'], '被动', 2);
    if (morph.volitive) {
      // 「让」「愿」「要」可以隔着主语、状语，往前找到句读为止
      if (!back(word.id, runs[0][0], morph.person === '2' ? ['要'] : ['但愿', '让', '愿', '要'], '意愿式')) {
        before(word.id, runs, morph.person === '2' ? ['要'] : ['让', '愿', '要'], '意愿式');
      }
      ahead(word.id, runs.at(-1)![1], '吧', '意愿式');
    } else if (morph.aspect === 'future' && morph.person === '2') {
      // 第二人称将来时表命令（徒 18:15 ὄψεσθε「你们自己看着办吧」）
      ahead(word.id, runs.at(-1)![1], '吧', '将来');
    }
  });

  // 中心语前的「的」（「所多玛和蛾摩拉的所有财物」「他们所有的粮食」）：中心语是附属形的记在它上，
  // 否则记在中心语的属格成分上（旧约紧跟的代词词尾，新约前后的属格词），这个成分须译在「的」前面
  for (let k = 0; k + 1 < plain.length; k += 1) {
    if (!free(k) || !'的之'.includes(plain[k])) continue;
    const headIndex = row.findIndex((word) => w[k + 1].has(word.id) && ['noun', 'adj', 'pron'].includes(info.get(word.id)!.cls));
    if (headIndex < 0) continue;
    const head = row[headIndex];
    if (info.get(head.id)!.construct) {
      markG(k, head.id, '附属形');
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
  // 「城里的显要」「脚上的尘土」：属格、附属形带出的「的」前面空着的方位词，记在同一个词上、同一来源
  for (let k = 1; k + 1 < plain.length; k += 1) {
    if (!free(k) || !'里上中内外下边'.includes(plain[k]) || !'的之'.includes(plain[k + 1]) || g[k + 1].size !== 1 || free(k - 1)) continue;
    markG(k, [...g[k + 1]][0], [...kinds[k + 1]][0]);
  }
  /** 位置 k 之后（中间已对上的字按四分之一算，三个字内）第一个对上词义的词。 */
  const nextWord = (k: number, accept: (word: AlignWord) => boolean): AlignWord | undefined => {
    let gap = 0;
    for (let j = k + 1; j < plain.length && gap <= NEAR && !SENTENCE_STOP.test(plain[j]); j += 1) {
      const found = row.find((word) => w[j].has(word.id) && accept(word));
      if (found) return found;
      // 跨过动词就不是它的宾语了（「把精液糟蹋在地上」）
      if (row.some((word) => w[j].has(word.id) && info.get(word.id)!.cls === 'verb')) return undefined;
      gap += w[j].size > 0 || g[j].size > 0 ? 0.25 : 1;
    }
    return undefined;
  };
  const nominal = (word: AlignWord) => ['noun', 'pron', 'suffix', 'adj', 'demo'].includes(info.get(word.id)!.cls);
  for (let k = 0; k < plain.length; k += 1) {
    if (!free(k) || (k > 0 && COMPOUNDS.has(plain.slice(k - 1, k + 1)))) continue;
    // 「把」提出宾语：新约须是宾格
    if (plain[k] === '把') {
      const object = nextWord(k, (word) => nominal(word) && (info.get(word.id)!.testament === 'ot' || info.get(word.id)!.nounCase === 'A'));
      if (object) markG(k, object.id, '宾语');
    }
    // 新约与格带出的「对、向、给、为、替」，以及「和他同去」的「和」（「向他显现」「向…弟兄问候」）
    if ('对向给为替和与同跟'.includes(plain[k])) {
      const recipient = nextWord(k, (word) => nominal(word) && info.get(word.id)!.nounCase === 'D');
      if (recipient) markG(k, recipient.id, '与格');
      // 紧挨着的宾格代词（「向你们传福音」）
      else if ('对向'.includes(plain[k])) {
        const object = row.find((word) => w[k + 1]?.has(word.id) && info.get(word.id)!.cls === 'pron' && info.get(word.id)!.nounCase === 'A');
        if (object) markG(k, object.id, '宾语');
      }
    }
    // 与格的「在…身上」（「按手在他身上」「加在你们身上」）
    if (plain[k] === '在') {
      const recipient = nextWord(k, (word) => nominal(word) && info.get(word.id)!.nounCase === 'D');
      const end = recipient ? runsOf(w, recipient.id).at(-1)![1] : -1;
      let after = end;
      while (recipient && after < plain.length && g[after].has(recipient.id)) after += 1;
      if (recipient && plain.startsWith('身上', after) && free(after) && free(after + 1)) {
        for (const at of [k, after, after + 1]) markG(at, recipient.id, '与格');
      }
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
  const PERSON: Record<string, string> = { 我: '1', 你: '2', 妳: '2', 他: '3', 她: '3', 它: '3' };
  for (let k = 0; k < plain.length; k += 1) {
    if (!free(k) || !PERSON[plain[k]]) continue;
    const plural = plain[k + 1] === '们' && free(k + 1);
    const match = verbs.filter((item) => item.morph.person === PERSON[plain[k]] && !!item.morph.plural === plural);
    const verb = match.find((item) => item.runs[0][0] > k) ?? match.at(-1);
    if (!verb) continue;
    markG(k, verb.word.id, '人称');
    if (plural) markG(k + 1, verb.word.id, '人称');
  }

  // 4. 剩下的一个副词对剩下的一段字
  const lone = loneAdverb(plain, row, (id) => skip.has(id) || covered(id) || g.some((set) => set.has(id)), (k) => free(k) && !added.has(k), info);
  if (lone) {
    for (let k = lone.range[0]; k < lone.range[1]; k += 1) w[k].add(lone.id);
    inferred.add(lone.id);
  }

  // 5. 名词只对上半截的合成词
  completeCompounds(plain, w, free, (id) => info.get(id)?.cls === 'noun');
  return { w, g, k: kinds, inferred };
}
