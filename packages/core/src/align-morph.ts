/**
 * 词级对照用的词法要点：词类，以及会在中文里带出字来的语法特征（人称、数、属格 / 附属形、体、被动、意愿式）。
 * 旧约是 TAHOT 的词法码（HVqp3ms、HNcmpa、HSp3ms…，亚兰文以 A 开头），新约是 Robinson 码（V-2AAI-3S、N-GPM、P-1GS…）。
 * 只认对照要用到的，认不出的归 other。
 */

/**
 * interj：叹词（הִנֵּה、נָא、ἰδού）；interrog：疑问小品词（疑问的 הֲ）；
 * dir：表方向的 ה（אַרְצָה「往地上」）；para：不单独翻译的附加 ה、נ（H9012、H9013）。
 */
export type WordClass = 'verb' | 'noun' | 'adj' | 'pron' | 'suffix' | 'article' | 'prep' | 'conj' | 'neg' | 'rel' | 'demo' | 'object' | 'interj' | 'interrog'
  | 'dir' | 'para' | 'other';

export type MorphInfo = {
  testament: 'ot' | 'nt';
  cls: WordClass;
  person?: '1' | '2' | '3';
  plural?: boolean;
  /** 代词、代词词尾的性：阳、阴、中（通性不记）；对「他、她、它」「你、妳」用。 */
  gender?: 'm' | 'f' | 'n';
  /** 新约属格；旧约代词词尾（「他的」）。 */
  genitive?: boolean;
  /** 新约名词性词与分词的格：N 主格、G 属格、D 与格、A 宾格、V 呼格。 */
  nounCase?: 'N' | 'G' | 'D' | 'A' | 'V';
  /** 旧约附属形（construct）：后面的词是它的属格（「神的灵」的「的」由「灵」的附属形带出）。 */
  construct?: boolean;
  /** 体：完成（不定过去、完成、过去完成；qatal、wayyiqtol）、进行（现在、未完成、分词）、将来（将来；yiqtol、weqatal）。 */
  aspect?: 'perfective' | 'progressive' | 'future';
  passive?: boolean;
  /** 祈使、jussive、cohortative。 */
  volitive?: boolean;
  /** 分词（体的「着」「正」只认分词与新约现在、未完成直说）。 */
  participle?: boolean;
  /** 旧约连接未完成式（וְ 加 yiqtol，OSHB 记 u）：接在祈使、意愿后面常表目的（「好让她生在我膝上」）。 */
  conjunctive?: boolean;
  /** 不定式（旧约附属形、独立形；新约 -N）。 */
  infinitive?: boolean;
};

const HEBREW_PERFECTIVE = new Set(['p', 'w']);
const HEBREW_FUTURE = new Set(['i', 'q', 'u']);
const HEBREW_VOLITIVE = new Set(['j', 'h', 'v']);
const HEBREW_PARTICIPLE = new Set(['r', 's']);
/** niphal、pual、hophal（以及亚兰文的被动词干）按被动算。 */
const HEBREW_PASSIVE_STEMS = new Set(['N', 'P', 'H', 'Q', 'M', 'O']);

const genderOf = (code: string | undefined): Pick<MorphInfo, 'gender'> => (code === 'm' || code === 'f' || code === 'n' ? { gender: code } : {});

