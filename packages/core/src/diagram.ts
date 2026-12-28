/**
 * 结构图的数据：子句框（层级、成分块、挂接目标）、逐词信息、词典、自动要点。
 *
 * 结构一律以工作目录里的子句分析为准（clause_entities.json：切分、parentId、modifies、主语、谓语），
 * 不取 Macula 的子句切分；子句内部的成分（宾语、间接宾语、状语、表语）与块内折行照 Macula 短语树（新、旧约都是）。
 * 纯函数 buildDiagram 便于测试；loadDiagram 负责读库与工作文件。
 */
import { HEBREW_STEMS } from './clause-type.js';
import { clauseOfWord, clauseWords, containerOf, embedSlots } from './clause-words.js';
import { isAppositive } from './appositive.js';
import { cellFields, coverCuts, orderTexts, rowWords, wordCover, type WordCell } from './diagram-align.js';
import { briefPlaces } from './brief.js';
import { alignmentCells, ensureAlignment } from './alignment-store.js';
import { type BibleDb, type SyntaxNode, type Token, type TokenSyntax, type VerseLine } from './db.js';
import { isContentWord } from './content-word.js';
import { inTokenRanges, parseTokenRange, parseTokenRanges } from './ids.js';
import { chapterFromBcv, parseClauseId, toBcv, type ScriptureRange } from './ref.js';
import { LOGIC_LABELS } from './logic.js';
import { morphZh } from './morph-zh.js';
import { masoreticStarts, paraTitleText } from './paragraphs.js';
import { type ClauseEntity, type ClauseText } from './schemas.js';
import { ADDED_STYLE, clauseBrief, clauseLog, clauseNote, parseFormatted, type Segment } from './segments.js';
import type { WorkFileStore } from './store.js';
import { placeVerseLines, type DiagramVerseLine } from './diagram-cite.js';
import { buildPoetryView, type DiagramPoetry } from './diagram-poetry.js';
import { emptyPoetry, type PoetryContent } from './poetry-schema.js';
import { formattedMarkup } from './schemas.js';
import { parseScriptureRange } from './ref.js';

export type DiagramWord = {
  id: string;
  bcv: number;
  text: string;
  after: string;
  lemma: string;
  translit: string;
  strong: string;
  morph: string;
  /** 词法说明（中文，morph-zh.ts）；旧图的数据里是英文展开。 */
  morphExp: string | null;
  /** 工作目录覆盖了词法时：原标注与理由（词卡里列出）。 */
  morphOriginal?: string;
  morphNote?: string;
  glossEn: string;
  glossZh: string | null;
  sense: string | null;
  /** 译文里这个词的译法（rendering）。 */
  rendering: string | null;
  /** 几个词合译成一个译法时（הֵיכַל קָדְשֶׁךָ「圣殿」），这一段的首词 id；同一段的词相同，译法只显示一次。 */
  phrase?: string;
  /** 与隔开的实词合译（动词带的介词：徒 3:26 ἀποστρέφειν … ἀπό「转离」）：译法写在那个词下面，这里只写「…」。 */
  phraseRest?: true;
  /** 译法的说明（rendering 的 note）；没有时不给。 */
  renderingNote?: string;
  /** 新约：这个词是异文，不在正文里（语法例句照这种读法引用时才有）。 */
  variant?: true;
  /** 旧约读型（Qere）：主干按读型读，界面上与一般原文区分；'end' = 读型词的末语素（在这里标「读」）。 */
  qere?: true | 'end';
  /** 旧约写型（Ketiv）原文，跟在这个词后面另外标出。 */
  ketiv?: string;
  /** 新约：名词性词的格；动词的时态、语气、语态（着色用；主动语态为 null，不标）。旧约动词的 tense 是动词形式、mood 是语气（见 hebrewVerb）。 */
  gcase: GreekCase | null;
  tense: GreekTense | HebrewForm | null;
  mood: GreekMood | null;
  voice: GreekVoice | null;
  /** 旧约动词的词干（qal 主动为 null，不着色；新约一律 null）。 */
  stem: HebrewStem | null;
  /** wayyiqtol、weqatal 的 וַ / וְ：与后面的动词连写，字色、底色随动词，下面不另列词义。 */
  bound?: true;
};

export type StemFamily = 'qal' | 'niphal' | 'piel' | 'hiphil' | 'hithpael';
export type HebrewStem = { name: string; family: StemFamily; passive: boolean };

const STEM_FAMILIES: Record<StemFamily, string[]> = {
  qal: ['qal passive'],
  niphal: ['niphal'],
  piel: ['piel', 'pual', 'polel', 'polal', 'poel', 'poal', 'pilpel', 'polpal', 'pilel', 'palel', 'pulal', 'pealal'],
  hiphil: ['hiphil', 'hophal', 'tiphil'],
  hithpael: ['hithpael', 'hithpolel', 'hithpalpel', 'hithpoel', 'nithpael', 'nithpalel', 'nithpoel', 'hothpaal', 'hishtaphel'],
};
const PASSIVE_STEMS = new Set(['qal passive', 'pual', 'polal', 'poal', 'polpal', 'pulal', 'hophal', 'hothpaal']);

/** 希伯来、亚兰动词的词干：`HVpp3ms` → piel。qal 主动与非动词返回 null。 */
export function hebrewStem(morph: string): HebrewStem | null {
  const code = morph.match(/^[HA]V(\w)/)?.[1];
  const name = code ? HEBREW_STEMS[code] : undefined;
  const family = name ? (Object.keys(STEM_FAMILIES) as StemFamily[]).find((key) => STEM_FAMILIES[key].includes(name)) : undefined;
  return name && family ? { name, family, passive: PASSIVE_STEMS.has(name) } : null;
}

export type HebrewForm = 'wayyiqtol' | 'qatal' | 'weqatal' | 'yiqtol' | 'ptcp' | 'inf';
const HEBREW_FORMS: Record<string, [HebrewForm, GreekMood | null]> = {
  w: ['wayyiqtol', 'ind'], p: ['qatal', 'ind'], q: ['weqatal', 'ind'], i: ['yiqtol', 'ind'],
  // u：带连词 וְ 的 yiqtol（weyiqtol，多接在命令之后表目的），形式仍是 yiqtol
  u: ['yiqtol', 'ind'],
  // 祈使式、jussive、cohortative 都是前缀形式一系：外框同 yiqtol，底色标语气（祈使浅红，意愿浅绿，与新约祈愿同色）
  v: ['yiqtol', 'impv'], j: ['yiqtol', 'opt'], h: ['yiqtol', 'opt'],
  r: ['ptcp', 'ptcp'], s: ['ptcp', 'ptcp'], a: ['inf', 'inf'], c: ['inf', 'inf'],
};

/**
 * 词法码里的动词形式字母。本库的 cohortative 写成 `c` 加人称（`HVqc1cs`），与不定式附属形 `HVqcc` 同字母，
 * 这里按后面跟不跟人称换成 `h`；不是动词时返回空串。
 */
function hebrewFormCode(morph: string): string {
  const m = morph.match(/^[HA]V\w(\w)(\d)?/);
  if (!m) return '';
  return m[1] === 'c' && m[2] ? 'h' : m[1];
}

/**
 * 希伯来、亚兰动词的形式与语气：`HVqw3ms` → wayyiqtol、直说；`HVqv2ms` → 祈使；`HVqj3ms` → jussive（意愿）。
 * 与新约共用 data-tense、data-mood：限定动词的字色 wayyiqtol 同不定过去（墨），qatal 同完成（红），yiqtol 同将来（绿），weqatal 同现在（蓝）；分词画棕色外框。
 */
export function hebrewVerb(morph: string): { tense: HebrewForm | null; mood: GreekMood | null } {
  const form = HEBREW_FORMS[hebrewFormCode(morph)];
  return form ? { tense: form[0], mood: form[1] } : { tense: null, mood: null };
}

export type GreekCase = 'nom' | 'gen' | 'dat' | 'acc' | 'voc';
export type GreekTense = 'pres' | 'impf' | 'fut' | 'aor' | 'perf' | 'plpf';
export type GreekMood = 'ind' | 'subj' | 'opt' | 'impv' | 'inf' | 'ptcp';
/** 语态按形式：异态动词也照形式标（D 中间异态 → mid，O 被动异态 → pass，N、E 中被同形 → midpass）。 */
export type GreekVoice = 'mid' | 'pass' | 'midpass';

const CASES: Record<string, GreekCase> = { N: 'nom', G: 'gen', D: 'dat', A: 'acc', V: 'voc' };
const TENSES: Record<string, GreekTense> = { P: 'pres', I: 'impf', F: 'fut', A: 'aor', R: 'perf', L: 'plpf' };
const MOODS: Record<string, GreekMood> = { I: 'ind', S: 'subj', O: 'opt', M: 'impv', N: 'inf', P: 'ptcp' };
const VOICES: Record<string, GreekVoice> = { M: 'mid', D: 'mid', P: 'pass', O: 'pass', N: 'midpass', E: 'midpass' };

/**
 * Robinson 词法码里的格、时态、语气：`N-DSF`、`P-1GP`（人称代词先写人称）、`S-1SGSN`（物主代词先写所有者的人称、数）、
 * `V-2AAP-NSM`（第二不定过去式分词，格在末段）。不变格的词（`A-NUI`）没有格。
 */
/**
 * 新约的时间、条件从句：引导它的连词（在本句谓语之前）按 Louw-Nida 义项看——
 * 时间：ὅτε、ὅταν、ἐπάν，或 ὡς、ἐπειδή、ἐάν、καθώς 取 67 域（徒 9:23a ὡς 67.45「当…时」；8:32c ὡς 64.12 是比较，不算）；
 * 条件：89.65–89.68（εἰ、ἐάν「若」；10:18b εἰ 90.26「是否」是间接问句，不算）。ἕως、πρίν 这类说的是动作本身的时限，不算。
 */
const ALWAYS_TEMPORAL = /^G(3753|3752|1875)/;
const TEMPORAL_IF_SENSE = /^G(5613|1894|1437|2531)/;
export function isFrameClause(words: Array<Pick<Token, 'id' | 'strong' | 'sense'>>, verbRange: string | null): boolean {
  const verbFirst = verbRange ? parseTokenRanges(verbRange)[0][0] : undefined;
  return words.some((word) => {
    if (verbFirst !== undefined && word.id >= verbFirst) {
      return false;
    }
    const senses = (word.sense ?? '').split(/\s+/);
    return ALWAYS_TEMPORAL.test(word.strong)
      || (TEMPORAL_IF_SENSE.test(word.strong) && senses.some((sense) => sense.startsWith('67.')))
      || senses.some((sense) => /^89\.6[5-8]$/.test(sense));
  });
}

export function greekMorph(morph: string): { gcase: GreekCase | null; tense: GreekTense | null; mood: GreekMood | null; voice: GreekVoice | null } {
  // 两个词合写的（κἀκείνους `CONJ + D-APM`）：取带格或时态的那一段
  if (morph.includes(' + ')) {
    const parts = morph.split(' + ').map(greekMorph);
    return parts.find((part) => part.gcase || part.tense) ?? parts[0];
  }
  const verb = morph.match(/^V-2?([PIFARL])([A-Z])([ISOMNP])(?:-([NGDAV])?)?/);
  if (verb) {
    return {
      gcase: verb[3] === 'P' ? CASES[verb[4] ?? ''] ?? null : null, tense: TENSES[verb[1]], mood: MOODS[verb[3]], voice: VOICES[verb[2]] ?? null,
    };
  }
  const nominal = morph.match(/^[NARCDTKIXQFS]-(?:[123][SP](?=[NGDAV][SP]))?(?:[123](?=[NGDAV]))?([NGDAV])[SP][MFN]?(?:-|$)/)
    ?? morph.match(/^P-(?:[123])?([NGDAV])[SP]/);
  return { gcase: nominal ? CASES[nominal[1]] : null, tense: null, mood: null, voice: null };
}

/**
 * 成分块：主语、谓语取自分析；句首连词按词法认出。其余的词按 Macula 短语树分成宾语、间接宾语、状语、表语等，
 * 每个成分一块；谓语不在短语树上时，相邻的词合成一块，不标角色。
 * pauses：每个词之后能否换行、停顿多强（页面按实际排版宽度在停顿最强处切行）。
 * indents：某词起头的一行缩进几级（嵌入的分词短语、关系从句缩进一级），没有缩进时省略。
 * slots：嵌在本句中间的子句的占位符，插在 wordIds[at] 之前（at = wordIds.length 时在块末）；
 * id 供连线定位，pause 是占位符之后的停顿（占位符前面的词与它相连，不断开）。
 */
export type ChipRole = 's' | 'v' | 'o' | 'o2' | 'io' | 'adv' | 'p' | 'conj' | 'appos';
export type DiagramSlot = { id: string; at: number; clauseIds: string[]; pause?: number };
/** fronted：旧约里排在谓语之前的实词成分（宾语、状语、主语前置），多为焦点、对比或话题。 */
/** apposOf：同位语块所配对的成分块（同一子句 chips 里的下标）。 */
export type DiagramChip = { role: ChipRole | null; wordIds: string[]; pauses?: number[]; indents?: number[]; slots?: DiagramSlot[]; fronted?: true; apposOf?: number };

/** 词后不能断（词缀、maqqef 相连）。 */
export const PAUSE_JOINED = -1;
/** 子句分析 br 指定的换行：必断。 */
export const PAUSE_FORCED = 9;
/** 长块里并列连词之前：块排不下时最先在这里断，排得下就不断。 */
export const PAUSE_COORD = 8;
/** 长块里嵌入子句（分词短语、关系从句）的前后：仅次于并列连词；断在这里时，嵌入子句那几行缩进。 */
export const PAUSE_EMBED = 7;

/**
 * 希伯来文停顿重音的强弱（越大停顿越强）。同一级里把“远分”排在“近分”之前：
 * tipcha 只给 atnach / silluq 前的最后一段再分，低于 zaqef；pashta、zarqa、yetiv、tevir 是 zaqef、segolta 前的近分，低于 revia。
 * atnach 4；segolta、shalshelet、zaqef 3.5；tipcha 3；revia 2.5；zarqa、pashta、yetiv、tevir 2；
 * geresh、gershayim、pazer、telisha gedola、legarmeh（paseq）1。
 */
const HEBREW_PAUSE: Array<[RegExp, number]> = [
  [/\u0591/, 4],
  [/[\u0592\u0593\u0594\u0595]/, 3.5],
  [/\u0596/, 3],
  [/\u0597/, 2.5],
  [/[\u0598\u05AE\u0599\u059A\u059B]/, 2],
  [/[\u059C\u059D\u059E\u059F\u05A0\u05A1\u05C0]/, 1],
];

