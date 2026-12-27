/**
 * 词法说明中文化：把 STEPBible 词法代码的英文展开（morph_code.expansion，「Function=Verb; Tense=Aorist; …」）译成中文，
 * 如「动词 · 不定过去时 · 主动态 · 直说语气 · 第三人称 · 单数」。
 *
 * 新约是 Robinson 代码的展开；旧约（OSHB 代码）的展开里词干、动词形式带括注「(hence Action=…; Voice=…)」，
 * 词干取其中的作用（使役、加强）与语态（被动、反身）写成括注，动词形式写中文名加学界通用的转写名（wayyiqtol 等）。
 * 用词与结构图一致（直说、祈使、属格、附属形……）。
 * 认不得的值照原文保留，不丢信息。
 */

type Field = { key: string; value: string; hence: Map<string, string> };

/** 按顶层分号切开（括注里的分号不切），每段拆成 键=值 与括注里的 键=值。 */
function fields(expansion: string): Field[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of expansion) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ';' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean).map((part) => {
    const eq = part.indexOf('=');
    const key = eq < 0 ? part : part.slice(0, eq).trim();
    const rest = eq < 0 ? '' : part.slice(eq + 1).trim();
    // 只有「(hence …)」是括注；「Definite article (Hebrew)」的括号是值的一部分
    const open = rest.indexOf('(hence ');
    const value = (open < 0 ? rest : rest.slice(0, open)).trim();
    const hence = new Map<string, string>();
    if (open >= 0) {
      for (const item of rest.slice(open + 1).replace(/\)\s*$/, '').replace(/^hence\s+/, '').split(';')) {
        const at = item.indexOf('=');
        if (at > 0) hence.set(item.slice(0, at).trim(), item.slice(at + 1).trim());
      }
    }
    return { key, value, hence };
  });
}

const FUNCTION: Record<string, string> = {
  Adjective: '形容词', Adverb: '副词', 'Adverb or adverb and particle combined': '副词', 'Aramaic transliterated word': '亚兰文音译词',
  Conjunction: '连词', 'Correlative or Interrogative pronoun': '关联或疑问代词', 'Correlative pronoun': '关联代词', 'Definite article': '冠词',
  'Demonstrative pronoun': '指示代词', 'Demonstrative pronoun+Conjunction': '指示代词（与连词合写）', 'Indeclinable Noun of Other type': '不变格名词',
  'Indeclinable Proper Noun': '不变格专有名词', 'Indefinite pronoun': '不定代词', Interjection: '感叹词', 'Interrogative Particle': '疑问小品词',
  'Interrogative pronoun': '疑问代词', 'Negative Particle': '否定小品词', Noun: '名词', Particle: '小品词', 'Particle or Disjunctive': '小品词',
  'Personal pronoun': '人称代词', 'Possessive pronoun': '物主代词', Preposition: '介词', Pronoun: '代词', 'Reciprocal pronoun': '相互代词',
  'Reflexive pronoun': '反身代词', 'Relative pronoun': '关系代词', Suffix: '后缀', Verb: '动词',
};

/**
 * 旧约名词性词的 Form 与词类合成一个词（「普通名词」「定冠词」「代词后缀」）；键为「词类|Form」。
 * 标注里的 Conditional 大半是 כִּי，另有 אִם、לְמַעַן、פֶּן，不限于条件，所以叫「从句连词」。
 */
const FUNCTION_FORM: Record<string, string> = {
  'Noun|Common': '普通名词', 'Noun|Proper': '专有名词', 'Noun|Gentilic': '族名', 'Noun|Title': '称号',
  'Adjective|Common': '形容词', 'Adjective|Numerical': '基数词', 'Adjective|Numerical position': '序数词', 'Adjective|Gentilic': '族名形容词',
  'Pronoun|Personal': '人称代词', 'Pronoun|Demonstrative': '指示代词', 'Pronoun|Interrogative': '疑问代词', 'Pronoun|Relative': '关系代词',
  'Pronoun|Indefinite': '不定代词',
  'Particle|Definite article (Hebrew)': '定冠词', 'Particle|Definite article (Aramaic)': '定冠词', 'Particle|Object indicator': '宾语标记',
  'Particle|Negative': '否定词', 'Particle|Interrogative': '疑问词', 'Particle|Interjection': '感叹词', 'Particle|Demonstrative': '指示词',
  'Particle|Relative': '关系词', 'Particle|Conditional': '从句连词', 'Particle|Affirmation': '肯定词', 'Particle|Exhortation': '劝勉词',
  'Suffix|Personal': '代词后缀', 'Suffix|Directional': '方向 he 后缀', 'Suffix|Paragogic Hé': '附加 he', 'Suffix|Paragogic Nun': '附加 nun',
  'Preposition|Definite': '介词（含冠词）', 'Conjunction|Consecutive': '连续 vav',
};

