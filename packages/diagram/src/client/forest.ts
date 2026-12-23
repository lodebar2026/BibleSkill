/** 结构图：每个子句一行，按原文先后排，缩进 = 从属层级；引语框架、过渡句引出的从句排在母句那一行的行尾。 */
import { renderBox } from './box.js';
import { $, esc } from './dom.js';
import { type Clause, D, byId, descendants, firstWord, formOf, kids, lastWord, mainline, poemMode, poemWords, words } from './model.js';
import { renderPoem } from './poetry/view.js';

// 词数：旧约一个词可能由几个语素组成（לֵ־אמֹר），语素之间 after 为空
const wordCount = (ids: string[]) => ids.filter((id, i) => i === ids.length - 1 || words[id].after !== '').length;
// 引语框架：只有一个说话动词（λέγω、εἶπον、φημί、ἀποκρίνομαι、λαλέω、אָמַר、דָּבַר）、下面还挂着引出的话，
// 母句已经画出来时，放到母句那一行的行尾。נִחַשְׁתִּי 这类带内容从句的普通动词不算
const SPEECH = /^(G3004|G2036|G5346|G0611|G2980|H0559|H1696)/;
const isSide = (clause: Clause) => {
  const ids = clause.chips.flatMap((chip) => chip.wordIds);
  return Boolean(clause.parentId && byId.has(clause.parentId) && kids.has(clause.id))
    && wordCount(ids) === 1 && ids.some((id) => SPEECH.test(words[id].strong));
};
// 过渡句：旧约只有一个 הָיָה（וַיְהִי、וְהָיָה），新约是 ἐγένετο（δέ）加不定式主语（徒 9:32a、43a），
// 除连词、状语外没有别的成分，且不超过 3 个词（徒 9:37a 带 ἐν ταῖς ἡμέραις ἐκείναις 的照常单占一行）。
// 它引出的第一个从句排在它同一行的行尾
const isMarker = (clause: Clause) => {
  if (!kids.has(clause.id)) {
    return false;
  }
  if (D.isOT) {
    const ids = clause.chips.flatMap((chip) => chip.wordIds);
    return wordCount(ids) === 1 && ids.some((id) => /^H1961/.test(words[id].strong));
  }
  const verb = clause.chips.filter((chip) => chip.role === 'v');
  return wordCount(clause.chips.flatMap((chip) => chip.wordIds)) <= 3 && verb.length === 1 && verb[0].wordIds.length === 1 && /^G1096/.test(words[verb[0].wordIds[0]].strong)
    && clause.chips.every((chip) => chip.role === 'v' || chip.role === 'conj' || chip.role === 'adv');
};
const besideMarker = (clause: Clause) => {
  const parent = clause.parentId ? byId.get(clause.parentId) : undefined;
  return Boolean(parent && isMarker(parent) && kids.get(parent.id)!.map((id) => byId.get(id)!)
    .sort((a, b) => firstWord(a).localeCompare(firstWord(b)))[0] === clause);
};

/**
 * 前置的从句 P 排在它的上层句 Q 之前，P 下面的从句 X 字面上却夹在 Q 里面（徒 16:19c ὅτι ἐξῆλθεν … 挂 19a ἰδόντες，
 * 夹在主句 19b 的主语与谓语之间）：按首词排会把 X 排到 Q 下面，连回 P 的线要绕过 Q，看着像是 Q 的从句。
 * 这时把 X 连同它下面的从句整组挪到 P 那一组的末尾、Q 之前；X 在 Q 里的位置仍由 Q 的占位符标出。
 */
function liftOutOfEncloser(ordered: Clause[]): void {
  const ancestors = (clause: Clause): Clause[] => {
    const parent = clause.parentId ? byId.get(clause.parentId) : undefined;
    return parent ? [parent, ...ancestors(parent)] : [];
  };
  for (const clause of [...ordered]) {
    const parent = clause.parentId ? byId.get(clause.parentId) : undefined;
    if (!parent) {
      continue;
    }
    const [from, at] = [ordered.indexOf(parent), ordered.indexOf(clause)];
    const encloser = ancestors(parent).find((outer) => {
      const index = ordered.indexOf(outer);
      return index > from && index < at && firstWord(outer).localeCompare(firstWord(clause)) < 0 && lastWord(clause).localeCompare(lastWord(outer)) < 0;
    });
    if (!encloser) {
      continue;
    }
    const group = new Set([clause.id, ...descendants(clause.id)]);
    const moved = ordered.filter((item) => group.has(item.id));
    const rest = ordered.filter((item) => !group.has(item.id));
    // P 那一组：P 和它已排在 Q 之前的从句
    const before = new Set([parent.id, ...descendants(parent.id)]);
    let insertAt = rest.indexOf(parent) + 1;
    while (insertAt < rest.length && before.has(rest[insertAt].id) && rest[insertAt] !== encloser) {
      insertAt += 1;
    }
    rest.splice(insertAt, 0, ...moved);
    ordered.splice(0, ordered.length, ...rest);
  }
}

/**
 * 段首（小标题、段前空隙）画在哪个子句前面：键是图上的子句，值是它前面要开的段。
 * 段首子句的分词句、从句可能提到了它上方（徒 18:18b 排在 18a 之上），原文里却在段首之后，属于这一段：
 * 段首跟着移到这些子句之前，不夹在它们与段首子句之间。段首在节中时，原文在它前面的子句不动。
 */