/** 一个词之后的停顿强度：句末、分句标点最强；旧约再看停顿重音；新约逗号次之；其余 0（可断，但不优先）。 */
function pauseAfter(word: Pick<Token, 'surface' | 'after'>, isOT: boolean): number {
  if (word.after === '') {
    return PAUSE_JOINED;
  }
  if (/[.;;·׃!?]/.test(word.after)) {
    return 6;
  }
  if (/[,，׀]/.test(word.after)) {
    return isOT ? 1 : 5;
  }
  return isOT ? (HEBREW_PAUSE.find(([pattern]) => pattern.test(word.surface))?.[1] ?? 0) : 0;
}

/**
 * 块内每个词之后的停顿强度；br 指定的词为 PAUSE_FORCED。
 * 旧约一个词常拆成几个语素（בּ֔ + וֹ），maqqef 又把几个词连成一个重音单位（וְכָל־ח֖וּם）：
 * 重音按整个单位算，停顿记在单位的最后一个语素后；单位内部（语素之间、maqqef 后）不断。
 */
export function chipPauses(words: Array<Pick<Token, 'id' | 'surface' | 'after'>>, isOT: boolean, manual: Set<string> = new Set()): number[] {
  let unit = '';
  return words.map((word) => {
    unit += word.surface;
    const inside = word.after === '' || (isOT && word.after === '־');
    const pause = manual.has(word.id) ? PAUSE_FORCED : inside ? PAUSE_JOINED : pauseAfter({ surface: unit, after: word.after }, isOT);
    if (!inside) {
      unit = '';
    }
    return pause;
  });
}

export type DiagramRecord = { tag: string; text: string };

export type DiagramClause = {
  id: string;
  /** 范围内的母句；母句不在范围内时为 null（作为一棵树的根）。 */
  parentId: string | null;
  label: string;
  link: string | null;
  /** 框头的一句：子句的译文（补词段带 added）。 */
  gist: DiagramText;
  status: ClauseEntity['status'];
  /** 待复核（needs-review）的原因：模型推翻 Macula 的理由（seedDiff）与被推翻的检查；其余状态为 null。框头「待复核」悬停显示。 */
  review: { seedDiff: string | null; reasons: string[] } | null;
  /** 对照纠错里这一句还没处理（open）的差异，每条一行；框头「对照有异」悬停显示。没有时不给。 */
  compare?: string[];
  /** 旧约句型展示码（WayX、XQtl、NmCl…）；新约为空。 */
  type: string;
  /** 新约：谓语动词的时态与语气，如 `aor-ind`；没有动词谓语时为 null。 */
  ntForm: string | null;
  /** 新约：承前省略动词的并列句（徒 16:11c、12a 承 11b 的 εὐθυδρομήσαμεν），动词所在的那一句；ntForm 取那个动词。其余为 null。 */
  gapFrom: string | null;
  chips: DiagramChip[];
  /** 连线起点（本句首词）与终点（母句中被修饰的词；修饰一段时取首词）。 */
  fromWordId: string;
  targetWordId: string | null;
  /** 母句中被修饰的全部词（modifies 是一段时不止一个，如 Πέτρον καὶ Ἰωάννην），都加下划线。 */
  targetWordIds: string[];
  /** 嵌在母句中间时，连线指向母句里的占位符（DiagramSlot.id）。 */
  targetSlot: string | null;
  /** 修饰整个母句（独立属格）：连线指到母句框的起始一侧，不指某个词，targetWordId 为 null。 */
  wholeClause: boolean;
  /** 嵌在母句中间、紧挨在所修饰动词前面的分词句（连同它下面的从句）不放占位符，排在这个子句（母句）的上方；其余为 null。 */
  above: string | null;
  /** 逻辑关系（与句法挂接分开画）：关系名与关联的子句（范围内的）。 */
  /** 在母句里充当什么（宾语、主语、表语、引语、定语）：结构图标在连线上；状语等其余从句为 null。 */
  wireLabel: string | null;
  /** line：是否画逻辑虚线。关联的是一大段（超过 LOGIC_LINE_MAX 句，如徒 13:38a οὖν 总结 32a–37b 整段论证）时不画，只在框头写出关系。 */
  logic: { relation: string; label: string; targetIds: string[]; targetText: string; note: string | null; line: boolean } | null;
  /** 叙事主线的人工判断（覆盖按动词形式的默认）；没有判断时为 null。 */
  mainline: boolean | null;
  /** 旧约：同根不定式独立形强调动词（מוֹת תָּמוּת、וַתִּבְכֶּה בָכֹה）时，不定式与限定动词的词 id；没有时为空。 */
  cognate: string[];
  /** 分析与译文里已有的备注、其他读法。 */
  records: DiagramRecord[];
  /** 本子句开始新段落（译文的 paraTitle）：title 为段前小标题，没有为 null；不是段首为 null。 */
  paragraph: DiagramParagraph | null;
};

export type DiagramParagraph = { title: string | null };

/**
 * 带补词标记的中文：added 段是原文没有、译者补出的词，note 是补词说明；aside 是图上的说明（「（合译）」），不是译文，复制时去掉。
 * 页首段落的译文另带译注：wordNote 是这段文字所译实词的译法说明（rendering 的 note），wordSource 是那个实词的原文；marker 是子句末尾的注标（text 为空），
 * note 是整句的说明与落不到文字上的译法说明（译作 ∅ 的词）。
 */
export type DiagramText = Array<{
  text: string; added?: true; note?: string; aside?: true; wordNote?: string; wordSource?: string; marker?: true;
  /** 短注：显示成译文里的括号（text 为空，不算译文、不占位置，复制时不带）。 */
  brief?: string;
  /** 节的译文片段来自哪一行译文（`${bcv}${sub}`）、在该行纯文本里从哪起：对照阅读里选中译文改译时据此定位。 */
  row?: string; at?: number;
  /**
   * 词级对照（diagram-align.ts）：w 是这段中文所译的原文词 id，g 是由哪些词的语法带出（复数的「们」、完成体的「了」等），
   * 都是空格分隔；gk 是语法的来源（复数、属格、完成体…，「、」分隔）。没有对照的不给。
   */
  w?: string; g?: string; gk?: string;
}>;

/**
 * 一节的原文与译文。paragraphs：本节译文的段首（可在节中）：wordId 为段首子句的首词，
 * at 为译文从 translation 的第几段起属于新段。
 * sourceStarts：原文自己的段首词（旧约是抄本的开放段 פ，新约是分段数据），原文只按它断段、不跟译文走；新约没有分段数据时不给，原文才退回 paragraphs 的 wordId。
 * through：合译跨到后面的节、那几节自己没有译文时（徒 15:17c–18a，18 节整节并进 17 节），译文译到的最后一节的 bcv；
 * 阅读时把这几节并成一组，标「17-18」。
 * lines：新约引诗的排法（diagram-cite.ts），没有引诗时不给。
 */
export type DiagramVerse = {
  bcv: number;
  verse: number;
  wordIds: string[];
  translation: DiagramText;
  paragraphs: Array<DiagramParagraph & { wordId: string; at: number }>;
  sourceStarts?: string[];
  through?: number;
  lines?: DiagramVerseLine[];
};

/** 译文分段 → DiagramText：去掉换行，只留补词的说明（主译理由在详情的记录里）；按词级对照切开，各段带所译的原文词（w）。 */
function diagramText(segments: Segment[], cover: WordCell[]): DiagramText {
  const parts: DiagramText = [];
  let offset = 0;
  for (const segment of segments) {
    const cuts = coverCuts(cover, offset, offset + segment.text.length);
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const text = segment.text.slice(cuts[i] - offset, cuts[i + 1] - offset).replace(/\s*\n\s*/g, '');
      if (text) {
        parts.push({
          text,
          ...(segment.styleName === ADDED_STYLE ? { added: true as const, ...(segment.note ? { note: segment.note } : {}) } : {}),
          ...cellFields(cover[cuts[i]]),
        });
      }
    }
    offset += segment.text.length;
  }
  return parts;
}

/**
 * 常见的说明不算译注，只列在详情里（「用词（常规）」），框头不计数，词下与页首译文都不标。常见指：
 * 过渡用的 וַיְהִי / וְהָיָה（הָיָה 的 wayyiqtol、weqatal 第三人称阳性单数）译作 ∅；
 * 同一个词同样译法反复写说明的——全卷 COMMON_NOTE_BOOK 处以上（年龄的 בֶּן、בֵּין…וּבֵין 只译一处“之间”），
 * 或本图范围里 COMMON_NOTE_RANGE 处以上（创 37 章十几处“哥哥们”的复数说明）。
 */
function transitionalHayah(rendering: { tokens: string; zh: string }, tokenById: Map<string, Pick<Token, 'strong' | 'morph'>>): boolean {
  if (rendering.zh !== '∅') {
    return false;
  }
  const [first, last] = parseTokenRanges(rendering.tokens)[0];
  const token = tokenById.get(first);
  return first === last && token !== undefined && /^H1961/.test(token.strong) && /^HVq[wq]3ms/.test(token.morph);
}

/** 带说明的译法的归类键：首词的 Strong 号 + 译法。 */
export function noteKey(rendering: { tokens: string; zh: string }, tokenById: Map<string, Pick<Token, 'strong'>>): string | null {
  const strong = tokenById.get(parseTokenRanges(rendering.tokens)[0][0])?.strong;
  return strong ? `${strong}|${rendering.zh}` : null;
}

export const COMMON_NOTE_BOOK = 5;
export const COMMON_NOTE_RANGE = 3;

type RenderingLike = { tokens: string; zh: string; note?: string };

/** 与前一个词合译成同一个译法（只在前一个词写一次）。 */
function samePhrase(word: DiagramWord | undefined, previous: DiagramWord | undefined): boolean {
  return !!word?.phrase && word.phrase === previous?.phrase && word.rendering === previous.rendering;
}

/** 说明里的译法：rendering 写 ∅ 表示这个词有意不译，写成「（不译）」，其余加引号。 */
const renderedAs = (zh: string) => (zh === '∅' ? '（不译）' : `“${zh}”`);

/**
 * 给读者看的整句说明。几句合译（translationSpan > 1）时，整句的 note 是提交时要求写的合并理由（嵌入子句译成前置定语、
 * 断开会切在哪两个成分之间），不是译注，返回空；有其他译法时 note 是主译的取舍理由，照常算译注。
 * 合并理由写在 log 里的（分出 log 以后的译文），note 就是给读者的说明，照常算译注。
 */
function readerNote(text: ClauseText, segments: Segment[]): string {
  return text.translationSpan > 1 && text.alternatives.length === 0 && !clauseLog(segments) ? '' : clauseNote(segments);
}

/**
 * 页首段落的译文：在 diagramText 之外把译注标上去。有说明的译法按 at 定位，落在对应文字上（wordNote，跨补词段时分开标）；
 * 整句的说明与定位不到的译法说明（译作 ∅、at 缺失或与 zh 对不上）合成一个注标，放在这个子句译文的末尾。
 */
/** 一个 rendering 所译的原文：范围内各词按原文连写（语素、maqqef 相连处不加空格），隔开的几段用「…」连接。 */
function surfaceOf(range: string, tokens: Token[]): string {
  return parseTokenRanges(range).map(([first, last]) => tokens.filter((token) => token.id >= first && token.id <= last)
    .map((token, index, list) => token.surface + (index < list.length - 1 ? token.after : '')).join('').trim()).filter(Boolean).join(' … ');
}

function annotatedText(text: ClauseText, tokens: Token[], cover: WordCell[], routine: (rendering: RenderingLike) => boolean): DiagramText {
  const segments = parseFormatted(text.formatted);
  const plain = segments.map((segment) => segment.text).join('');
  const marks: Array<{ start: number; end: number; note: string; source: string }> = [];
  const loose: string[] = [];
  const reason = readerNote(text, segments);
  if (reason) {
    loose.push(reason);
  }
  for (const rendering of text.renderings) {
    if (!rendering.note || routine(rendering)) {
      continue;
    }
    if (rendering.at !== undefined && plain.slice(rendering.at, rendering.at + rendering.zh.length) === rendering.zh) {
      marks.push({ start: rendering.at, end: rendering.at + rendering.zh.length, note: rendering.note, source: surfaceOf(rendering.tokens, tokens) });
    } else {
      loose.push(`${surfaceOf(rendering.tokens, tokens)}${renderedAs(rendering.zh)}：${rendering.note}`);
    }
  }
  const briefs = briefPlaces(text);
  const parts: DiagramText = [];
  let offset = 0;
  for (const segment of segments) {
    const end = offset + segment.text.length;
    const cuts = [...new Set([...coverCuts(cover, offset, end), ...[...marks.flatMap((mark) => [mark.start, mark.end]), ...briefs.keys()].filter((at) => at > offset && at < end)])]
      .sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const piece = segment.text.slice(cuts[i] - offset, cuts[i + 1] - offset).replace(/\s*\n\s*/g, '');
      const covering = marks.filter((mark) => mark.start <= cuts[i] && mark.end >= cuts[i + 1]);
      const wordNote = covering.map((mark) => mark.note).join('；');
      const wordSource = covering.map((mark) => mark.source).join(' ');
      if (piece) {
        parts.push({
          text: piece,
          row: `${text.bcv}${text.sub}`,
          at: cuts[i],
          ...(segment.styleName === ADDED_STYLE ? { added: true as const, ...(segment.note ? { note: segment.note } : {}) } : {}),
          ...(wordNote ? { wordNote, wordSource } : {}),
          ...cellFields(cover[cuts[i]]),
        });
      }
      const brief = briefs.get(cuts[i + 1]);
      if (brief && cuts[i + 1] > cuts[i]) parts.push({ text: '', brief });
    }
    offset = end;
  }
  if (loose.length > 0) {
    // 注标放在句末标点前（“……地。”→“……地注。”）
    const last = parts.at(-1);
    const tail = last && !last.added && !last.wordNote ? last.text.match(/[，。；：、！？”’」』）]+$/)?.[0] : undefined;
    if (last && tail) {
      last.text = last.text.slice(0, -tail.length);
      parts.push({ text: '', marker: true, note: loose.join('；') }, { text: tail, row: last.row, at: last.at! + last.text.length });
      if (!last.text) {
        parts.splice(parts.indexOf(last), 1);
      }
    } else {
      parts.push({ text: '', marker: true, note: loose.join('；') });
    }
  }
  return parts;
}

/**
 * 备注里的内部编号换成读者看得懂的写法：子句 id（`1039003d`、`44007018b`）写成「章:节+字母」（`39:3d`），
 * 词 id（`o010390030041`、`n44007018004`）写成那个词的原文。模型写 note 时常照抄 briefing 里的 id。
 */
