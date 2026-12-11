/**
 * 「译读」对话框：范围（可以只写书名，整卷）、步骤（分析 → 翻译 → 对照纠错 → 结构图）、各步模型、是否跳过已做完的段、是否标出争议；
 * 开始后在「对话」里看进度并接着聊。长的范围由服务器按段首分块，界面只打开第一块所在的章。
 */
import { api } from './api.js';
import { $, $$, esc, toast } from './dom.js';
import { modelOptions } from './models.js';
import { state } from './state.js';

const dialog = () => $<HTMLDialogElement>('#jobDialog');
const form = () => $<HTMLFormElement>('#jobForm');

/** 对照纠错的参照：配置了才显示这一步；参照项目逐个勾选，译本默认填配置里的。 */
function setupCompareChoices(elements: Record<string, HTMLInputElement & HTMLSelectElement>): void {
  const reference = state.server?.comparison?.reference;
  const available = Boolean(reference && (reference.projects.length > 0 || reference.versions.length > 0));
  $$<HTMLElement>('[data-compare-step]', form()).forEach((item) => { item.hidden = !available; });
  elements.compare.checked = false;
  elements.compareModel.innerHTML = modelOptions(state.server?.models?.compare);
  elements.compareVersions.value = (reference?.versions ?? []).join(', ');
  $('[data-compare-projects]', form()).innerHTML = (reference?.projects ?? [])
    .map((project) => `<label class="inline"><input type="checkbox" name="compareProject" value="${esc(project.name)}" checked> ${esc(project.label ?? project.name)}</label>`).join('');
  const sync = () => { $<HTMLElement>('[data-compare-sources]', form()).hidden = !elements.compare.checked; };
  elements.compare.onchange = sync;
  sync();
}

export function openJobDialog(range?: string): void {
  const elements = form().elements as HTMLFormControlsCollection & Record<string, HTMLInputElement & HTMLSelectElement>;
  elements.range.value = range ?? state.range ?? '';
  elements.analyzeModel.innerHTML = modelOptions(state.server?.models?.analyze);
  elements.translateModel.innerHTML = modelOptions(state.server?.models?.translate);
  setupCompareChoices(elements);
  dialog().showModal();
}

export function setupJobs(onStarted: (range: string, sessionId: string) => void): void {
  $('#jobOpen').addEventListener('click', () => openJobDialog());
  $('#jobCancel').addEventListener('click', () => dialog().close());
  form().addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form());
    const range = String(data.get('range') ?? '').trim();
    const steps = (['analyze', 'translate', 'compare', 'diagram'] as const).filter((step) => data.get(step) === 'on');
    const versions = String(data.get('compareVersions') ?? '').split(/[,，、\s]+/).filter(Boolean);
    void api<{ sessionId: string; open: string }>('/api/jobs', {
      range, steps, disputes: data.get('disputes') === 'on', skipDone: data.get('skipDone') === 'on',
      models: {
        analyze: String(data.get('analyzeModel') ?? '').trim(), translate: String(data.get('translateModel') ?? '').trim(),
        compare: String(data.get('compareModel') ?? '').trim(),
      },
      compare: steps.includes('compare') ? { projects: data.getAll('compareProject').map(String), versions } : undefined,
    }).then(({ sessionId, open }) => {
      dialog().close();
      toast(`已开始译读 ${range}`);
      onStarted(open, sessionId);
    }).catch((error: Error) => toast(error.message, 'error'));
  });
}
