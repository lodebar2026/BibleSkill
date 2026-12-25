/** 旧约原文的段落标记 פ / ס：对照阅读、结构图和网站的静态经文共用同一种画法。 */

const TITLE = { פ: '开放段（פתוחה）：另起一行', ס: '封闭段（סתומה）：行内空开' };
const esc = (value: string) => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

/** 词后的标点与空格；末尾的 פ / ס 包一层（.pesamekh，悬停看说明；大小、颜色与经文相同），其余照原样。 */
export function tailHtml(after: string): string {
  const [, before, letter, space] = /^(.*?)([פס])(\s*)$/u.exec(after) ?? [];
  if (!letter) {
    return esc(after);
  }
  return `${esc(before)}<span class="pesamekh${letter === 'ס' ? ' closed' : ''}" title="${TITLE[letter as 'פ' | 'ס']}">${letter}</span>${space}`;
}
