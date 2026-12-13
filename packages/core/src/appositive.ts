/**
 * 同位语从句：跨节等原因单切出来的名词短语，与母句里所配的词是同一个所指（徒 15:26 ἀνθρώποις παραδεδωκόσι … 配 25 节的 Βαρναβᾷ καὶ Παύλῳ）。
 * 它挂在名词上，但不是定语：结构图连线标「同位语」，翻译 briefing 标 appositive，译成同位语（破折号、前置并列或另起一句交代），不译成「……的」定语。
 */
import type { TokenSyntax } from './db.js';

/** 名词（新约 N-，旧约 HNc / ANc 等）；专名也算。 */
export function isNoun(morph: string): boolean {
  return /^N-/.test(morph) || /^[HA]N/.test(morph);
}

/**
 * 本句的首个实词（lead，须是名词）与所配的词（target）在 Macula 短语树上分属同一个同位结构（Np-Appos）的不同部分。
 * 两条祖先链从根往下比，最后一个共同结点是 Np-Appos、且往下各走各的部分时成立。
 */
export function isAppositive(lead: { id: string; morph: string } | undefined, targetId: string | undefined, syntax: Map<string, TokenSyntax> | undefined): boolean {
  if (!lead || !targetId || !syntax || !isNoun(lead.morph)) return false;
  const a = syntax.get(lead.id)?.path;
  const b = syntax.get(targetId)?.path;
  if (!a || !b) return false;
  let common = -1;
  while (common + 1 < a.length && common + 1 < b.length && a[common + 1].id === b[common + 1].id) common += 1;
  if (common < 0 || common + 1 >= a.length || common + 1 >= b.length) return false;
  return /^Np-Appos/.test(a[common].rule ?? '');
}