/** 旧约动词形式：中文名加转写名。 */
const VERB_FORM: Record<string, string> = {
  Perfect: '完成式（qatal）', Imperfect: '未完成式（yiqtol）', 'Consecutive Imperfect': '连续未完成式（wayyiqtol）',
  'Consecutive Perfect': '连续完成式（weqatal）', 'Conjunction+Imperfect': '连词 + 未完成式（weyiqtol）', Imperative: '祈使式',
  Participle: '主动分词', 'Participle passive': '被动分词', Infinitive: '不定式',
};
/** 新约的 Form（Robinson 展开里分词、不定式写在 Form）。 */
const GREEK_FORM: Record<string, string> = { Participle: '分词', Infinitive: '不定式' };

const TENSE: Record<string, string> = {
  Present: '现在时', Imperfect: '未完成时', Future: '将来时', Aorist: '不定过去时', Perfect: '完成时', Pluperfect: '过去完成时',
  'indefinite tense': '时态不明',
};
const VOICE: Record<string, string> = {
  Active: '主动态', Middle: '中间态', Passive: '被动态', 'Middle or Passive': '中被同形',
  'Middle Deponent': '中间态（异态）', 'Passive Deponent': '被动态（异态）', 'Middle or Passive Deponent': '中被同形（异态）',
  'impersonal active': '无人称主动态', 'indefinite voice': '语态不明',
};
const MOOD: Record<string, string> = { Indicative: '直说语气', Subjunctive: '虚拟语气', Optative: '祈愿语气', Imperative: '祈使语气' };
/** 旧约未完成式里另标的语气（括注里写明是 jussive、cohortative 的才标；Indicative/jussive 两可的不标）。 */
const HEBREW_MOOD: Record<string, string> = { Jussive: '祈愿式（jussive）', jussive: '祈愿式（jussive）', Cohortative: '鼓励式（cohortative）' };
const PERSON: Record<string, string> = {
  '1st': '第一人称', First: '第一人称', '1st Person': '第一人称', '2nd': '第二人称', Second: '第二人称', '2nd Person': '第二人称',
  '3rd': '第三人称', Third: '第三人称', '2nd Plural': '第二人称复数', '2nd Singular': '第二人称单数',
};
const CASE: Record<string, string> = { Nominative: '主格', Accusative: '宾格', Genitive: '属格', Dative: '与格', Vocative: '呼格' };
const NUMBER: Record<string, string> = { Singular: '单数', Plural: '复数', Dual: '双数' };
const GENDER: Record<string, string> = { Masculine: '阳性', Feminine: '阴性', Neuter: '中性', 'Either gender': '通性' };
const STATE: Record<string, string> = { Absolute: '独立形', Construct: '附属形', Definite: '限定形' };
const EXTRA: Record<string, string> = {
  Comparative: '比较级', Superlative: '最高级', 'Contracted form': '缩合形', 'Attic Greek form': '阿提卡形', Negative: '否定',
  Interrogative: '疑问', Numeral: '数词', Abbreviated: '缩写', 'Abbreviated Numeral': '缩写数词', 'Apocopated form': '短缩形', Aeolic: '伊奥利亚形',
  Transitive: '及物', 'Indeclinable Letter': '字母', 'IRRegular or impure form': '不规则形',
};
const NAME_TYPE: Record<string, string> = {
  Individual: '人名', Location: '地名', Gentilic: '族名', Title: '称号', Type: '类名', 'Person Gentilic': '人名（族名）',
  'Location Gentilic': '地名（族名）', 'Individual Gentilic': '人名（族名）', 'Title Gentilic': '称号（族名）',
  'Person name Transcribed from Aramaic': '人名（音译自亚兰文）',
};
const ORIGIN: Record<string, string> = {
  'Transcribed from Aramaic': '音译自亚兰文', 'Transcribed from Hebrew': '音译自希伯来文',
  'Title Transcribed from Aramaic': '称号，音译自亚兰文', 'Title Transcribed from Hebrew': '称号，音译自希伯来文',
};