function hebrew(morph: string): MorphInfo {
  const body = morph.slice(1);
  const info: MorphInfo = { testament: 'ot', cls: 'other' };
  const plural = (n: string | undefined) => n === 'p' || n === 'd';
  switch (body[0]) {
    case 'V': {
      const [stem, form] = [body[1], body[2]];
      info.cls = 'verb';
      if (HEBREW_PASSIVE_STEMS.has(stem) || form === 's') info.passive = true;
      if (HEBREW_PERFECTIVE.has(form)) info.aspect = 'perfective';
      else if (HEBREW_FUTURE.has(form)) info.aspect = 'future';
      else if (HEBREW_PARTICIPLE.has(form)) {
        info.aspect = 'progressive';
        info.participle = true;
      }
      if (HEBREW_VOLITIVE.has(form)) info.volitive = true;
      if (form === 'u') info.conjunctive = true;
      if (form === 'c' || form === 'a') info.infinitive = true;
      if (HEBREW_PARTICIPLE.has(form)) {
        info.plural = plural(body[4]);
        info.construct = body[5] === 'c';
      } else if (/[123]/.test(body[3] ?? '')) {
        info.person = body[3] as MorphInfo['person'];
        info.plural = plural(body[5]);
      }
      return info;
    }
    case 'N':
    case 'A':
      info.cls = body[0] === 'N' ? 'noun' : 'adj';
      info.plural = plural(body[3]);
      info.construct = body[4] === 'c';
      return info;
    case 'P':
      info.cls = body[1] === 'd' ? 'demo' : body[1] === 'p' ? 'pron' : 'other';
      if (/[123]/.test(body[2] ?? '')) {
        info.person = body[2] as MorphInfo['person'];
        info.plural = plural(body[4]);
        Object.assign(info, genderOf(body[3]));
      } else {
        info.plural = plural(body[3]);
      }
      return info;
    case 'S':
      if (body[1] === 'p') {
        Object.assign(info, { cls: 'suffix', person: body[2], plural: plural(body[4]), ...genderOf(body[3]), genitive: true });
      } else if (body[1] === 'd') {
        info.cls = 'dir';
      } else if (body[1] === 'h' || body[1] === 'n') {
        info.cls = 'para';
      }
      return info;
    case 'T':
      // 小品词：d 冠词、o 宾格标记、r 关系词、n 否定、c 连词（כִּי、אִם）、j 叹词（הִנֵּה）、m 指示（זֶה）、i 疑问（הֲ）
      info.cls = ({ d: 'article', o: 'object', r: 'rel', n: 'neg', c: 'conj', j: 'interj', m: 'demo', i: 'interrog' } as Record<string, WordClass>)[body[1]] ?? 'other';
      return info;
    case 'R':
      info.cls = 'prep';
      return info;
    case 'C':
    case 'c':
      info.cls = 'conj';
      return info;
    default:
      return info;
  }
}

const GREEK_NOMINAL = new Set(['N', 'A', 'P', 'R', 'T', 'D', 'F', 'C', 'I', 'K', 'Q', 'X', 'S']);
const GREEK_CLASS: Record<string, WordClass> = { N: 'noun', A: 'adj', P: 'pron', R: 'rel', T: 'article', D: 'demo', F: 'pron', S: 'adj' };

function greek(morph: string): MorphInfo {
  const parts = morph.split('-');
  const info: MorphInfo = { testament: 'nt', cls: 'other' };
  const head = parts[0];
  if (head === 'V') {
    info.cls = 'verb';
    const code = (parts[1] ?? '').replace(/^\d/, '');
    const [tense, voice, mood] = [code[0], code[1], code[2]];
    if ('ARL'.includes(tense)) info.aspect = 'perfective';
    else if ('PI'.includes(tense) && (mood === 'P' || mood === 'I')) info.aspect = 'progressive';
    else if (tense === 'F') info.aspect = 'future';
    if (voice === 'P') info.passive = true;
    if (mood === 'M') info.volitive = true;
    if (mood === 'N') info.infinitive = true;
    if (mood === 'P') {
      info.participle = true;
      info.genitive = parts[2]?.[0] === 'G';
      if (/^[NGDAV]/.test(parts[2] ?? '')) info.nounCase = parts[2][0] as MorphInfo['nounCase'];
      info.plural = parts[2]?.[1] === 'P';
    } else if (/^[123][SP]/.test(parts[2] ?? '')) {
      info.person = parts[2][0] as MorphInfo['person'];
      info.plural = parts[2][1] === 'P';
    }
    return info;
  }
  if (GREEK_NOMINAL.has(head)) {
    info.cls = GREEK_CLASS[head] ?? 'other';
    const code = parts[1] ?? '';
    const [person, rest] = /^[123]/.test(code) ? [code[0] as MorphInfo['person'], code.slice(1)] : [undefined, code];
    if (person) info.person = person;
    info.genitive = rest[0] === 'G';
    if (/^[NGDAV]/.test(rest)) info.nounCase = rest[0] as MorphInfo['nounCase'];
    info.plural = rest[1] === 'P';
    if (info.cls === 'pron') Object.assign(info, genderOf(rest[2]?.toLowerCase()));
    return info;
  }
  if (head === 'PREP') info.cls = 'prep';
  else if (head === 'CONJ' || head === 'COND') info.cls = 'conj';
  else if (head === 'PRT' && parts[1] === 'N') info.cls = 'neg';
  else if (head === 'INJ') info.cls = 'interj';
  return info;
}

/** 词的词法要点；按词 id 分两约（o 旧约、n 新约）。 */
export function morphInfo(token: { id: string; morph: string }): MorphInfo {
  const morph = token.morph ?? '';
  return token.id.startsWith('o') ? hebrew(morph) : greek(morph);
}
