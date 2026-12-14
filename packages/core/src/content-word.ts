import { morphInfo, type WordClass } from './align-morph.js';

/**
 * 实词判定：用词统一只强制检查实词（名词、动词、形容词含数词、专名）。
 * 虚词（介词、连词、冠词、代词、小品词、希伯来前后缀）允许随中文语法变化。
 *
 * - 希伯来/亚兰词法带语言前缀：`HNcmsa`、`AVqp3ms`，第二个字符是词类
 * - 希腊 Robinson 词法：`N-NSF`、`V-AAI-3S`、`A-NPF`
 * - STEPBible 的 H9xxx 是前缀/后缀等功能语素
 */
export function isContentWord(morph: string, strong: string): boolean {
  if (/^H9\d{3}/.test(strong)) {
    return false;
  }
  if (/^[HA][A-Za-z]/.test(morph) && !morph.includes('-')) {
    return ['N', 'V', 'A'].includes(morph.charAt(1));
  }
  return /^(N|V|A)-/.test(morph);
}

/** 查学术词典时分的词类：在词级对照的词类（morphInfo）上再分出专名、数词、副词、小品词。冠词、宾格标记、后缀等不查词典，没有词类。 */
export const LEXICON_CLASSES = ['verb', 'noun', 'proper', 'adjective', 'numeral', 'preposition', 'conjunction', 'adverb', 'negation',
  'pronoun', 'relative', 'particle', 'interjection'] as const;
export type LexiconClass = typeof LEXICON_CLASSES[number];
export type WordLanguage = 'hebrew' | 'aramaic' | 'greek';

const FROM_MORPH: Partial<Record<WordClass, LexiconClass>> = {
  verb: 'verb', noun: 'noun', adj: 'adjective', prep: 'preposition', conj: 'conjunction', neg: 'negation', rel: 'relative',
  pron: 'pronoun', demo: 'pronoun', interj: 'interjection', interrog: 'particle',
};

/**
 * 词的语言与查词典用的词类。旧约：Np / Ng 专名，Ac / Ao 数词，D 副词，其余 T 小品词；关系代词 Pr 算关系词。
 * 新约：ADV 副词，PRT 小品词。
 */
export function lexiconClass(token: { id: string; morph: string }): { lang: WordLanguage; pos?: LexiconClass } {
  const morph = token.morph ?? '';
  const ot = token.id.startsWith('o');
  const lang: WordLanguage = !ot ? 'greek' : morph.startsWith('A') ? 'aramaic' : 'hebrew';
  const info = morphInfo(token);
  if (ot) {
    const code = morph.slice(1, 3);
    if (info.cls === 'noun' && (code === 'Np' || code === 'Ng')) return { lang, pos: 'proper' };
    if (info.cls === 'adj' && (code === 'Ac' || code === 'Ao')) return { lang, pos: 'numeral' };
    if (code === 'Pr') return { lang, pos: 'relative' };
    if (info.cls === 'other' && code[0] === 'D') return { lang, pos: 'adverb' };
    if (info.cls === 'other' && code[0] === 'T') return { lang, pos: 'particle' };
  } else if (info.cls === 'other') {
    const head = morph.split('-')[0];
    if (head === 'ADV') return { lang, pos: 'adverb' };
    if (head === 'PRT') return { lang, pos: 'particle' };
  }
  return { lang, pos: FROM_MORPH[info.cls] };
}