export function readableIds(text: string, tokenById: Map<string, Pick<Token, 'surface'>>): string {
  return text
    .replace(/(?<![\w-])([on]\d{11,12})(?![\w])/g, (id) => tokenById.get(id)?.surface ?? id)
    .replace(/(?<![\w-])(\d{7,8})([a-z]{1,2})(?![\w])/g, (whole, bcv: string, sub: string) => {
      const value = Number(bcv);
      return `${Math.floor(value / 1000) % 1000}:${value % 1000}${sub}`;
    });
}

export type DiagramLexiconEntry = { source: string; lemma: string; gloss: string; definition: string };

export type DiagramData = {
  title: string;
  isOT: boolean;
  /** 新约叙事书卷（福音书、使徒行传、启示录）：顶层主句按时态串成主线。 */
  narrative: boolean;
  verses: DiagramVerse[];
  words: Record<string, DiagramWord>;
  clauses: DiagramClause[];
  lexicon: Record<string, DiagramLexiconEntry[]>;
  /** 诗行与修辞结构（poetry.json）；没有时不给。 */
  poetry?: DiagramPoetry;
};

export type DiagramInput = {
  title: string;
  isOT: boolean;
  clauses: ClauseEntity[];
  texts: ClauseText[];
  tokens: Token[];
  morphExpansion: (code: string) => string | null;
  /** 新约词在 Macula 短语树上的位置（成分分块、块内折行用）；不给时按旧写法分块。 */
  syntax?: Map<string, TokenSyntax>;
  narrative?: boolean;
  /** 全卷里常见的说明（noteKey，写了 COMMON_NOTE_BOOK 处以上）；不给时只按本图范围算。 */
  commonNotes?: Set<string>;
  /** 存好的词级对照（alignment.json，行键 → 每字对照）；没有或与译文长度对不上的行现算。 */
  alignments?: Map<string, WordCell[]>;
  /** 新约引诗的排法（db.verseLinesInRange）。 */
  verseLines?: VerseLine[];
  /** 原文的段首词：旧约 masoreticStarts，新约 db.paragraphsInRange；新约没有分段数据时不给。 */
  sourceStarts?: string[];
};

const KIND_ZH: Record<string, string> = { textual: '异文', punctuation: '断句', syntax: '句法', lexical: '词义', other: '其他' };

/** 句首连词：连词本身（希伯来含连续式的 וְ），以及条件词、希伯来关系词；介词 + 关系代名词（ἄχρι οὗ、ἐν ᾧ）也算。 */
function isConnector(token: Token, next: Token | undefined, isOT: boolean): boolean {
  if (isOT) {
    return /^[HA](C|c|Tr|Tc)$/.test(token.morph);
  }
  if (token.morph === 'CONJ' || token.morph === 'COND') {
    return true;
  }
  return token.morph === 'PREP' && next !== undefined && next.morph.startsWith('R-');
}

/** 名词性的词：被它修饰的从句是定语。 */
function isNominal(token: Token, isOT: boolean): boolean {
  return isOT ? /^[HA](N|A|P|S)/.test(token.morph) : /^[NARPDSFKQX]-/.test(token.morph);
}

function idsInRange(range: string | null, words: Token[]): Set<string> {
  if (!range) {
    return new Set();
  }
  const segments = parseTokenRanges(range);
  return new Set(words.filter((word) => segments.some(([first, last]) => word.id >= first && word.id <= last)).map((word) => word.id));
}

/** Macula 的成分角色；希伯来文的介词短语角色 pp 按状语显示。 */
/** 充当母句论元的子句：连线上的标签与说明行（新约，按 Macula 的 role）。 */
const ARGUMENT_LABELS = { o: { role: '宾语' }, o2: { role: '宾语' }, s: { role: '主语' }, p: { role: '表语' } } as const;

const MACULA_ROLES: Record<string, ChipRole> = { s: 's', v: 'v', vc: 'v', o: 'o', o2: 'o2', io: 'io', adv: 'adv', pp: 'adv', p: 'p' };

/** 连词：新约 CONJ，旧约 HC/Hc（含连续式 וַ）。 */
const isConjunction = (token: Token, isOT: boolean) => (isOT ? /^[HA][Cc]$/.test(token.morph) : token.morph === 'CONJ');
/** 后置连词（ἦν τε ὑποστρέφων）不在句首，它前面不是并列的断点。 */
const POSTPOSITIVE = new Set(['γάρ', 'δέ', 'τε', 'οὖν', 'μέν'].map((lemma) => lemma.normalize('NFC')));
const isPostpositive = (token: Token, isOT: boolean) => !isOT && POSTPOSITIVE.has(token.lemma.normalize('NFC'));

/** 短语树：每个结点覆盖范围内的哪些词（判断一个短语是否整个落在子句里）。 */
function nodeWords(syntax: Map<string, TokenSyntax>): Map<number, Set<string>> {
  const result = new Map<number, Set<string>>();
  for (const [id, { path }] of syntax) {
    for (const node of path) {
      result.set(node.id, (result.get(node.id) ?? new Set()).add(id));
    }
  }
  return result;
}

/**
 * 没有动词、也没有主语的子句在短语树上的子句结点：覆盖本句词最多的 cl 结点，一样多时取最深的
 * （徒 16:11c τῇ δὲ ἐπιούσῃ εἰς Νέαν πόλιν 是 ADV-ADV，δέ 在它外面；12a κἀκεῖθεν εἰς Φιλίππους 的 ADV-ADV 里还套着 12b 的关系从句）。
 * 返回结点所在的祖先链与位置；没有时为 null。
 */
function ownClauseNode(words: Token[], syntax: Map<string, TokenSyntax>, covered: Map<number, Set<string>>): { path: SyntaxNode[]; index: number } | null {
  // 句首连词（δέ、καί）常挂在并列结点上，不在子句结点里，不算；旧约的关系词（אֲשֶׁר）同理，挂在子句结点之上的 relCL，
  // 算进去就会取到母句的结点，介词短语成了母句的主语、宾语（撒上 30:2b אֲשֶׁר־בָּהּ、30:4b אֲשֶׁר־אִתּוֹ 应是表语）
  const inClause = new Set(words.filter((word) => !isConjunction(word, false) && !isConjunction(word, true) && !/^[HA]Tr$/.test(word.morph)).map((word) => word.id));
  let best: { path: SyntaxNode[]; index: number } | null = null;
  let size = 0;
  for (const word of words) {
    const path = syntax.get(word.id)?.path ?? [];
    path.forEach((node, index) => {
      const count = [...covered.get(node.id) ?? []].filter((id) => inClause.has(id)).length;
      if (node.cls === 'cl' && (count > size || (count === size && best && index > best.index))) {
        best = { path, index };
        size = count;
      }
    });
  }
  return best;
}

/**
 * 承前省略动词的并列句（gapping）：本句没有动词，短语树上与前面最近一个有限定动词的同级句并列
 * （徒 16:11b εὐθυδρομήσαμεν εἰς Σαμοθρᾴκην, 11c τῇ δὲ ἐπιούσῃ εἰς Νέαν πόλιν, 12a κἀκεῖθεν εἰς Φιλίππους：
 * Macula 把 11c、12a 两个 ADV-ADV 与 11b 放在同一个 CLaCL 下）。返回动词所在的那一句；不是时为 null。
 * 两句的子句结点往上到共同祖先之间只经过子句或无类的并列结点；共同祖先就是那一句动词的子句结点时，本句是它的成分，不算。
 */
function gapSource(clause: ClauseEntity, clauses: ClauseEntity[], wordsOf: Map<string, Token[]>, syntax: Map<string, TokenSyntax>,
  covered: Map<number, Set<string>>): ClauseEntity | null {
  if (clause.verbRange) {
    return null;
  }
  const own = ownClauseNode(wordsOf.get(clause.id) ?? [], syntax, covered);
  const source = clauses.filter((item) => item.parentId === clause.parentId && item.verbRange && item.lastWordId < clause.firstWordId)
    .sort((a, b) => a.firstWordId.localeCompare(b.firstWordId)).at(-1);
  if (!own || !source) {
    return null;
  }
  // 只认限定动词：前面是分词、不定式时（徒 18:18c ἀποταξάμενος 后的 18d καὶ σὺν αὐτῷ …，省的是母句 ἐξέπλει），多半不是承它省略
  const verbId = [...idsInRange(source.verbRange, wordsOf.get(source.id) ?? [])][0] ?? '';
  const mood = greekMorph(wordsOf.get(source.id)?.find((word) => word.id === verbId)?.morph ?? '').mood;
  if (!mood || mood === 'ptcp' || mood === 'inf') {
    return null;
  }
  const verbPath = syntax.get(verbId)?.path;
  const verbNode = verbPath?.map((node) => node.cls).lastIndexOf('cl') ?? -1;
  if (!verbPath || verbNode < 0) {
    return null;
  }
  let common = 0;
  while (common <= own.index && common < verbPath.length && own.path[common].id === verbPath[common].id) {
    common += 1;
  }
  // common：第一个不同的位置；共同祖先在 common - 1
  if (common === 0 || common - 1 >= verbNode || common - 1 >= own.index) {
    return null;
  }
  const between = own.path.slice(common, own.index);
  return between.every((node) => node.cls === 'cl' || !node.cls) ? source : null;
}

/**
 * 每个词归入哪个成分：谓语（名词句没有谓语时取主语）所在的子句结点 C（Macula class=cl）下的直属成分各成一组，角色取 Macula 的 role；
 * 不在 C 之下的词（前置的冠词、悬垂话题）取整个落在本子句里、又不含 C 的最高短语成组。
 * 谓语、主语都没有（承前省略动词的并列句）时取 ownClauseNode；都找不到时返回 null。
 */
function constituentsOf(words: Token[], verbId: string | undefined, syntax: Map<string, TokenSyntax>, covered: Map<number, Set<string>>):
  Array<{ key: string; role: ChipRole | null }> | null {
  const anchored = verbId ? syntax.get(verbId)?.path : undefined;
  const own = anchored ? null : ownClauseNode(words, syntax, covered);
  const verbPath = anchored ?? own?.path;
  const cIndex = own ? own.index : verbPath ? verbPath.map((node) => node.cls).lastIndexOf('cl') : -1;
  if (!verbPath || cIndex < 0) {
    return null;
  }
  const clauseNode = verbPath[cIndex];
  const aboveClause = new Set(verbPath.slice(0, cIndex + 1).map((node) => node.id));
  const inClause = new Set(words.map((word) => word.id));
  const roleOf = (value: string | null) => MACULA_ROLES[value ?? ''] ?? null;
  const groups = words.map((word): { key: string; role: ChipRole | null } | null => {
    const own = syntax.get(word.id);
    if (!own) {
      return null;
    }
    const k = own.path.findIndex((node) => node.id === clauseNode.id);
    if (k === own.path.length - 1) {
      return { key: `w${word.id}`, role: roleOf(own.role) };
    }
    if (k >= 0) {
      return { key: `n${own.path[k + 1].id}`, role: roleOf(own.path[k + 1].role) };
    }
    const outer = own.path.find((node) => !aboveClause.has(node.id) && [...covered.get(node.id) ?? []].every((id) => inClause.has(id)));
    return outer ? { key: `n${outer.id}`, role: roleOf(outer.role) } : { key: `w${word.id}`, role: roleOf(own.role) };
  });
  return placeOffTree(words, groups);
}

type Constituent = { key: string; role: ChipRole | null };

/**
 * 给不在短语树上的词定成分。正文照 NA28 / UBS5，Macula 的短语树照 SBL，两边有出入时这些词没有标注，按词法归属：
 * - 冠词、介词管后面的词，随后一个成分（提后 3:15 ἀπὸ βρέφους | [τὰ] ἱερὰ γράμματα，约 6:39 αὐτὸ | [ἐν] τῇ ἐσχάτῃ ἡμέρᾳ）；
 *   介词短语整个不在树上的自成状语（路 9:62 [πρὸς αὐτόν]），后面接着树上的属格时随它（路 23:42 εἰς τὴν βασιλείαν σου）；
 * - 宾格冠词把后面的介词短语名词化时，整个是宾语，不是状语（徒 19:8c πείθων [τὰ] περὶ τῆς βασιλείας τοῦ θεοῦ）；
 * - 其余的随前一个成分，句首的随后一个；前一个是谓语、这个词又不是动词、连词、小品词、副词时随后一个
 *   （徒 16:12b ἐστὶν πρώτη μερίδος …：NA28 的 πρώτη SBL 作 πρώτης，属表语，不属谓语）；
 * - 但名词、代词、形容词（属格除外）不并进介词短语的前头，也不并进格不同的成分，自成一块，宾格名词、代词作宾语
 *   （可 2:10c [ἁμαρτίας] ἐπὶ τῆς γῆς，约 2:24 [αὐτὸν] αὐτοῖς）。
 */
function placeOffTree(words: Token[], groups: Array<Constituent | null>): Constituent[] {
  const caseOf = (word?: Token) => (word && /^[NAPTDRFSCKQX]-/.test(word.morph) ? greekMorph(word.morph).gcase : null);
  const isNominal = (word: Token) => /^[NAPD]-/.test(word.morph);
  const leads = (word?: Token) => !!word && (word.morph === 'PREP' || word.morph.startsWith('T-'));
  const placed = [...groups];
  words.forEach((word, index) => {
    if (placed[index] || leads(word)) {
      return;
    }
    // 介词短语整个不在树上
    let start = index;
    while (start > 0 && !groups[start - 1] && leads(words[start - 1])) {
      start -= 1;
    }
    if (words[start].morph === 'PREP' && isNominal(word)) {
      const next = groups[index + 1];
      const phrase = next && caseOf(words[index + 1]) === 'gen' ? next : { key: `w${words[start].id}+`, role: 'adv' as const };
      placed.fill(phrase, start, index + 1);
      return;
    }
    const before = placed.slice(0, start).reverse().find(Boolean);
    const afterAt = groups.findIndex((group, at) => at > index && group);
    const after = afterAt < 0 ? undefined : groups[afterAt]!;
    const toNext = before?.role === 'v' && after && !/^(V|CONJ|PRT|ADV)/.test(word.morph);
    const target = (toNext ? after : before ?? after) ?? { key: `w${word.id}`, role: null };
    const own = caseOf(word);
    if (isNominal(word) && own && own !== 'gen') {
      // 与归入的成分相邻的那个词：介词短语的前头、格不同的名词，都不是一个成分
      const near = target === after ? words[afterAt] : words[start - 1];
      const clash = (item?: Token) => (item === words[afterAt] && item?.morph === 'PREP') || (caseOf(item) !== null && caseOf(item) !== own && caseOf(item) !== 'gen');
      if (near && clash(near)) {
        const following = words[index + 1];
        const joinsNext = after && after !== target && ((afterAt === index + 1 && caseOf(following) === own) || /^(ἢ|ἤ|καὶ|καί)$/.test(words[afterAt].surface.normalize('NFC')));
        placed[index] = joinsNext ? after : { key: `w${word.id}+`, role: own === 'acc' && /^[NP]-/.test(word.morph) ? 'o' : null };
        return;
      }
    }
    placed[index] = target;
  });
  // 冠词、介词：从后往前，随后面的词
  for (let index = words.length - 1; index >= 0; index -= 1) {
    if (placed[index]) {
      continue;
    }
    const next = placed[index + 1];
    placed[index] = next && words[index + 1].morph !== 'CONJ' ? next : { key: `w${words[index].id}`, role: null };
    // 补上宾格冠词的介词短语是宾语；树上只有与格、标作间接宾语的，补上介词后是状语（约 6:39 [ἐν] τῇ ἐσχάτῃ ἡμέρᾳ）
    const role = next?.role === 'adv' && /^T-A/.test(words[index].morph) && words[index + 1].morph === 'PREP' ? 'o'
      : next?.role === 'io' && words[index].morph === 'PREP' ? 'adv' : null;
    if (next && role) {
      placed.forEach((group, at) => {
        if (group?.key === next.key) {
          placed[at] = { ...next, role };
        }
      });
    }
  }
  return placed as Constituent[];
}

