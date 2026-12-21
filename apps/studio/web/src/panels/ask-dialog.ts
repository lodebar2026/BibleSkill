/**
 * 模型请用户确认（ask_user）的弹窗：单选、多选、是 / 否三种题；单选、多选可另填「其他」，末尾可写补充说明。
 * 「发送回答」把选择整理成一段话（@bs/core/ask-user 的 answerText）交给 onAnswer；「稍后再答」只关掉，这一轮里还能点「回答」再打开。
 */
import { answerText, type AskAnswer, type AskQuestion } from '@bs/core/ask-user';
import { esc } from '../dom.js';

const OTHER = '__other';
const TYPE_LABEL = { single: '单选', multi: '多选', yesno: '是 / 否' } as const;

let dialog: HTMLDialogElement | null = null;

function ensureDialog(): HTMLDialogElement {
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.id = 'askDialog';
  document.body.append(dialog);
  return dialog;
}

function optionHtml(name: string, kind: 'radio' | 'checkbox', label: string, description?: string): string {
  return `<label class="opt"><input type="${kind}" name="${name}" value="${esc(label)}"><span><b>${esc(label)}</b>${description ? `<small>${esc(description)}</small>` : ''}</span></label>`;
}

function questionHtml(question: AskQuestion, index: number): string {
  const name = `q${index}`;
  const head = `<legend>${esc(question.header ?? `问题 ${index + 1}`)}<span class="type">${TYPE_LABEL[question.type]}</span></legend><p class="q">${esc(question.question)}</p>`;
  if (question.type === 'yesno') {
    return `<fieldset class="yesno">${head}<div class="yn">${optionHtml(name, 'radio', '是')}${optionHtml(name, 'radio', '否')}</div></fieldset>`;
  }
  const kind = question.type === 'multi' ? 'checkbox' : 'radio';
  const options = question.options.map((option) => optionHtml(name, kind, option.label, option.description)).join('');
  const other = `<label class="opt other"><input type="${kind}" name="${name}" value="${OTHER}"><span><b>其他</b><input type="text" name="${name}-other" placeholder="自己写"></span></label>`;
  return `<fieldset>${head}${options}${other}</fieldset>`;
}

function readAnswers(form: HTMLFormElement, questions: AskQuestion[]): AskAnswer[] {
  const data = new FormData(form);
  return questions.map((_, index) => {
    const picked = data.getAll(`q${index}`).map(String);
    const other = picked.includes(OTHER) ? String(data.get(`q${index}-other`) ?? '').trim() : '';
    return { selected: picked.filter((value) => value !== OTHER), ...(other ? { other } : {}) };
  });
}

/** 打开弹窗。onAnswer 收到整理好的回答文字；返回的 Promise 失败时弹窗不关、按钮恢复。 */
export function openAskDialog(questions: AskQuestion[], onAnswer: (text: string) => Promise<unknown>): void {
  const el = ensureDialog();
  el.innerHTML = `<form method="dialog" class="ask">
    <h2>模型想请你确认</h2>
    ${questions.map(questionHtml).join('')}
    <label class="note">补充说明（可不填）<textarea name="note" rows="2"></textarea></label>
    <div class="actions">
      <button type="button" data-later>稍后再答</button>
      <button type="submit" class="primary">发送回答</button>
    </div>
  </form>`;
  const form = el.querySelector('form')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const update = () => {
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
  form.querySelector('[data-later]')!.addEventListener('click', () => el.close());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    submit.textContent = '发送中…';
    const text = answerText(questions, readAnswers(form, questions), String(new FormData(form).get('note') ?? ''));
    onAnswer(text).then(() => el.close(), () => {
      submit.disabled = false;
      submit.textContent = '发送回答';
    });
  });
  update();
  el.showModal();
  form.querySelector<HTMLInputElement>('input')?.focus();
}