/** 词干的括注：作用（使役、加强）与语态（被动、反身）；Qal 等简单主动的不注。 */
function stemNote(hence: Map<string, string>): string {
  const action = hence.get('Action') ?? '';
  const voice = hence.get('Voice') ?? '';
  const notes = [
    /^Causative/.test(action) ? '使役' : /^Intensive/.test(action) ? '加强' : '',
    /^Passive/.test(voice) ? '被动' : /^Reflexive/.test(voice) ? '反身' : '',
  ].filter(Boolean);
  return notes.length > 0 ? `（${notes.join('·')}）` : '';
}

/**
 * 英文词法展开译成中文；没有展开（代码不在表里）时返回 null。两个词合写的（各段以「 + 」相连）逐段译，仍以「 + 」相连。
 * nextMorph 是下一个词的词法代码：旧约介词接代词后缀时（לָהֶם、בּוֹ）标注也写成含冠词，其实没有，这时只说「介词」。
 */
export function morphZh(expansion: string | null | undefined, nextMorph?: string | null): string | null {
  if (!expansion) return null;
  if (expansion.includes(' + ')) return expansion.split(' + ').map((part) => morphZh(part)).join(' + ');
  const list = fields(expansion);
  const func = list.find((field) => field.key === 'Function')?.value ?? '';
  const isVerb = func === 'Verb';
  const hebrew = list.some((field) => field.hence.size > 0 || field.key === 'Stem' || field.key === 'State');
  const out: string[] = [];
  const formField = list.find((field) => field.key === 'Form');
  const beforeSuffix = func === 'Preposition' && /^[HA]Sp/.test(nextMorph ?? '');
  const merged = beforeSuffix ? FUNCTION.Preposition : formField && !isVerb ? FUNCTION_FORM[`${func}|${formField.value}`] : undefined;
  for (const { key, value, hence } of list) {
    switch (key) {
      case 'Function':
        out.push(merged ?? FUNCTION[value] ?? value);
        break;
      case 'Form': {
        if (merged) break;
        if (!isVerb) {
          out.push(value);
          break;
        }
        if (!hebrew) {
          out.push(GREEK_FORM[value] ?? value);
          break;
        }
        const infinitive = value === 'Infinitive' ? list.find((field) => field.key === 'State')?.value : undefined;
        out.push(infinitive ? `不定式${STATE[infinitive] ?? infinitive}` : VERB_FORM[value] ?? value);
        const mood = HEBREW_MOOD[hence.get('Mood') ?? ''];
        if (mood) out.push(mood);
        break;
      }
      case 'Stem':
        out.push(`${value} 词干${stemNote(hence)}`);
        break;
      case 'Tense':
        out.push(value.startsWith('2nd ') ? `第二${TENSE[value.slice(4)] ?? value.slice(4)}` : TENSE[value] ?? value);
        break;
      case 'Voice':
        out.push(VOICE[value] ?? value);
        break;
      case 'Mood':
        out.push(MOOD[value] ?? value);
        break;
      case 'Person':
        out.push(PERSON[value] ?? value);
        break;
      case 'Case':
        out.push(CASE[value] ?? value);
        break;
      case 'Number':
        out.push(NUMBER[value] ?? value);
        break;
      case 'Gender':
        if (GENDER[value]) out.push(GENDER[value]);
        break;
      case 'State':
        // 不定式的独立形、附属形已并进「不定式独立形」
        if (!(isVerb && formField?.value === 'Infinitive')) out.push(STATE[value] ?? value);
        break;
      case 'Extra': {
        // 「否定小品词」再标「否定」是重复，略去
        const extra = EXTRA[value] ?? value;
        if (!out.some((item) => item.includes(extra))) out.push(extra);
        break;
      }
      case 'Name type':
        if (value) out.push(NAME_TYPE[value] ?? value);
        break;
      case 'Original language':
      case 'Name in Original language':
        out.push(ORIGIN[value] ?? value);
        break;
      case 'Adj.Numb.':
        out.push(value === 'Indeclinable Numeral' ? '不变格数词' : value);
        break;
      case 'Indeclinable':
        if (!func.startsWith('Indeclinable')) out.push('不变格');
        break;
      default:
        out.push(value ? `${key}=${value}` : key);
    }
  }
  return [...new Set(out.filter(Boolean))].join(' · ');
}
