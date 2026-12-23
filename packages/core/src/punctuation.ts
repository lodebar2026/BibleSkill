/**
 * 中文里误用的半角标点改成全角：模型偶尔整段用半角的逗号、分号、问号（传 5:1-7）。
 * 只改紧挨着中文字或中文标点的，章节号（4:3）、外文、JSON 里的不动。全角标点自带间隔，后面多出的一个空格去掉。
 */
const ZH = '\\u4e00-\\u9fff\\u3400-\\u4dbf“”‘’「」『』（）《》〈〉〔〕…。，、；：？！';
const FULL: Record<string, string> = { ',': '，', ';': '；', ':': '：', '?': '？', '!': '！' };
const HALF_WIDTH = new RegExp(`(?<=[${ZH}\\]])([,;:?!]) ?|([,;:?!]) ?(?=[${ZH}\\[])`, 'g');
const HAS_ZH = /[\u4e00-\u9fff]/;

export function fullWidthPunctuation(text: string): string {
  return HAS_ZH.test(text) ? text.replace(HALF_WIDTH, (_, after?: string, before?: string) => FULL[(after ?? before)!]) : text;
}

/** 对象、数组里的每个字符串都改（提交的译文、子句分析、诗歌结构：正文、说明、标题一起）。 */
export function fullWidthDeep<T>(value: T): T {
  if (typeof value === 'string') return fullWidthPunctuation(value) as T;
  if (Array.isArray(value)) return value.map(fullWidthDeep) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fullWidthDeep(item)])) as T;
  }
  return value;
}