/** 每个词在短语树上的祖先链；不在树上的词，冠词、介词借后一个词的，其余借前一个词的（句首借后面的）。 */
function treePaths(ids: string[], syntax: Map<string, TokenSyntax>, morphOf: (id: string) => string): Array<SyntaxNode[] | undefined> {
  const paths = ids.map((id) => syntax.get(id)?.path);
  for (let i = ids.length - 2; i >= 0; i -= 1) {
    if (/^(T-|PREP$)/.test(morphOf(ids[i]))) {
      paths[i] ??= paths[i + 1];
    }
  }
  paths.forEach((path, i) => {
    paths[i] = path ?? paths[i - 1] ?? paths.slice(i).find(Boolean);
  });
  return paths;
}

/** 子句、或带冠词的子句（τοῦ λαλοῦντος…）：块内自成一行、缩进一级。 */
const isClauseNode = (node: SyntaxNode) => node.cls === 'cl';

/**
 * 新约块内按短语树折行（旧约只看停顿重音，不走这里）：相邻两词的最近共同祖先越浅，停顿越强；块较长（超过 6 词）时，
 * 并列连词 καί 之前是首选断点（PAUSE_COORD），其次是嵌入的子句（连同前面的冠词）前后（PAUSE_EMBED），
 * 嵌入子句的几行缩进一级。这些都只是优先断点：块排得下时不断，不把短块切成又窄又高的一列。
 */
/** 新约非强调的属格、与格、宾格人称代词（αὐτοῦ、αὐτῷ、μου、σοι、με…）；ἐμοῦ、ἐμοί、ἐμέ 这类强调形不算。 */
function isLightPronoun(word: Pick<Token, 'surface' | 'morph'>): boolean {
  return /^P-[12]?[GDA]/.test(word.morph) && !/^ἐμ/.test(word.surface.normalize('NFC').toLowerCase());
}

function treeLayout(chipWords: Token[], syntax: Map<string, TokenSyntax>, isOT: boolean): { pauses: number[]; indents: number[] } | null {
  const paths = treePaths(chipWords.map((word) => word.id), syntax, (id) => chipWords.find((word) => word.id === id)!.morph);
  if (paths.some((path) => !path)) {
    return null;
  }
  const ids = paths.map((path) => path!.map((node) => node.id));
  const common = ids.slice(0, -1).map((path, i) => {
    let n = 0;
    while (n < path.length && n < ids[i + 1].length && path[n] === ids[i + 1][n]) {
      n += 1;
    }
    return n;
  });
  const shallowest = Math.min(...common);
  const pauses = chipWords.map((word, i) => {
    // 冠词与它带的名词、分词子句（τοὺς | προκαταγγείλαντας…）不断开，虽然两者的共同祖先最浅；
    // 介词与它的宾语同理（徒 12:12b ἐπὶ | τὴν οἰκίαν… 原在 ἐπί 后折行，介词单独成行）
    if ((word.morph.startsWith('T-') || word.morph === 'PREP') && i < chipWords.length - 1) {
      return PAUSE_JOINED;
    }
    const punct = pauseAfter(word, isOT);
    return i < common.length && punct !== PAUSE_JOINED ? Math.max(punct, Math.max(0, 4 - (common[i] - shallowest))) : punct;
  });
  // 非强调的人称代词（αὐτῷ、μου、σοι…）跟着前一个词，不起新行：徒 13:31a τοῖς συναναβᾶσιν αὐτῷ ἀπὸ…，
  // 原来 αὐτῷ 前后是同级停顿，超宽时一起断，αὐτῷ 独占一行
  chipWords.forEach((word, i) => {
    if (i > 0 && isLightPronoun(word) && pauseAfter(chipWords[i - 1], isOT) === 0) {
      pauses[i - 1] = PAUSE_JOINED;
    }
  });
  const indents = chipWords.map(() => 0);
  const boost = (at: number, level: number) => Math.max(pauses[at], level);
  if (chipWords.length > 6) {
    const blocks = new Map<number, [number, number]>();
    paths.forEach((path, i) => {
      for (const node of path!) {
        if (isClauseNode(node) && !ids[0].includes(node.id)) {
          const [from, to] = blocks.get(node.id) ?? [i, i];
          blocks.set(node.id, [Math.min(from, i), Math.max(to, i)]);
        }
      }
    });
    const seen = new Set<string>();
    for (let [from, to] of blocks.values()) {
      // 子句前紧挨着的冠词（DetCL）一起缩进；外层 DetCL 与里面的子句覆盖同一段，只算一级
      if (!isOT && from > 0 && chipWords[from - 1].morph.startsWith('T-') && ids[from].includes(ids[from - 1].at(-1)!)) {
        from -= 1;
      }
      // 整块就是一个嵌入短语（徒 13:31a τοῖς συναναβᾶσιν…）：没有母句的词与它分行，续行不缩进
      if (seen.has(`${from}-${to}`) || (from === 0 && to === chipWords.length - 1)) {
        continue;
      }
      seen.add(`${from}-${to}`);
      for (let i = from; i <= to; i += 1) {
        indents[i] += 1;
      }
      // 嵌入短语一头有标点、一头没有时，有标点的那头略强（新约逗号 +0.5，旧约按停顿重音），只断那一处，不必两头都断：
      // 徒 16:14a τις γυνὴ ὀνόματι Λυδία, πορφυρόπωλις…，原先两头同级一起断成三行，现在断在逗号处成两行
      for (const at of [from - 1, to]) {
        if (at >= 0 && at < chipWords.length - 1 && pauses[at] !== PAUSE_JOINED) {
          pauses[at] = boost(at, PAUSE_EMBED + Math.max(0, pauseAfter(chipWords[at], isOT)) / 10);
        }
      }
    }
    chipWords.forEach((word, i) => {
      if (i > 0 && isConjunction(word, isOT) && !isPostpositive(word, isOT) && pauses[i - 1] !== PAUSE_JOINED) {
        pauses[i - 1] = boost(i - 1, PAUSE_COORD);
      }
    });
  }
  return { pauses, indents };
}

/**
 * 同位语成对标出（结构图留在原位，用双线连到所配的成分）：
 * - 一个成分块整个是 Macula 的同位结构（Np-Appos）时，按它的直属部分拆开：第一部分保留原成分，其后的是它的同位语
 *   （徒 8:28 宾语 Ἠσαΐαν ｜ 同位语 τὸν προφήτην）。带冠词的分词、关系从句这类部分是定语，不拆；重复冠词带属格、介词短语
 *   而没有自己的中心词（冠词之外没有与它同格的名词、代词、形容词）的部分也是定语，不拆（徒 11:23 τὴν χάριν [τὴν] τοῦ θεοῦ）；
 *   第一部分没有名词、代词，只是修饰后面名词的，也不拆（17:19e ἡ καινὴ αὕτη ｜ ἡ ὑπὸ σοῦ λαλουμένη διδαχή 是一个名词短语）。
 * - 与所配成分隔开的同位语（8:38c 主语 ἀμφότεροι … 同位语 ὅ τε Φίλιππος καὶ ὁ εὐνοῦχος）配给主语块。
 * - 同位结构第一部分的词有的已在前面的块里（16:1b 主语 μαθητής τις 被 ἦν ἐκεῖ 隔开，本块只剩 ὀνόματι Τιμόθεος ｜ υἱὸς …）：
 *   同位语配给前面那块。
 * - 旧约同样按 Macula 的 Np-Appos 拆（创 7:16a 主语 הַבָּאִים ｜ 同位语 זָכָר וּנְקֵבָה מִכָּל־בָּשָׂר；4:9 הֶבֶל ｜ אָחִיךָ）；
 *   直属部分都是单词、没有分层的（יְהוָה אֱלֹהִים）不拆。冠词随名词，不另查有无中心词。
 */
function pairAppositives<T extends DiagramChip>(chips: T[], syntax: Map<string, TokenSyntax>, morphOf: (id: string) => string, isOT: boolean): T[] {
  const headless = (ids: string[]) => {
    if (isOT) {
      return false;
    }
    const article = greekMorph(morphOf(ids[0]));
    return morphOf(ids[0]).startsWith('T-') && article.gcase !== null
      && !ids.slice(1).some((id) => /^[NAPRDSFCKQX]-/.test(morphOf(id)) && greekMorph(morphOf(id)).gcase === article.gcase);
  };
  // 第一部分以冠词开头、只有冠词、形容词、指示词、分词，没有名词、代词：它只是修饰后面那个名词的，整个是一个名词短语，不拆
  // （徒 17:19e ἡ καινὴ αὕτη ἡ ὑπὸ σοῦ λαλουμένη διδαχή，Macula 标作同位结构，中心词 διδαχή 在后一部分）。
  // 不以冠词开头的照拆：21:39b Ἰουδαῖος 修饰前一块的 ἄνθρωπος，Ταρσεύς 是同位语
  const nounless = (ids: string[]) => !isOT && morphOf(ids[0]).startsWith('T-') && ids.every((id) => /^(T|A|D|V|ADV)-/.test(morphOf(id)));
  const out: T[] = [];
  const headOf = new Map<T, T>();
  for (const chip of chips) {
    const paths = treePaths(chip.wordIds, syntax, morphOf);
    const node = !['v', 'conj', 'appos'].includes(chip.role ?? '') && chip.wordIds.length > 1 && paths.every(Boolean)
      ? paths[0]!.find((item) => item.rule === 'Np-Appos' && paths.every((path) => path!.some((other) => other.id === item.id)))
      : undefined;
    const parts: Array<{ key: string; ids: string[]; attributive: boolean }> = [];
    if (node) {
      chip.wordIds.forEach((id, i) => {
        const path = paths[i]!;
        const child = path[path.findIndex((item) => item.id === node.id) + 1];
        const key = child ? `n${child.id}` : 'w';
        const last = parts.at(-1);
        if (last && last.key === key) {
          last.ids.push(id);
        } else {
          parts.push({ key, ids: [id], attributive: !!child && (child.cls === 'cl' || child.rule === 'DetCL') });
        }
      });
    }
    const usable = parts.length > 1 && new Set(parts.map((part) => part.key)).size === parts.length
      && !parts.some((part) => part.attributive) && !parts.slice(1).some((part) => headless(part.ids))
      && !(nounless(parts[0].ids) && parts.slice(1).some((part) => part.ids.some((id) => morphOf(id).startsWith('N-'))));
    if (!usable) {
      out.push(chip);
      continue;
    }
    const head = { ...chip, wordIds: parts[0].ids };
    out.push(head);
    // 第一部分的中心词在前面别的块里（徒 16:1b 主语 μαθητής τις 被 ἦν ἐκεῖ 隔开，本块只剩修饰它的 ὀνόματι Τιμόθεος）：
    // 同位语配给那一块，不配给剩下的修饰语
    const firstPart = parts[0].key;
    const earlier = out.slice(0, -1).find((other) => other.role !== 'conj' && other.wordIds.some((id) => syntax.get(id)?.path?.some((item) => `n${item.id}` === firstPart)));
    for (const part of parts.slice(1)) {
      const appos = { ...chip, role: 'appos' as const, wordIds: part.ids, fronted: undefined };
      delete appos.fronted;
      out.push(appos);
      headOf.set(appos, earlier ?? head);
    }
  }
  const subjectChip = out.find((chip) => chip.role === 's');
  out.forEach((chip) => {
    if (chip.role === 'appos') {
      const head = headOf.get(chip) ?? subjectChip;
      if (head) {
        chip.apposOf = out.indexOf(head);
      }
    }
  });
  return out;
}