function paragraphStarts(ordered: Clause[]): Map<string, NonNullable<Clause['paragraph']>> {
  const starts = new Map<string, NonNullable<Clause['paragraph']>>();
  const inPoem = (clause: Clause) => poemMode && poemWords.has(firstWord(clause));
  ordered.forEach((clause, index) => {
    if (!clause.paragraph) {
      return;
    }
    let at = index;
    while (at > 0 && !inPoem(clause) && !inPoem(ordered[at - 1]) && firstWord(ordered[at - 1]).localeCompare(firstWord(clause)) > 0) {
      at -= 1;
    }
    starts.set(ordered[at].id, clause.paragraph);
  });
  return starts;
}

export function renderForest(): void {
  const forest = $('#forest');
  forest.classList.toggle('ot-forms', mainline && D.clauses.some((clause) => formOf(clause)));
  // 按原文先后；紧挨在所修饰动词前面的分词句（above）整组提到母句上方（徒 9:38c–d 排在 38b 之上）
  const sorted = [...D.clauses].sort((a, b) => firstWord(a).localeCompare(firstWord(b)));
  const ordered: Clause[] = [];
  const emit = (clause: Clause): void => {
    sorted.filter((item) => item.above === clause.id).forEach(emit);
    ordered.push(clause);
  };
  sorted.filter((clause) => !clause.above).forEach(emit);
  liftOutOfEncloser(ordered);
  // 原文里紧接着母句：两者之间的子句都嵌在母句里面（首词在母句末词之前，如 徒 8:7a 的 ⟨7b⟩），或已排在母句那一行。
  // 隔着别的子句时（如 徒 8:9d λέγων 前面是 9b、9c）照常另起一行，不打乱原文顺序
  const follows = (clause: Clause, parentBox: HTMLElement) => {
    const parent = byId.get(clause.parentId!)!;
    const between = ordered.slice(ordered.indexOf(parent) + 1, ordered.indexOf(clause));
    return between.every((item) => lastWord(parent).localeCompare(firstWord(item)) > 0
      || $(`[data-box="${item.id}"]`)?.parentElement === parentBox.parentElement && parentBox.parentElement!.classList.contains('row'));
  };
  // 诗行视图：首词在诗行里的子句不单画方框，诗行按原文先后整块排在散文方框之间
  const colons = poemMode ? [...D.poetry!.colons] : [];
  const flush = (before: string | null) => {
    let count = 0;
    while (count < colons.length && (before === null || colons[count].wordIds[0].localeCompare(before) < 0)) {
      count += 1;
    }
    if (count > 0) {
      renderPoem(colons.splice(0, count), forest);
    }
  };
  const starts = paragraphStarts(ordered);
  let lastVerse = '';
  for (const clause of ordered) {
    const verse = clause.id.replace(/[a-z]+$/, '');
    if (poemMode && poemWords.has(firstWord(clause))) {
      const title = starts.get(clause.id)?.title;
      if (title) {
        flush(firstWord(clause));
        forest.insertAdjacentHTML('beforeend', `<div class="ptitle">${esc(title)}</div>`);
      }
      continue;
    }
    flush(firstWord(clause));
    const parentBox = isSide(clause) || besideMarker(clause) ? $(`[data-box="${clause.parentId}"]`) : null;
    if (parentBox && follows(clause, parentBox)) {
      let row = parentBox.parentElement!;
      if (!row.classList.contains('row')) {
        row = document.createElement('div');
        // 节首的上边距移到整行上，行里的方框顶边对齐
        row.className = `row${parentBox.classList.contains('vstart') ? ' vstart' : ''}`;
        parentBox.classList.remove('vstart');
        parentBox.replaceWith(row);
        row.append(parentBox);
      }
      // 过渡句一行：两框竖向居中，连线走在中部（见 wires/routes.ts）
      row.classList.toggle('marker', besideMarker(clause));
      renderBox(clause, row, false).classList.add('side');
    } else {
      // 段首：有小标题时先加标题行，没有时方框上方多留一点空
      const paragraph = starts.get(clause.id) ?? null;
      if (paragraph?.title) {
        forest.insertAdjacentHTML('beforeend', `<div class="ptitle">${esc(paragraph.title)}</div>`);
      }
      renderBox(clause, forest, verse !== lastVerse).classList.toggle('pstart', paragraph !== null && !paragraph.title);
    }
    lastVerse = verse;
  }
  flush(null);
  // 带标签的从句紧挨在母句上方时（徒 10:15b ἃ ὁ θεὸς ἐκαθάρισεν 是 15c κοίνου 的宾语），连线从上面直下进母句框：
  // 母句框（或它所在的那一行）上方多留空隙，标签放在框外那段竖线上。中间隔着别的框时连线走沟槽，竖线够长，不用留（徒 7:35a → 35d）
  for (const clause of ordered) {
    const parent = clause.parentId ? byId.get(clause.parentId) : undefined;
    if (clause.wireLabel && parent && ordered.indexOf(parent) === ordered.indexOf(clause) + 1) {
      const box = $(`[data-box="${parent.id}"]`);
      const holder = box?.parentElement?.classList.contains('row') ? box.parentElement : box;
      holder?.classList.add('wla');
    }
  }
}
