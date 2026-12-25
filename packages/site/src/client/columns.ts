/** 左右两栏的宽度：二分找比例，让原文、译文两栏尽量一样高（原文栏越宽越矮，高度差单调）。 */
const MIN = 0.3;
const MAX = 0.7;

export function fitColumns(): void {
  const card = document.querySelector<HTMLElement>('#textCard');
  const text = card?.querySelector<HTMLElement>('#text');
  const trans = card?.querySelector<HTMLElement>('#trans');
  if (!card || !text || !trans || !document.body.matches('.mode-read.read-cols')) return;
  let lo = MIN;
  let hi = MAX;
  card.classList.add('measuring');
  for (let i = 0; i < 10; i += 1) {
    const mid = (lo + hi) / 2;
    card.style.setProperty('--cols', `minmax(0, ${mid}fr) minmax(0, ${1 - mid}fr)`);
    if (text.offsetHeight > trans.offsetHeight) lo = mid;
    else hi = mid;
  }
  card.classList.remove('measuring');
}