function chipsOf(clause: ClauseEntity, words: Token[], isOT: boolean, syntax?: Map<string, TokenSyntax>, covered?: Map<number, Set<string>>): DiagramChip[] {
  const subject = idsInRange(clause.subjectRange, words);
  const verb = idsInRange(clause.verbRange, words);
  // 名词句没有谓语（创 30:33c אֵינֶנּוּ נָקֹד וְטָלוּא …）：以主语定所在的子句结点，否则否定词、表语都分不出来，和先行词连成一块
  // 谓语分几段（两个 wayyiqtol 共用后置主语合成一句，创 30:7 וַתַּהַר עוֹד וַתֵּלֶד בִּלְהָה …）：各段的词按本段动词所在的子句结点分成分，
  // 段界在段首动词前连写的 וַ / וְ；只按第一个动词分，后一个动词那半句会整个并成一块
  const segmentStarts = (clause.verbRange ? parseTokenRanges(clause.verbRange) : [])
    .map(([first, last]) => words.findIndex((word) => word.id >= first && word.id <= last)).filter((index) => index >= 0);
  const joinedConj = (index: number) => isOT && index > 0 && isConjunction(words[index - 1], true) && words[index - 1].after === '';
  const groupsOf = (syntaxMap: Map<string, TokenSyntax>, coveredMap: Map<number, Set<string>>) => {
    const whole = constituentsOf(words, [...verb][0] ?? [...subject][0], syntaxMap, coveredMap);
    if (segmentStarts.length < 2) {
      return whole;
    }
    const perSegment = segmentStarts.map((index) => constituentsOf(words, words[index].id, syntaxMap, coveredMap));
    if (perSegment.some((item) => !item)) {
      return whole;
    }
    const bounds = segmentStarts.map((index) => (joinedConj(index) ? index - 1 : index));
    return words.map((_, index) => perSegment[bounds.reduce((at, bound, k) => (index >= bound ? k : at), 0)]![index]);
  };
  const groups = syntax && covered ? groupsOf(syntax, covered) : null;
  // 后置连词（ὁ γὰρ Μωϋσῆς）夹在同一个成分中间时随成分走
  groups?.forEach((group, index) => {
    const [before, after] = [groups[index - 1], groups[index + 1]];
    if (isConjunction(words[index], isOT) && before && after && before.key === after.key) {
      groups[index] = before;
    }
  });
  // 谓语所在成分里、不在 verbRange 的词（迂说结构中分词带的补语：徒 8:28 ἦν … καθήμενος ἐπὶ τοῦ ἅρματος αὐτοῦ）
  // 留在谓语块里，块内按短语树缩进，看得出它跟着哪个分词，而不是另成一个像全句状语的块
  const verbKeys = new Set(words.flatMap((word, index) => (verb.has(word.id) && groups?.[index]?.role === 'v' ? [groups[index]!.key] : [])));
  // 同位语：分析给的主语之外 Macula 另标作主语、与分析的主语不沾边的主格成分（徒 8:38c κατέβησαν ἀμφότεροι … ὅ τε Φίλιππος καὶ ὁ εὐνοῦχος，
  // 主语是 ἀμφότεροι，句末一串是它的同位语）。与分析的主语共用一个成分的（主语只标了中心词）不算
  // Macula 的主语成分本身是同位结构（Np-Appos）时按它的直属部分分：徒 9:17e ὁ κύριος ἀπέσταλκέν με, Ἰησοῦς … 被谓语隔开，
  // Ἰησοῦς 与分析的主语 ὁ κύριος 在不同部分，是同位语
  const partKeys = words.map((word, index) => {
    const group = groups?.[index];
    const path = syntax?.get(word.id)?.path;
    const k = group && path ? path.findIndex((node) => `n${node.id}` === group.key) : -1;
    return k >= 0 && path![k].rule === 'Np-Appos' && path![k + 1] ? `${group!.key}/n${path![k + 1].id}` : group?.key;
  });
  const subjectKeys = new Set(words.flatMap((word, index) => (subject.has(word.id) && partKeys[index] ? [partKeys[index]!] : [])));
  const apposKeys = new Set(words.flatMap((word, index) => {
    const key = partKeys[index];
    return groups?.[index]?.role === 's' && key && !subjectKeys.has(key) && !subject.has(word.id) && /^[NATRPDKFQ]-N/.test(isOT ? '' : word.morph) ? [key] : [];
  }));
  // wayyiqtol、weqatal 的 וַ / וְ 是动词形式的一部分，与动词同块，不单列为连词（创 30:33a וְעָנְתָה）
  const firstVerb = words.findIndex((word) => verb.has(word.id));
  // 谓语分段时每段动词前的 וַ 都算
  const boundConj = new Set(/^(Way|WQtl)/.test(clause.type)
    ? [firstVerb, ...segmentStarts].filter((index) => index > 0 && joinedConj(index)).map((index) => words[index - 1].id) : []);
  let leading = true;
  const chips: Array<DiagramChip & { key?: string }> = [];
  words.forEach((word, index) => {
    const afterPreposition = !isOT && index > 0 && words[index - 1].morph === 'PREP' && word.morph.startsWith('R-');
    leading = leading && (isConnector(word, words[index + 1], isOT) || afterPreposition);
    const group = groups?.[index];
    // 分析给了主语、谓语时以分析为准，Macula 在别处标的主语、谓语不再算
    const tree = group?.role === 's' && subject.size > 0 ? (apposKeys.has(partKeys[index] ?? '') ? 'appos' : null)
      : group?.role === 'v' && verb.size > 0 ? null : group?.role ?? null;
    const lone = groups && isConjunction(word, isOT) && group?.key === `w${word.id}`;
    const withVerb = group?.role === 'v' && verbKeys.has(group.key);
    const role: ChipRole | null = subject.has(word.id) ? 's' : verb.has(word.id) || boundConj.has(word.id) ? 'v' : leading || lone ? 'conj' : withVerb ? 'v' : tree;
    const key = groups && role !== 's' && role !== 'v' && role !== 'conj' ? group!.key : undefined;
    const last = chips.at(-1);
    // 同一成分的词合成一块；不属于任何成分的零散词（אֵת אֲשֶׁר、句首冠词）相邻的也合成一块
    const loose = (value: string | undefined) => value === undefined || value.startsWith('w');
    if (last && last.role === role && (last.key === key || (role === null && loose(last.key) && loose(key)))) {
      last.wordIds.push(word.id);
    } else {
      chips.push({ role, wordIds: [word.id], key });
    }
  });
  if (syntax) {
    const morphs = new Map(words.map((word) => [word.id, word.morph]));
    chips.splice(0, chips.length, ...pairAppositives(chips, syntax, (id) => morphs.get(id) ?? '', isOT));
  }
  const manual = new Set((clause.br ?? '').split(',').map((id) => id.trim()).filter(Boolean));
  const byId = new Map(words.map((word) => [word.id, word]));
  for (const chip of chips) {
    delete chip.key;
    if (chip.wordIds.length < 2) {
      continue;
    }
    const chipWords = chip.wordIds.map((id) => byId.get(id)!);
    // 旧约块内折行只看停顿重音（chipPauses）；新约按短语树
    const layout = groups && syntax && !isOT ? treeLayout(chipWords, syntax, isOT) : null;
    // 旧约只看停顿重音：分析里的 br（给缩进视图用的换行）不用
    chip.pauses = layout ? layout.pauses.map((pause, i) => (manual.has(chip.wordIds[i]) ? PAUSE_FORCED : pause)) : chipPauses(chipWords, isOT, isOT ? new Set() : manual);
    if (layout?.indents.some((indent) => indent > 0)) {
      chip.indents = layout.indents;
    }
  }
  markFronted(clause, chips, byId, isOT);
  return chips;
}

/**
 * 旧约：子句里有不定式独立形（`HVqaa`），又有同词根的限定动词（qatal、yiqtol、weyiqtol、wayyiqtol、weqatal、祈使、jussive、cohortative），
 * 不论前后，都是强调动词本身（“必定”“痛…”）。返回这几个词的 id。
 */
export function cognateInfinitive(words: Array<Pick<Token, 'id' | 'strong' | 'morph'>>): string[] {
  const root = (strong: string) => strong.replace(/[A-Za-z]+$/, '');
  const absolutes = words.filter((word) => /^[HA]V\wa/.test(word.morph));
  const finite = words.filter((word) => /^[pqiuwhjv]$/.test(hebrewFormCode(word.morph)));
  const pairs = absolutes.flatMap((inf) => {
    const verbs = finite.filter((verb) => root(verb.strong) === root(inf.strong));
    return verbs.length > 0 ? [inf.id, ...verbs.map((verb) => verb.id)] : [];
  });
  return words.map((word) => word.id).filter((id) => pairs.includes(id));
}

/** 旧约限定动词句（qatal、yiqtol、祈使）：动词前的成分才算前置；分词句、名词句、不定式另有常序，不标。 */
const FINITE_OT = /^(XQtl|QtlX|Qtl0|XYqt|YqtX|Yqt0|Impv|qatal|yiqtol|imperative)$/;

/**
 * 旧约限定动词句：谓语块之前、含名词性词（名词、形容词、代词、介词后缀）的成分块记为前置。
 * 疑问代词（מָה、מִי）本就居首，挂在否定词、小品词上的后缀（אֵינֶנּוּ）也不算；连词不含名词性词，自然不算。新约暂不标。
 */
function markFronted(clause: ClauseEntity, chips: DiagramChip[], byId: Map<string, Token>, isOT: boolean): void {
  const verbAt = chips.findIndex((chip) => chip.role === 'v');
  if (!isOT || verbAt < 0 || !FINITE_OT.test(clause.type)) {
    return;
  }
  const weighty = (ids: string[]) => ids.some((id, i) => {
    const { morph } = byId.get(id)!;
    const host = i > 0 ? byId.get(ids[i - 1]) : undefined;
    return isNominal(byId.get(id)!, true) && !/^[HA]Pi/.test(morph) && !(/^[HA]S/.test(morph) && host?.after === '' && /^[HA]T/.test(host.morph));
  });
  for (const chip of chips.slice(0, verbAt)) {
    if (chip.role !== 'conj' && weighty(chip.wordIds)) {
      chip.fronted = true;
    }
  }
}

/**
 * 把嵌入子句的占位符放进成分块：空洞两侧是同一块就放在块内；否则放进含被修饰词的那一块（前一块的末尾或后一块的开头）；
 * 都不是就在两块之间单独成一块。
 */
function placeSlots(chips: DiagramChip[], own: Token[], slots: Array<{ at: number; clauseIds: string[] }>, containerId: string,
  modifiesOf: (clauseId: string) => string | null): DiagramChip[] {
  const result = [...chips];
  // 插入占位块会挪动下标：同位语配对的成分块按对象记下，最后重算
  const heads = new Map(chips.flatMap((chip) => (chip.apposOf !== undefined ? [[chip, chips[chip.apposOf]] as const] : [])));
  for (const { at, clauseIds } of slots) {
    const [before, after] = [own[at - 1]?.id, own[at]?.id];
    const prev = result.findIndex((chip) => before !== undefined && chip.wordIds.includes(before));
    const next = result.findIndex((chip) => after !== undefined && chip.wordIds.includes(after));
    const targets = clauseIds.map(modifiesOf).filter((range): range is string => Boolean(range)).map(parseTokenRange);
    const holds = (index: number) => index >= 0 && result[index].wordIds.some((id) => targets.some(([first, last]) => id >= first && id <= last));
    const slot: DiagramSlot = { id: `${containerId}@${at}`, at: 0, clauseIds };
    let chip: DiagramChip;
    if (prev >= 0 && prev === next) {
      chip = result[prev];
      slot.at = chip.wordIds.indexOf(after!);
    } else if (holds(prev)) {
      chip = result[prev];
      slot.at = chip.wordIds.length;
    } else if (holds(next)) {
      chip = result[next];
    } else {
      chip = { role: null, wordIds: [] };
      result.splice(prev >= 0 ? prev + 1 : Math.max(next, 0), 0, chip);
    }
    if (chip.pauses && slot.at > 0) {
      slot.pause = chip.pauses[slot.at - 1];
      chip.pauses[slot.at - 1] = PAUSE_JOINED;
    }
    chip.slots = [...chip.slots ?? [], slot];
  }
  for (const [chip, head] of heads) {
    chip.apposOf = result.indexOf(head);
  }
  return result;
}

/** 逻辑关联的范围超过这么多句就不画虚线：一条虚线连到一大段的首句，看着像只关联那一句，反而误导。 */
export const LOGIC_LINE_MAX = 12;

/** 逻辑关联：target 是单个子句或「首-末」一段，取范围内落在其间的子句。 */
export function logicOf(clause: ClauseEntity, all: ClauseEntity[]): DiagramClause['logic'] {
  if (!clause.logic) {
    return null;
  }
  const [first, last = first] = clause.logic.target.split('-');
  const key = (id: string) => {
    const { bcv, sub } = parseClauseId(id);
    return `${String(bcv).padStart(9, '0')}${sub.padStart(4, ' ')}`;
  };
  const targetIds = all.map((item) => item.id).filter((id) => key(id) >= key(first) && key(id) <= key(last));
  const short = (id: string) => {
    const { bcv, sub } = parseClauseId(id);
    return `${bcv % 1000}${sub}`;
  };
  return {
    relation: clause.logic.relation,
    label: LOGIC_LABELS[clause.logic.relation],
    targetIds,
    targetText: first === last ? short(first) : `${short(first)}–${short(last)}`,
    note: clause.logic.note ?? null,
    line: targetIds.length > 0 && targetIds.length <= LOGIC_LINE_MAX,
  };
}

/**
 * 各子句框头显示的译文行。几句合译时译文存在首句上；组里只有一句不挂在组内别句之下（主句与它的从句合译，
 * 如从句在前、主句在后）时改显示在这句主句上，首句框头留空。几句并列（不止一个顶层）的照旧显示在首句。
 */
export function shownTexts(texts: ClauseText[], clauses: Pick<ClauseEntity, 'id' | 'parentId'>[]): Map<string, ClauseText> {
  const parentOf = new Map(clauses.map((clause) => [clause.id, clause.parentId]));
  const shown = new Map<string, ClauseText>();
  const ordered = orderTexts(texts);
  ordered.forEach((head, index) => {
    if (head.translationSpan === 0) return;
    const ids = ordered.slice(index, index + head.translationSpan).map((text) => `${text.bcv}${text.sub}`);
    const group = new Set(ids);
    const roots = ids.filter((id) => !group.has(parentOf.get(id) ?? ''));
    shown.set(roots.length === 1 ? roots[0] : ids[0], head);
  });
  return shown;
}

/** 一个原文词在词卡里的内容，只看这个词本身；译法、读型写型的位置等由上下文定的另加。nextMorph 是下一个词的词法代码（见 morphZh）。结构图与公开网站的语法文章共用。 */
export function wordCard(token: Token, isOT: boolean, morphExpansion: (code: string) => string | null, nextMorph?: string | null): DiagramWord {
  return {
    id: token.id, bcv: token.bcv, text: token.surface, after: token.after, lemma: token.lemma, translit: token.translit,
    strong: token.strong, morph: token.morph, morphExp: morphZh(morphExpansion(token.morph), nextMorph), glossEn: token.glossEn,
    ...(token.morphOriginal ? { morphOriginal: token.morphOriginal, morphNote: token.morphNote ?? '' } : {}),
    glossZh: token.glossZh, sense: token.sense, rendering: null,
    ...(isOT ? { gcase: null, ...hebrewVerb(token.morph), voice: null } : greekMorph(token.morph)),
    stem: isOT ? hebrewStem(token.morph) : null,
  };
}

