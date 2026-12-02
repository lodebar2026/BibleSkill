/** 发编辑操作：带上本章版本号；成功后重新载入，校验没过、版本冲突时提示。 */
import { ApiError, api } from './api.js';
import { toast } from './dom.js';
import { state } from './state.js';

type EditResult = { writtenVerses: string[]; errors: Array<{ verse: string; messages: string[] }>; needsReview?: unknown[]; translatedVerses?: string[] };

/** clauseOrKey 用来找章：子句 id、译文行 key，或诗行 id（bcv.n）。 */
export async function edit(target: 'clauses' | 'texts' | 'poetry', clauseOrKey: string, op: Record<string, unknown>): Promise<boolean> {
  const chapter = state.chapterOf(clauseOrKey);
  if (!chapter || !state.data) {
    toast('这一句不在当前打开的范围里', 'error');
    return false;
  }
  try {
    const result = await api<EditResult>('/api/edit', {
      bookName: state.data.bookName, chapter: chapter.chapter, versions: state.versions(chapter, target), target, op,
    });
    await state.reload();
    window.dispatchEvent(new CustomEvent('bs:diagram-reload'));
    if (result.errors.length > 0) {
      toast(`没有保存：${result.errors.map((error) => `${error.verse} ${error.messages.join('；')}`).join(' / ')}`, 'error');
      return false;
    }
    const notes = [
      result.writtenVerses.length > 0 ? `已保存 ${result.writtenVerses.join('、')}` : '没有变化',
      (result.needsReview?.length ?? 0) > 0 ? '有子句推翻了 Macula 的检查，已标为待复核' : '',
      (result.translatedVerses?.length ?? 0) > 0 ? '这些节已有译文，结构变了，译文可能要跟着改' : '',
    ].filter(Boolean);
    toast(notes.join('；'));
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      await state.reload();
      window.dispatchEvent(new CustomEvent('bs:diagram-reload'));
    }
    toast((error as Error).message, 'error');
    return false;
  }
}
