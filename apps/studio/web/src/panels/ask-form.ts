/**
 * 模型请用户确认（ask_user）：问题表单直接放在这一轮里（不弹窗）。单选、多选、是 / 否三种题；单选、多选可另填「其他」，末尾可写补充说明。
 * 「发送回答」只把回答本身（@bs/core/ask-user 的 answerText，不抄问题）交给 onAnswer。
 * 这一轮重画时已选、已写的照样留着（drafts，按轮次记在内存里）。
 */
import { answerText, type AskAnswer, type AskQuestion } from '@bs/core/ask-user';
import { esc } from '../dom.js';

const OTHER = '__other';
const TYPE_LABEL = { single: '单选', multi: '多选', yesno: '是 / 否' } as const;

/** 各轮表单里还没发出的选择与文字：[name, value]。 */
const drafts = new Map<string, Array<[string, string]>>();

function optionHtml(name: string, kind: 'radio' | 'checkbox', label: string, description?: string): string {
  return `<label class="opt"><input type="${kind}" name="${name}" value="${esc(label)}"><span><b>${esc(label)}</b>${description ? `<small>${esc(description)}</small>` : ''}</span></label>`;
}

function questionHtml(question: AskQuestion, index: number, total: number): string {
  const name = `q${index}`;
  const title = question.header ?? (total > 1 ? `问题 ${index + 1}` : '');
  const head = `<legend>${esc(title)}<span class="type">${TYPE_LABEL[question.type]}</span></legend><p class="q">${esc(question.question)}</p>`;
  if (question.type === 'yesno') {
    return `<fieldset class="yesno">${head}<div class="yn">${optionHtml(name, 'radio', '是')}${optionHtml(name, 'radio', '否')}</div></fieldset>`;
  }
  const kind = question.type === 'multi' ? 'checkbox' : 'radio';
  const options = question.options.map((option) => optionHtml(name, kind, option.label, option.description)).join('');
  const other = `<label class="opt other"><input type="${kind}" name="${name}" value="${OTHER}"><span><b>其他</b><input type="text" name="${name}-other" placeholder="自己写"></span></label>`;
  return `<fieldset>${head}${options}${other}</fieldset>`;
}

/** 这一轮里的问题表单（turnId 用来绑定与保留草稿）。 */
export function askFormHtml(turnId: string, questions: AskQuestion[]): string {
  return `<form class="ask" data-ask="${esc(turnId)}">
    ${questions.map((question, index) => questionHtml(question, index, questions.length)).join('')}
    <label class="note">补充说明（可不填）<textarea name="note" rows="2"></textarea></label>
    <div class="actions"><button type="submit" class="primary">发送回答</button></div>
  </form>`;
}

function readAnswers(form: HTMLFormElement, questions: AskQuestion[]): AskAnswer[] {
  const data = new FormData(form);
  return questions.map((_, index) => {
    const picked = data.getAll(`q${index}`).map(String);
    const other = picked.includes(OTHER) ? String(data.get(`q${index}-other`) ?? '').trim() : '';
    return { selected: picked.filter((value) => value !== OTHER), ...(other ? { other } : {}) };
  });
}

/** 重画后把草稿填回去。 */
function restore(form: HTMLFormElement, saved: Array<[string, string]>): void {
  for (const [name, value] of saved) {
    for (const field of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)) {
      if (field instanceof HTMLInputElement && (field.type === 'radio' || field.type === 'checkbox')) {
        if (field.value === value) field.checked = true;
      } else {
        field.value = value;
      }
    }
  }
}

/** 绑定表单（重画后再调用也只绑一次）。onAnswer 收到整理好的回答文字；返回的 Promise 失败时按钮恢复。 */
export function bindAskForm(form: HTMLFormElement, questions: AskQuestion[], onAnswer: (text: string) => Promise<unknown>): void {
  if (form.dataset.bound) return;
  form.dataset.bound = '1';
  const turnId = form.dataset.ask!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const saved = drafts.get(turnId);
  if (saved) restore(form, saved);
  const update = () => {
    drafts.set(turnId, [...new FormData(form)].map(([name, value]) => [name, String(value)]));
    // 每题都选了（选「其他」的要写了字）才能发送
    const answers = readAnswers(form, questions);
    const data = new FormData(form);
    submit.disabled = questions.some((_, index) => {
      const picked = data.getAll(`q${index}`).map(String);
      return picked.length === 0 || (picked.length === 1 && picked[0] === OTHER && !answers[index].other);
    });
  };
  // 在「其他」里打字就选上它
  form.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    const match = /^(q\d+)-other$/.exec(input.name);
    if (match && input.value.trim()) {
      const box = form.querySelector<HTMLInputElement>(`input[name="${match[1]}"][value="${OTHER}"]`);
      if (box) box.checked = true;
    }
    update();
  });
  form.addEventListener('change', update);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    submit.textContent = '发送中…';
    const text = answerText(questions, readAnswers(form, questions), String(new FormData(form).get('note') ?? ''));
    onAnswer(text).then(() => drafts.delete(turnId), () => {
      submit.disabled = false;
      submit.textContent = '发送回答';
    });
  });
  update();
}