export function buildDiagram(input: DiagramInput): Omit<DiagramData, 'lexicon'> {
  const { isOT, tokens } = input;
  const textByKey = new Map(input.texts.map((text) => [`${text.bcv}${text.sub}`, text]));
  const shownByKey = shownTexts(input.texts, input.clauses);
  const tokenById = new Map(tokens.map((token) => [token.id, token]));

  // 常见的说明（见 transitionalHayah 上的注释）：全卷的由调用方给，本图范围的在这里数
  const rangeCounts = new Map<string, number>();
  for (const text of input.texts) {
    for (const rendering of text.renderings) {
      const key = rendering.note ? noteKey(rendering, tokenById) : null;
      if (key) rangeCounts.set(key, (rangeCounts.get(key) ?? 0) + 1);
    }
  }
  const routine = (rendering: RenderingLike) => {
    const key = noteKey(rendering, tokenById);
    return transitionalHayah(rendering, tokenById)
      || (key !== null && (input.commonNotes?.has(key) === true || (rangeCounts.get(key) ?? 0) >= COMMON_NOTE_RANGE));
  };

  const renderings = new Map<string, string>();
  const renderingNotes = new Map<string, string>();
  const phrases = new Map<string, string>();
  const phraseRests = new Set<string>();
  const append = (map: Map<string, string>, id: string, value: string) => map.set(id, map.has(id) ? `${map.get(id)}；${value}` : value);
  for (const text of input.texts) {
    for (const rendering of text.renderings) {
      const segments = parseTokenRanges(rendering.tokens);
      const covered = tokens.filter((token) => inTokenRanges(rendering.tokens, token.id));
      // 分段的（动词 + 隔开的介词）：译法只写在实词那一段下面，别的段记 phraseRest，图上写「…」
      const mainWord = segments.length > 1 ? covered.find((token) => isContentWord(token.morph, token.strong)) ?? covered[0] : undefined;
      const main = mainWord && segments.find(([first, last]) => mainWord.id >= first && mainWord.id <= last);
      for (const token of covered) {
        append(renderings, token.id, rendering.zh);
        if (segments.length > 1 || segments[0][0] !== segments[0][1]) {
          phrases.set(token.id, segments[0][0]);
        }
        if (main && (token.id < main[0] || token.id > main[1])) {
          phraseRests.add(token.id);
        }
        if (rendering.note && !routine(rendering)) {
          append(renderingNotes, token.id, rendering.note);
        }
      }
    }
  }

  const words: Record<string, DiagramWord> = {};
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    const qereEnd = token.qere && (token.after !== '' || !next?.qere || next.bcv !== token.bcv);
    words[token.id] = {
      ...wordCard(token, isOT, input.morphExpansion, next?.bcv === token.bcv ? next.morph : null), rendering: renderings.get(token.id) ?? null,
      ...(phrases.has(token.id) ? { phrase: phrases.get(token.id)! } : {}),
      ...(phraseRests.has(token.id) ? { phraseRest: true as const } : {}),
      ...(token.qere ? { qere: qereEnd ? 'end' as const : true as const } : {}), ...(token.ketiv ? { ketiv: token.ketiv } : {}),
      ...(renderingNotes.has(token.id) ? { renderingNote: renderingNotes.get(token.id)! } : {}),
    };
  });
  const covered = input.syntax ? nodeWords(input.syntax) : undefined;

  const clauseIds = new Set(input.clauses.map((clause) => clause.id));
  const wordsOf = clauseWords(input.clauses, tokens);
  // 每行译文的词级对照：用存好的（alignment.json），没有的按这一行所译的词现算
  const rowsOf = rowWords(input.texts, input.clauses, tokens);
  const coverOf = (text: ClauseText): WordCell[] => {
    const key = `${text.bcv}${text.sub}`;
    const plain = parseFormatted(text.formatted).map((segment) => segment.text).join('');
    const stored = input.alignments?.get(key);
    return stored && stored.length === plain.length ? stored : wordCover(text, plain, tokens, rowsOf.get(key));
  };
  // 嵌在母句中间的子句一律放占位符，标出原文顺序，连同它下面的从句（徒 9:38b 的 ⟨38c 38d⟩）；
  // 修饰母句谓语的（状语分词、状语从句，如徒 8:25b、9:38c）连线直接指到动词，修饰名词等的（关系从句夹在名词短语里）指到占位符
  const modifiesVerb = (clauseId: string, container: ClauseEntity) => {
    const clause = input.clauses.find((item) => item.id === clauseId);
    if (!clause || clause.parentId !== container.id || !container.verbRange) {
      return false;
    }
    const segments = parseTokenRanges(container.verbRange);
    const [first, last] = clause.modifies ? parseTokenRange(clause.modifies) : [segments[0][0], segments[0][0]];
    return segments.some(([verbFirst, verbLast]) => first >= verbFirst && last <= verbLast);
  };
  const byFirst = [...input.clauses].sort((a, b) => a.firstWordId.localeCompare(b.firstWordId));
  const descends = (clause: ClauseEntity, ancestorId: string) => {
    for (let at: ClauseEntity | undefined = clause; at?.parentId; at = input.clauses.find((item) => item.id === at!.parentId)) {
      if (at.parentId === ancestorId) {
        return true;
      }
    }
    return false;
  };
  const isParticiple = (clause: ClauseEntity) => {
    const morph = tokenById.get([...idsInRange(clause.verbRange, wordsOf.get(clause.id) ?? [])][0] ?? '')?.morph ?? '';
    return isOT ? /^H?V[a-zA-Z][rs]/.test(morph) : greekMorph(morph).mood === 'ptcp';
  };
  // 修饰母句动词、紧挨着动词的分词句（徒 9:38c ἀκούσαντες… 紧接 ἀπέστειλαν 之前，8:25b）不放占位符：
  // 在动词前面的整组（连同它下面的从句）排在母句上方，在动词后面的照常排在下方，靠上下位置看出原文顺序
  const above = new Map<string, string>();
  // 中间嵌了紧跟被修饰词的子句、因此没放占位符的母句：后接的从句照样与母句隔着那几行，末尾仍要放占位符
  const hasEmbedded = new Set<string>();
  const slotsOf = new Map(input.clauses.map((clause) => {
    const own = wordsOf.get(clause.id) ?? [];
    const verbAt = clause.verbRange ? [...idsInRange(clause.verbRange, own)].map((id) => own.findIndex((word) => word.id === id)) : [];
    const slots = embedSlots(clause, input.clauses, own).filter((slot) => {
      const heads = slot.clauseIds.map((id) => input.clauses.find((item) => item.id === id)!).filter((item) => item.parentId === clause.id);
      const adjacent = verbAt.length > 0 && (slot.at === Math.min(...verbAt) || slot.at === Math.max(...verbAt) + 1);
      const participles = heads.length > 0 && heads.every((head) => isParticiple(head) && modifiesVerb(head.id, clause))
        && slot.clauseIds.every((id) => heads.some((head) => head.id === id || descends(input.clauses.find((item) => item.id === id)!, head.id)));
      // 修饰名词等（不是母句动词）的嵌入子句紧跟在所修饰的词后面、这处只嵌它一句（连同它下面的从句）时也不放：
      // 连线一根直上指到那个词，位置一看便知（徒 10:18b Σίμων ⟨18c⟩ → 18c ὁ ἐπικαλούμενος Πέτρος 直接接在 Σίμων 后）。
      // 这处嵌了好几句的照放（10:17d οἱ ἄνδρες ⟨17e 17f⟩，17f 修饰后面的 ἐπέστησαν）
      const head = heads.length === 1 ? heads[0] : undefined;
      const modified = head ? new Set(idsInRange(head.modifies, own)) : new Set<string>();
      const followsTarget = head !== undefined && slot.at > 0 && modified.has(own[slot.at - 1].id)
        && !verbAt.some((index) => modified.has(own[index].id))
        && slot.clauseIds.every((id) => id === head.id || descends(input.clauses.find((item) => item.id === id)!, head.id));
      if (followsTarget) {
        hasEmbedded.add(clause.id);
        return false;
      }
      if (!adjacent || !participles) {
        return true;
      }
      if (slot.at === Math.min(...verbAt)) {
        slot.clauseIds.forEach((id) => above.set(id, clause.id));
      }
      return false;
    });
    return [clause.id, slots];
  }));
  const modifiesOf = new Map(input.clauses.map((clause) => [clause.id, clause.modifies]));

  // 子句在母句里充当的论元（宾语、主语、表语）：取 Macula 短语树上本句谓词所在子句结点的 role，
  // 且该结点的上一层子句就是母句谓词所在的子句（徒 8:30b αὐτοῦ ἀναγινώσκοντος … 是 30a ἤκουσεν 的宾语）
  const argumentOf = (clause: ClauseEntity, parent: ClauseEntity): keyof typeof ARGUMENT_LABELS | null => {
    const pathOf = (range: string | null, own: Token[]) => input.syntax?.get([...idsInRange(range, own)][0] ?? '')?.path;
    const path = pathOf(clause.verbRange, wordsOf.get(clause.id) ?? []);
    const parentPath = pathOf(parent.verbRange, wordsOf.get(parent.id) ?? []);
    let at = path ? path.map((node) => node.cls).lastIndexOf('cl') : -1;
    if (!path || !parentPath || at < 0) {
      return null;
    }
    // 引导词另成一层的（徒 16:19c ὅτι ἐξῆλθεν …：外层 that-VP 带 ὅτι、角色 o，内层 V-S 没有角色）：
    // 谓词所在子句结点没有角色、外面紧包着的子句结点又整个落在本句里时，角色取外层。
    // 外层是 sub-CL（ὡς、εἰ 等引出的状语从句）的不取：Macula 常把它标成 o（16:15a ὡς δὲ ἐβαπτίσθη、18:15a εἰ δὲ ζητήματά ἐστιν）
    const ownIds = new Set((wordsOf.get(clause.id) ?? []).map((word) => word.id));
    while (!path[at].role && at > 0 && path[at - 1].cls === 'cl' && path[at - 1].rule !== 'sub-CL'
      && [...covered?.get(path[at - 1].id) ?? []].every((id) => ownIds.has(id))) {
      at -= 1;
    }
    const role = path[at].role;
    const above = path.slice(0, at).map((node) => node.cls).lastIndexOf('cl');
    const governed = above >= 0 && parentPath.map((node) => node.cls).lastIndexOf('cl') === above && parentPath[above].id === path[above].id;
    return governed && role && role in ARGUMENT_LABELS ? role as keyof typeof ARGUMENT_LABELS : null;
  };

  // 连线指向：给整句定框架的状语修饰整个母句，连线指到母句框，不指某个词——
  // 独立属格（属格分词作状语，徒 9:38a ἐγγὺς δὲ οὔσης Λύδδας）、时间从句（12:6a Ὅτε δὲ ἤμελλεν…）、条件从句（11:17a εἰ οὖν…）。
  // 分析明写修饰母句全部的词的也算（17:18f）。作母句论元的（8:30b αὐτοῦ ἀναγινώσκοντος 是 ἤκουσεν 的宾语）不算。其余指到 modifies 的词，没有时指到母句动词
  const targetOf = (clause: ClauseEntity): { wholeClause: boolean; targetWordIds: string[] } => {
    const parent = clause.parentId && clauseIds.has(clause.parentId) ? input.clauses.find((item) => item.id === clause.parentId) : undefined;
    if (!parent) {
      return { wholeClause: false, targetWordIds: [] };
    }
    const own = wordsOf.get(clause.id) ?? [];
    const parentWords = wordsOf.get(parent.id) ?? [];
    const verbMorph = greekMorph(tokenById.get([...idsInRange(clause.verbRange, own)][0] ?? '')?.morph ?? '');
    // 分析明写修饰母句全部的词、母句又不只是谓语的，也是修饰全句（徒 17:18f ὅτι… 解释省去动词的 18d οἱ δέ 为何这样说）；
    // 只指谓语的不算（17:3b–c 两个 ὅτι 从句指 διανοίγων καὶ παρατιθέμενος，是它们的宾语）
    const modified = new Set(idsInRange(clause.modifies, parentWords));
    const verbOnly = new Set(idsInRange(parent.verbRange, parentWords));
    const spansParent = parentWords.length > 1 && parentWords.every((word) => modified.has(word.id))
      && !parentWords.every((word) => verbOnly.has(word.id) || isConjunction(word, isOT));
    const wholeClause = !isOT && !argumentOf(clause, parent) && (spansParent || modifiesVerb(clause.id, parent)
      && ((verbMorph.mood === 'ptcp' && verbMorph.gcase === 'gen') || isFrameClause(own, clause.verbRange)));
    if (wholeClause) {
      return { wholeClause, targetWordIds: [] };
    }
    const targetWordIds = [...idsInRange(clause.modifies, parentWords)];
    return { wholeClause, targetWordIds: targetWordIds.length > 0 ? targetWordIds : [[...idsInRange(parent.verbRange, parentWords)][0] ?? parent.firstWordId] };
  };

  // 说话动词：λέγω、εἶπον、φημί、ἀποκρίνομαι、λαλέω，以及 ἐρέω（完成时分词 τὸ εἰρημένον 引出经文，徒 13:40b→41a–d）
  const SPEECH = /^(G3004|G2036|G2046|G5346|G0611|G2980)/;
  const SPEECH_OT = /^H(0559|1696)/;

  // 定语：短语树上从本句的子句结点往上到母句的子句结点，中间经过名词短语（徒 8:32b ἣν ἀνεγίνωσκεν 在 περιοχὴ τῆς γραφῆς 之内；
  // 8:26e τὴν καταβαίνουσαν 在 ὁδόν 的名词短语里，外面还套着不带谓词的 DetCL）。与母句只是并列、指向代词的（8:32c–e 是 αὕτη
  // 所指的经文）不算。树上找不到母句时，冠词开头、谓词是分词（名词化分词）的算
  const attributive = (clause: ClauseEntity, parent: ClauseEntity, target: Token | undefined): boolean => {
    if (!target || !isNominal(target, isOT)) {
      return false;
    }
    // 关系代词开头的（含跨节的 7:45a ἣν、8:10a ᾧ）都是定语
    const lead = (wordsOf.get(clause.id) ?? []).find((word) => !isConjunction(word, isOT));
    if (lead && (isOT ? /^[HA]Tr/.test(lead.morph) : /^R-/.test(lead.morph))) {
      return true;
    }
    const pathOf = (item: ClauseEntity) => input.syntax?.get([...idsInRange(item.verbRange, wordsOf.get(item.id) ?? [])][0] ?? item.firstWordId)?.path;
    const path = pathOf(clause);
    const parentPath = pathOf(parent);
    const parentNode = parentPath?.[parentPath.map((node) => node.cls).lastIndexOf('cl')];
    const at = path ? path.map((node) => node.cls).lastIndexOf('cl') : -1;
    const from = parentNode && path ? path.findIndex((node) => node.id === parentNode.id) : -1;
    if (path && at > from && from >= 0) {
      return path.slice(from + 1, at).some((node) => node.cls === 'np' || node.cls === 'adjp');
    }
    const verb = tokenById.get([...idsInRange(clause.verbRange, wordsOf.get(clause.id) ?? [])][0] ?? '');
    return lead !== undefined && !isOT && lead.morph.startsWith('T-') && verb !== undefined && /^V-\w+P-/.test(verb.morph);
  };

  // 连线标签：引语、论元（宾语等）、定语；都不是为 null。引语后同一母句、指向同一个词的子句也算引语，在后面统一补上
  const labelOf = (clause: ClauseEntity): string | null => {
    const own = wordsOf.get(clause.id) ?? [];
    const parent = clause.parentId && clauseIds.has(clause.parentId) ? input.clauses.find((item) => item.id === clause.parentId) : undefined;
    if (!parent) {
      return null;
    }
    const parentWords = wordsOf.get(parent.id) ?? [];
    const argument = !isOT ? argumentOf(clause, parent) : null;
    const { targetWordIds } = targetOf(clause);
    const target = targetWordIds[0] ? tokenById.get(targetWordIds[0]) : undefined;
    // 作宾语、前面以上点（·）引出的是直接引语（徒 8:29b λέγει… τῷ Φιλίππῳ· πρόσελθε）
    const before = tokens[tokens.findIndex((token) => token.id === clause.firstWordId) - 1];
    // 上点引出、指向上点前那个词的（8:32c αὕτη· 后面引的经文）也是引语
    // 以关系代词开头的是定语从句（7:46a ὃς εὗρεν χάριν 指 Δαυίδ），前一个词带上点也不算
    const lead = own.find((word) => !isConjunction(word, isOT));
    // \u7701\u53bb\u8bf4\u8bdd\u52a8\u8bcd\u3001\u53ea\u7528\u51a0\u8bcd\u52a0 \u03b4\u03ad \u6362\u4eba\u8bf4\u8bdd\u7684\uff089:5c \u1f41 \u03b4\u03ad\u00b7 \u1f10\u03b3\u03ce \u03b5\u1f30\u03bc\u03b9\u2026\uff09\uff1a\u6bcd\u53e5\u53ea\u6709\u51a0\u8bcd\u548c\u8fde\u8bcd\uff0c\u6307\u5411\u90a3\u4e2a\u51a0\u8bcd\u7684\u5c31\u662f\u5b83\u8bf4\u7684\u8bdd\u3002
    // \u6807\u70b9\u6765\u81ea THGNT\uff0c\u8fd9\u91cc\u5e38\u6ca1\u6709\u4e0a\u70b9\uff0c\u4e0d\u80fd\u53ea\u770b\u6807\u70b9
    // 只指那个冠词才算：指向整个母句（冠词连 δέ）的是叙述者对这句话的说明，不是那人说的话（徒 17:18f ὅτι… 解释 18d οἱ δέ 为何这样说）
    const speakerOnly = !isOT && target !== undefined && targetWordIds.every((id) => tokenById.get(id)?.morph.startsWith('T-'))
      && parentWords.every((word) => word.morph.startsWith('T-') || isConjunction(word, isOT));
    // 指向 γέγραπται、γεγραμμένον（γράφω 完成时被动）的是所引的经文（徒 15:15b καθὼς γέγραπται 下的 16a–17c）；THGNT 在 γέγραπται 后常是逗号，不看标点。
    // γράφω 的其他形式说的是写信这件事，挂在下面的可以是状语分词（18:27b προτρεψάμενοι）、不定式（27d ἀποδέξασθαι），
    // 要有引语起点才算引语（15:23a γράψαντες… 后的书信），见下
    const writing = target !== undefined && /^G1125/.test(target.strong);
    const scripture = writing && /^V-2?RP/.test(target.morph);
    // 校勘本标的引语起点（speechStart：NA28 上点、UBS5 首词大写）与上点同样算引出引语；THGNT 在 λέγων 后常是逗号（徒 15:13d ἄνδρες ἀδελφοί）
    const opened = before !== undefined && (/[\u00b7\u0387:]\s*$/.test(before.surface + before.after) || tokenById.get(clause.firstWordId)?.speechStart === true);
    const quote = !(lead && /^R-/.test(lead.morph)) && (speakerOnly || scripture || opened
      && (argument === 'o' || argument === 'o2' || targetWordIds.includes(before!.id)
        // 指向说话动词、说话人排在动词后面的（徒 10:19b εἶπεν αὐτῷ τὸ πνεῦμα· 后的 19c–20b）
        || writing
        || targetWordIds.some((id) => SPEECH.test(tokenById.get(id)?.strong ?? ''))));
    // 旧约：挂在 אמר、דבר 下的是话语内容（创 30:31c וַיֹּאמֶר יַעֲקֹב 下的 31d–33d）；关系从句、只有说话动词的 לֵאמֹר 框架不算；
    // 排在说话动词之前的是时间、条件从句（撒上 17:55a「看见……的时候」、3:9d「他若呼唤你」），也不算
    const otQuote = isOT && target !== undefined && SPEECH_OT.test(target.strong)
      && tokens.indexOf(target) < tokens.findIndex((token) => token.id === clause.firstWordId) && !(lead && /^[HA]Tr/.test(lead.morph))
      && !own.filter((word) => !/^H9/.test(word.strong)).every((word) => SPEECH_OT.test(word.strong));
    if (quote || otQuote) return '引语';
    if (argument) return ARGUMENT_LABELS[argument].role;
    // 名词短语单切出来、与所配的词同属 Macula 的同位结构：同位语，不是定语（徒 15:26a ἀνθρώποις … 配 25 节的 Βαρναβᾷ καὶ Παύλῳ）
    if (target && isAppositive(lead, target.id, input.syntax)) return '同位语';
    return attributive(clause, parent, target) ? '定语' : null;
  };

  // 母句同一侧的几句汇成一条主干（与页面连线 wires/routes.ts 的 trunkKey 同一判据）：后一句以 καί、τε、ἤ、וְ 开头，
  // 或同一段引语接连的几句，或修饰关系相同（同作宾语、同是修饰）的相邻几句。不汇成一条的各是一个分支
  const COORD = /^(G2532|G5037|G2228|H9002)/;
  const oneTrunk = (heads: ClauseEntity[]) => {
    let previous: string | null = null;
    let previousTarget = '';
    return heads.every((head, i) => {
      const first = (wordsOf.get(head.id) ?? [])[0];
      let label = labelOf(head);
      const target = targetOf(head).targetWordIds.join(',');
      if (label === null && previous === '引语' && target === previousTarget) {
        label = '引语';
      }
      previousTarget = target;
      // 定语从句与不带标签的修饰从句同是「修饰」（与页面的 link 一样），相邻的汇成一条（徒 14:15f、16a 定语，17a 无标签）
      const relation = label === null || label === '定语' || label === '同位语' ? '修饰' : label;
      const joins = i === 0 || Boolean(first && isConjunction(first, isOT) && COORD.test(first.strong)) || relation === previous;
      previous = relation;
      return joins;
    });
  };

  // 排在母句前后的从句（连同它们下面的从句）在母句开头、末尾放占位符，标出接在哪里。不放占位符只限两种：
  // 指向词的，与那个词紧挨着（徒 9:38c ἀκούσαντες 紧接 ἀπέστειλαν 之前；关系从句紧跟在母句末尾的先行词后面）；
  // 指向全句的（独立属格），本来就在母句开头或结尾。所以 10:15b ἃ ὁ θεὸς ἐκαθάρισεν 与 κοίνου 隔着 σὺ μή，
  // 15c 开头放 ⟨15b⟩；9:38b ἀπέστειλαν δύο ἄνδρας πρὸς αὐτόν 末尾放 ⟨38e 38f⟩。
  // 母句中间已有占位符时，后接的从句与母句隔着那几行，末尾也放（8:32a 末尾的 ⟨32c–33c⟩）。
  // 只有一个说话动词的分词（λέγων）排在母句那一行的行尾，位置一看便知，不用标
  for (const clause of input.clauses) {
    const slots = slotsOf.get(clause.id)!;
    const own = wordsOf.get(clause.id) ?? [];
    if (own.length === 0) {
      continue;
    }
    const headsOf = (ids: string[]) => ids.map((id) => input.clauses.find((item) => item.id === id)!).filter((item) => item.parentId === clause.id);
    // 紧挨着：这一侧最靠近母句的那组从句的头，且它指的词就在母句挨着它的那一端。
    // 这一侧的头都指向那一端的同一个词、又汇成一条主干（一个分支）时，后面几句也算紧挨着
    // （徒 10:34a εἶπεν 后接 34b–43a 整篇讲话，都指 εἶπεν、同一段引语，末尾不放 ⟨34b–43a⟩）；
    // 汇不成一条的是几个分支，照放（10:34b καταλαμβάνομαι 后的 34c ὅτι…、35a ἀλλ᾽… 不并列，末尾放 ⟨34c 35a⟩）
    const detached = (heads: ClauseEntity[], nearest: ClauseEntity | undefined, edgeWordId: string) => {
      const allAtEdge = nearest !== undefined && heads.every((head) => targetOf(head).targetWordIds.includes(edgeWordId))
        && oneTrunk(heads.filter((head) => !targetOf(head).wholeClause));
      return heads.some((head) => {
        const { wholeClause, targetWordIds } = targetOf(head);
        return !wholeClause && !((head === nearest || allAtEdge) && targetWordIds.includes(edgeWordId));
      });
    };
    const tail: string[] = [];
    for (const item of byFirst.filter((other) => other.firstWordId > clause.lastWordId)) {
      if (!descends(item, clause.id)) {
        break;
      }
      tail.push(item.id);
    }
    const tailHeads = headsOf(tail).filter((head) => {
      const headWords = wordsOf.get(head.id) ?? [];
      return !(headWords.length === 1 && SPEECH.test(headWords[0].strong));
    });
    // 提前、后置成分：排在母句这一侧、却挂在母句下级子句上的（徒 11:29a 在 29b 前面，挂 29b 下的 29c πέμψαι），
    // 母句里看不出它接在哪里，一律放占位符
    const hoisted = (ids: string[]) => ids.some((id) => {
      const parent = input.clauses.find((item) => item.id === id)!.parentId;
      return parent !== clause.id && !ids.includes(parent ?? '');
    });
    if (tail.length > 0 && (slots.length > 0 || hasEmbedded.has(clause.id) || hoisted(tail) || detached(tailHeads, headsOf(tail)[0], own[own.length - 1].id))) {
      slots.push({ at: own.length, clauseIds: tail });
    }
    const lead: string[] = [];
    for (const item of byFirst.filter((other) => other.firstWordId < clause.firstWordId).reverse()) {
      if (!descends(item, clause.id) || item.lastWordId > clause.firstWordId) {
        break;
      }
      lead.unshift(item.id);
    }
    const leadHeads = headsOf(lead);
    if (lead.length > 0 && (hoisted(lead) || detached(leadHeads, leadHeads.at(-1), own[0].id))) {
      slots.unshift({ at: 0, clauseIds: lead });
    }
  }

  const clauses = input.clauses.map((clause): DiagramClause => {
    const own = wordsOf.get(clause.id) ?? [];
    const parentId = clause.parentId && clauseIds.has(clause.parentId) ? clause.parentId : null;
    const parent = parentId ? input.clauses.find((item) => item.id === parentId) : undefined;
    const parentWords = parent ? wordsOf.get(parent.id) ?? [] : [];
    const argument = parent && !isOT ? argumentOf(clause, parent) : null;
    const { wholeClause, targetWordIds } = targetOf(clause);
    const targetWordId = targetWordIds[0] ?? null;
    const target = targetWordId ? tokenById.get(targetWordId) : undefined;
    // 嵌在母句中间：连线指向母句里的占位符；修饰母句谓语的照常指到动词
    const container = parent ? containerOf(clause, input.clauses) : undefined;
    const slot = container && container.id === parent!.id && !modifiesVerb(clause.id, container) ? slotsOf.get(container.id)?.find((item) => item.clauseIds.includes(clause.id)) : undefined;
    const verbWord = words[[...idsInRange(clause.verbRange, own)][0] ?? ''];
    // 承前省略动词的并列句：时态、语气随前句的动词，叙事主线上照样接主线
    const gap = !isOT && input.syntax && covered ? gapSource(clause, input.clauses, wordsOf, input.syntax, covered) : null;
    const formWord = gap ? words[[...idsInRange(gap.verbRange, wordsOf.get(gap.id) ?? [])][0] ?? ''] : verbWord;

    // 框头译文与译注跟着显示位置走（合译时多在主句上，见 shownTexts）；不显示译文的子句框头不写译文，也不另加说明。段落标题仍按本句
    const ownText = textByKey.get(clause.id);
    const text = shownByKey.get(clause.id);
    const segments = text ? parseFormatted(text.formatted) : [];
    let gist: DiagramText = [];
    if (text) {
      gist = [...diagramText(segments, coverOf(text)), ...(text.translationSpan > 1 ? [{ text: '（合译）', aside: true as const }] : [])];
    }
    const paraTitle = ownText ? paraTitleText(ownText.paraTitle) : undefined;

    const records: DiagramRecord[] = [];
    if (clause.note) {
      records.push({ tag: '分析', text: clause.note });
    }
    // 与 Macula 不同的切分理由，及校验因此标待复核时推翻的检查（复核通过后仍列出，留作记录）
    if (clause.seedDiff) {
      records.push({ tag: '不同于 Macula', text: clause.seedDiff });
    }
    for (const reason of clause.reviewReasons ?? []) {
      records.push({ tag: '推翻的检查', text: reason });
    }
    for (const alternative of clause.alternatives) {
      records.push({ tag: '另一种分析', text: alternative.basis ? `${alternative.summary}（${alternative.basis}）` : alternative.summary });
    }
    const reason = text ? readerNote(text, segments) : '';
    if (reason) {
      records.push({ tag: '译注', text: reason });
    } else if (text && clauseNote(segments)) {
      // 合并的说明（嵌在哪两个成分之间、为何前置）只给分析看：列在详情里，不算译注，框头不计数、页首译文不标
      records.push({ tag: '合并说明', text: clauseNote(segments) });
    }
    // 补词与实词译法的说明：图上补词只在悬停时看得到、译法说明原先不进图，这里都列出来
    for (const segment of segments) {
      if (segment.styleName === ADDED_STYLE && segment.note) {
        records.push({ tag: '补词', text: `[${segment.text.replace(/\s*\n\s*/g, '')}]：${segment.note}` });
      }
    }
    for (const rendering of text?.renderings ?? []) {
      if (rendering.note) {
        const surface = surfaceOf(rendering.tokens, tokens);
        records.push({ tag: routine(rendering) ? '用词（常规）' : '用词', text: `${surface}${renderedAs(rendering.zh)}：${rendering.note}` });
      }
    }
    // 短注：译文里已用括号显示，框头不带，这里也列出
    if (text && clauseBrief(segments)) records.push({ tag: '短注', text: clauseBrief(segments) });
    for (const rendering of text?.renderings ?? []) {
      if (rendering.brief) records.push({ tag: '短注', text: `${surfaceOf(rendering.tokens, tokens)}${renderedAs(rendering.zh)}：${rendering.brief}` });
    }
    // 翻译记录（log）：选词、补词、合并的理由，只列在详情里，不算译注
    if (text) {
      const log = (value: string) => records.push({ tag: '翻译记录', text: value });
      if (clauseLog(segments)) log(clauseLog(segments));
      for (const segment of segments) {
        if (segment.styleName === ADDED_STYLE && segment.log) log(`[${segment.text.replace(/\s*\n\s*/g, '')}]：${segment.log}`);
      }
      for (const rendering of text.renderings) {
        if (rendering.log) log(`${surfaceOf(rendering.tokens, tokens)}${renderedAs(rendering.zh)}：${rendering.log}`);
      }
    }
    for (const alternative of text?.alternatives ?? []) {
      records.push({ tag: `其他译法·${KIND_ZH[alternative.kind] ?? alternative.kind}`, text: `${alternative.text.replace(/\n/g, '')}（${alternative.basis}）` });
    }

    // 所修饰的词写本译的译法，没有记译法的写原文，不拿 Macula 的中文补
    const targetZh = target
      ? targetWordIds.map((id, i) => (samePhrase(words[id], words[targetWordIds[i - 1]]) ? '' : words[id]?.rendering ?? tokenById.get(id)?.surface ?? '')).join('')
      : null;
    const wire = labelOf(clause);
    const quote = wire === '引语';
    return {
      id: clause.id,
      parentId,
      // 子句在母句里的作用（宾语、引语、定语等）标在连线上，框头不再重复
      label: clause.parentId === null ? '主句' : '从句',
      wireLabel: wire,
      wholeClause,
      link: wholeClause ? '修饰全句' : !targetZh ? null : quote ? `“${targetZh}”的内容` : argument ? `作“${targetZh}”的${ARGUMENT_LABELS[argument].role}` : wire === '同位语' ? `“${targetZh}”的同位语` : `修饰“${targetZh}”`,
      gist,
      paragraph: paraTitle === undefined ? null : { title: paraTitle },
      status: clause.status,
      review: clause.status === 'needs-review' ? { seedDiff: clause.seedDiff, reasons: clause.reviewReasons ?? [] } : null,
      type: clause.type,
      ntForm: !isOT && formWord?.tense && formWord.mood ? `${formWord.tense}-${formWord.mood}` : null,
      gapFrom: gap?.id ?? null,
      chips: placeSlots(chipsOf(clause, own, isOT, input.syntax, covered), own, slotsOf.get(clause.id) ?? [], clause.id,
        (id) => modifiesOf.get(id) ?? null),
      fromWordId: clause.firstWordId,
      targetWordId,
      targetWordIds,
      targetSlot: slot ? `${container!.id}@${slot.at}` : null,
      above: above.get(clause.id) ?? null,
      logic: logicOf(clause, input.clauses),
      mainline: clause.mainline ?? null,
      cognate: isOT ? cognateInfinitive(own) : [],
      records,
    };
  });

  // 引语往往有好几句（8:32c–33b、8:34b–c），各自挂在同一个词下、汇成一条主干：引语之后同一母句、指向同一个词的子句也算引语。
  // 指的词要完全相同：只是第一个词相同、实际指整个母句的不算（徒 17:18e 指 οἱ，18f 指 οἱ δέ 整句）
  const quoteOf = new Map<string, DiagramClause>();
  for (const clause of clauses) {
    const key = `${clause.parentId}|${clause.targetWordIds.join(',')}`;
    if (clause.wireLabel === '引语') {
      quoteOf.set(key, clause);
    } else if (clause.parentId && clause.wireLabel === null && quoteOf.has(key)) {
      clause.wireLabel = '引语';
      clause.link = quoteOf.get(key)!.link;
    }
  }

  const verses: DiagramVerse[] = [];
  const sourceStarts = input.sourceStarts && new Set(input.sourceStarts);
  for (const token of tokens) {
    let verse = verses.at(-1);
    if (!verse || verse.bcv !== token.bcv) {
      const texts = input.texts.filter((text) => text.bcv === token.bcv && text.translationSpan > 0)
        .sort((a, b) => a.sub.length - b.sub.length || a.sub.localeCompare(b.sub));
      verse = { bcv: token.bcv, verse: token.bcv % 1000, wordIds: [], translation: [], paragraphs: [], ...(sourceStarts ? { sourceStarts: [] } : {}) };
      for (const text of texts) {
        const title = paraTitleText(text.paraTitle);
        const clause = input.clauses.find((item) => item.id === `${text.bcv}${text.sub}`);
        if (title !== undefined && clause) {
          verse.paragraphs.push({ title, wordId: clause.firstWordId, at: verse.translation.length });
        }
        verse.translation.push(...annotatedText(text, tokens, coverOf(text), routine));
      }
      verses.push(verse);
    }
    verse.wordIds.push(token.id);
    if (sourceStarts?.has(token.id)) verse.sourceStarts!.push(token.id);
  }
  if (input.verseLines?.length) {
    const order = new Map(tokens.map((token, index) => [token.id, index]));
    for (const verse of verses) {
      const lines = input.verseLines.filter((line) => line.bcv === verse.bcv);
      if (lines.length > 0) verse.lines = placeVerseLines(verse.translation, lines, order);
    }
  }
  // 合译跨节：首句所在的节译到合并组末句所在的节；中间、后面的节自己没有译文的，并进首句那节
  const reach = new Map<number, number>();
  const ordered = orderTexts(input.texts);
  ordered.forEach((head, index) => {
    if (head.translationSpan < 2) return;
    const last = ordered[Math.min(ordered.length, index + head.translationSpan) - 1].bcv;
    reach.set(head.bcv, Math.max(reach.get(head.bcv) ?? head.bcv, last));
  });
  verses.forEach((verse, index) => {
    const end = reach.get(verse.bcv);
    if (verse.translation.length === 0 || end === undefined) return;
    for (const next of verses.slice(index + 1)) {
      if (next.bcv > end || next.translation.length > 0) break;
      verse.through = next.bcv;
    }
  });

  // wayyiqtol、weqatal 的 וַ / וְ 已并进动词块（chipsOf）：着色随动词，显示时与动词连成一个词
  for (const clause of clauses) {
    const [lead, verb] = clause.chips.find((chip) => chip.role === 'v')?.wordIds ?? [];
    if (isOT && /^(Way|WQtl)/.test(clause.type) && lead && verb && /^[HA][Cc]$/.test(words[lead].morph) && words[lead].after === '') {
      Object.assign(words[lead], { tense: words[verb].tense, mood: words[verb].mood, bound: true });
    }
  }
  // 备注里的子句 id、词 id 换成经文编号与原文（records、补词说明、译法说明、逻辑关系的说明、待复核的理由）
  const readable = (value: string) => readableIds(value, tokenById);
  const readableText = (parts: DiagramText) => parts.forEach((part) => {
    if (part.note) part.note = readable(part.note);
    if (part.brief) part.brief = readable(part.brief);
    if (part.wordNote) part.wordNote = readable(part.wordNote);
  });
  for (const clause of clauses) {
    clause.records.forEach((record) => { record.text = readable(record.text); });
    readableText(clause.gist);
    if (clause.logic?.note) clause.logic.note = readable(clause.logic.note);
    if (clause.review?.seedDiff) clause.review.seedDiff = readable(clause.review.seedDiff);
  }
  verses.forEach((verse) => readableText(verse.translation));
  for (const word of Object.values(words)) {
    if (word.renderingNote) word.renderingNote = readable(word.renderingNote);
  }
  return { title: input.title, isOT, narrative: !isOT && input.narrative === true, verses, words, clauses };
}

