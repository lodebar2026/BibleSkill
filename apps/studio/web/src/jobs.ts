/**
 * 「译读」对话框：范围（可以只写书名，整卷）、步骤（分析 → 翻译 → 结构图）、各步模型、是否跳过已做完的段、是否标出争议；
 * 开始后在「对话」里看进度并接着聊。长的范围由服务器按段首分块，界面只打开第一块所在的章。
 */
import { api } from './api.js';
import { $, toast } from './dom.js';
import { modelOptions } from './models.js';
import { state } from './state.js';

const dialog = () => $<HTMLDialogElement>('#jobDialog');
const form = () => $<HTMLFormElement>('#jobForm');

export function openJobDialog(range?: string): void {
  const elements = form().elements as HTMLFormControlsCollection & Record<string, HTMLInputElement & HTMLSelectElement>;
  elements.range.value = range ?? state.range ?? '';
  elements.analyzeModel.innerHTML = modelOptions(state.server?.models?.analyze);
  elements.translateModel.innerHTML = modelOptions(state.server?.models?.translate);
  dialog().showModal();
}

export function setupJobs(onStarted: (range: string, sessionId: string) => void): void {
  $('#jobOpen').addEventListener('click', () => openJobDialog());
  $('#jobCancel').addEventListener('click', () => dialog().close());
  form().addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form());
    const range = String(data.get('range') ?? '').trim();
    const steps = (['analyze', 'translate', 'diagram'] as const).filter((step) => data.get(step) === 'on');
    void api<{ sessionId: string; open: string }>('/api/jobs', {
      range, steps, disputes: data.get('disputes') === 'on', skipDone: data.get('skipDone') === 'on',
      models: { analyze: String(data.get('analyzeModel') ?? '').trim(), translate: String(data.get('translateModel') ?? '').trim() },
    }).then(({ sessionId, open }) => {
      dialog().close();
      toast(`已开始译读 ${range}`);
      onStarted(open, sessionId);
    }).catch((error: Error) => toast(error.message, 'error'));
  });
}