/** 经文范围的简写：`7`、`7:17`、`7:17-18`、`7:17-8:3`。 */
export function rangeLabel(range: ScriptureRange): string {
  const startChapter = chapterFromBcv(range.startBcv);
  const endChapter = chapterFromBcv(range.endBcv);
  const startVerse = range.startBcv % 1000;
  const endVerse = range.endBcv % 1000;
  if (endVerse === 999 && startVerse <= 1) {
    return startChapter === endChapter ? `${startChapter}` : `${startChapter}-${endChapter}`;
  }
  if (startChapter === endChapter) {
    return startVerse === endVerse ? `${startChapter}:${startVerse}` : `${startChapter}:${startVerse}-${endVerse}`;
  }
  return `${startChapter}:${startVerse}-${endChapter}:${endVerse}`;
}

/** 新约叙事书卷：马太福音至使徒行传、启示录。书信的主线另作处理。 */
const NARRATIVE_BOOKS = new Set([40, 41, 42, 43, 44, 66]);

/** 词典释义很长时截断，单个页面不至于过大。 */
const DEFINITION_LIMIT = 3000;

/** 词卡用的词典释义：每个来源取第一条（UBS 中文词典在前，其次 STEPBible 简明词典），过长的截短。 */
export function lexiconEntries(db: Pick<BibleDb, 'lookupLexicon'>, strong: string): DiagramLexiconEntry[] {
  const bySource = new Map<string, DiagramLexiconEntry>();
  for (const { source, lemma, gloss, definition } of db.lookupLexicon(strong)) {
    if (bySource.has(source)) continue;
    bySource.set(source, { source, lemma, gloss, definition: definition.length > DEFINITION_LIMIT ? `${definition.slice(0, DEFINITION_LIMIT)}…` : definition });
  }
  return [...bySource.values()];
}

export async function loadDiagram(db: BibleDb, store: WorkFileStore, range: ScriptureRange): Promise<DiagramData> {
  db.setMorphOverrides(() => store.morphOverrides.current());
  const clauses: ClauseEntity[] = [];
  const texts: ClauseText[] = [];
  const poetry: PoetryContent = emptyPoetry();
  const alignments = new Map<string, WordCell[]>();
  for (let chapter = chapterFromBcv(range.startBcv); chapter <= chapterFromBcv(range.endBcv); chapter += 1) {
    // 词级对照：核对 alignment.json，译文改过的行重算并写回（整章，免得只画一段时漏算别的行）
    const chapterTokens = db.tokensInRange(toBcv(range.bookId, chapter, 0), toBcv(range.bookId, chapter, 999));
    const aligned = await ensureAlignment(store, range.bookName, chapter, chapterTokens, { write: true });
    alignmentCells(aligned.file).forEach((cells, key) => alignments.set(key, cells));
    const startBcv = Math.max(toBcv(range.bookId, chapter, 0), range.startBcv);
    const endBcv = Math.min(toBcv(range.bookId, chapter, 999), range.endBcv);
    const inRange = (bcv: number) => bcv >= startBcv && bcv <= endBcv;
    clauses.push(...(await store.readClauseEntities(range.bookName, chapter)).filter((clause) => inRange(parseClauseId(clause.id).bcv)));
    texts.push(...(await store.readClauseTexts(range.bookName, chapter)).filter((text) => inRange(text.bcv)));
    const file = await store.readPoetry(range.bookName, chapter);
    for (const key of ['spans', 'breaks', 'strophes', 'stanzas', 'devices', 'chiasms', 'quotes'] as const) {
      (poetry[key] as unknown[]).push(...(file[key] as unknown[]));
    }
  }
  const tokens = db.tokensInRange(range.startBcv, range.endBcv);
  // 全卷常见的说明：读全卷各章的译文，按 noteKey 计数
  const bookTokens = new Map(db.tokensInRange(toBcv(range.bookId, 1, 0), toBcv(range.bookId, 999, 999)).map((token) => [token.id, token]));
  const bookCounts = new Map<string, number>();
  for (const chapter of new Set([...bookTokens.values()].map((token) => chapterFromBcv(token.bcv)))) {
    for (const text of await store.readClauseTexts(range.bookName, chapter)) {
      for (const rendering of text.renderings) {
        const key = rendering.note ? noteKey(rendering, bookTokens) : null;
        if (key) bookCounts.set(key, (bookCounts.get(key) ?? 0) + 1);
      }
    }
  }
  const commonNotes = new Set([...bookCounts].filter(([, count]) => count >= COMMON_NOTE_BOOK).map(([key]) => key));
  const data = buildDiagram({
    commonNotes,
    syntax: db.syntaxForTokens(tokens.map((token) => token.id)),
    narrative: NARRATIVE_BOOKS.has(range.bookId),
    title: `${range.bookName} ${rangeLabel(range)}`,
    isOT: range.isOT,
    clauses,
    texts,
    tokens,
    morphExpansion: (code) => db.morphExpansion(code),
    alignments,
    verseLines: db.verseLinesInRange(range.startBcv, range.endBcv),
    // 旧约的分段数据来自译本，只用在译文上；原文只照抄本自己的段落标记
    ...(range.isOT ? { sourceStarts: masoreticStarts(tokens) }
      : db.hasParagraphs(range.bookId) ? { sourceStarts: db.paragraphsInRange(range.startBcv, range.endBcv).map((item) => item.tokenId) } : {}),
  });
  const quoteTranslations = new Map<string, string[]>();
  for (const quote of poetry.quotes) {
    quoteTranslations.set(quote.ot, await otTranslation(store, quote.ot));
  }
  const poetryView = buildPoetryView({ poetry, tokens, clauses, texts, diagramClauses: data.clauses, quoteTranslations, alignments });
  const lexicon: Record<string, DiagramLexiconEntry[]> = {};
  for (const strong of new Set(tokens.map((token) => token.strong))) {
    lexicon[strong] = lexiconEntries(db, strong);
  }
  await attachComparison(store, range, data.clauses);
  return { ...data, lexicon, ...(poetryView ? { poetry: poetryView } : {}) };
}

const COMPARE_KIND_ZH: Record<string, string> = { lexical: '用词', grammar: '语法', syntax: '句法', meaning: '意思', omission: '漏译', addition: '增译' };

/** 对照纠错（comparison.json）里还没处理的差异，挂到对应子句上。 */
async function attachComparison(store: WorkFileStore, range: ScriptureRange, clauses: DiagramClause[]): Promise<void> {
  const byClause = new Map<string, string[]>();
  for (let chapter = chapterFromBcv(range.startBcv); chapter <= chapterFromBcv(range.endBcv); chapter += 1) {
    for (const verse of await store.readComparison(range.bookName, chapter)) {
      for (const item of verse.items) {
        if (item.status !== 'open' || !item.sub) continue;
        const key = `${verse.bcv}${item.sub}`;
        const line = `${COMPARE_KIND_ZH[item.kind] ?? item.kind}（${item.source}）：本译「${item.ours}」/ 参照「${item.theirs}」— ${item.reason}`;
        byClause.set(key, [...(byClause.get(key) ?? []), line]);
      }
    }
  }
  for (const clause of clauses) {
    const lines = byClause.get(clause.id);
    if (lines) clause.compare = lines;
  }
}

/** 工作目录里某段旧约的译文（按节，诗行用换行）；新约引用旧约时悬停显示。 */
async function otTranslation(store: WorkFileStore, ref: string): Promise<string[]> {
  try {
    const ot = parseScriptureRange(ref);
    const lines: string[] = [];
    for (let chapter = chapterFromBcv(ot.startBcv); chapter <= chapterFromBcv(ot.endBcv); chapter += 1) {
      const texts = (await store.readClauseTexts(ot.bookName, chapter)).filter((text) => text.bcv >= ot.startBcv && text.bcv <= ot.endBcv && text.translationSpan > 0);
      const byVerse = new Map<number, string[]>();
      texts.forEach((text) => byVerse.set(text.bcv, [...(byVerse.get(text.bcv) ?? []), formattedMarkup(text.formatted)]));
      byVerse.forEach((parts, bcv) => lines.push(`${chapter}:${bcv % 1000} ${parts.join('\n')}`));
    }
    return lines;
  } catch {
    return [];
  }
}
