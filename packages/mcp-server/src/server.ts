#!/usr/bin/env node
/**
 * BibleSkill MCP server（stdio）。只用开放数据（STEPBible / Macula / UBS），见 README。
 *
 * 入参 schema 一律宽松（optional + loose），真正的校验在 handler 内，
 * 失败作为 isError 文本返回——理由见 args.ts。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BibleDb, HISTORY_ORIGINS, WorkFileStore, bookById, findBookByName, parseComparisonResult, resolveConfig, resolveRangeText, type HistoryOrigin, type RuntimeConfig, type ScriptureRange } from '@bs/core';
import { normalizeQuestions } from '@bs/core/ask-user';
import { z } from 'zod';
import { optionalBoolean, optionalString, resolveArray, resolveRange } from './args.js';
import { connectExt, workdirServer, type ExtClient } from './ext-client.js';
import { briefingText } from './briefing-text.js';
import { briefingGlosses, fullArticle, lexiconDefinition, ruleResources, type BriefingGlosses } from './ext-lexicon.js';
import { lexiconEvidence, type PrepEvidenceLookup } from './verb-preps.js';
import { applyOutline, buildOutlineBriefing, submitOutline } from './outline.js';
import { senseExcerpt, senseText } from './citation-sense.js';
import { buildComparisonBriefing, comparisonReport, setComparisonStatus, submitComparison } from './compare.js';
import {
  buildAnalysisBriefing,
  buildTranslationBriefing,
  consistencyReport,
  wordConsistency,
  createDeps,
  getPassage,
  lookupLexicon,
  replaceRendering,
  reviewReport,
  revisionReport,
  submitClauseAnalysis,
  submitTranslation,
  updateStyle,
  updateTermPreferences,
  upsertGlossary,
  upsertRules,
  type ComparisonLookup,
  type Deps,
  type ExtDefinitionLookup,
  type ExtLexiconLookup,
} from './service.js';

let deps: Deps | undefined;

function getDeps(): Deps {
  if (!deps) {
    const config = resolveConfig();
    const db = new BibleDb(config.dataDb);
    deps = createDeps(db, new WorkFileStore(config.workdir), { ...config, ...extLexiconLookup(config, db), comparisonLookup: extComparisonLookup(config) });
  }
  return deps;
}

/**
 * ext.json 的 lexicon 写了 briefing 时，翻译 briefing 按词查扩展学术词典：扩展服务器第一次用到时才启动、之后常驻。
 * 每个词取简义，再按词类（lexicon.briefingBy，没有对上的照 briefing）取几部词典的整篇词条，找出列了本节出处的义项（citation-sense.ts）。
 * 简义按 Macula 词 id、词条按「词典 + Strong + 原形」缓存；出错的不缓存（扩展修好后下一次就能取到）。出错时 briefing 停下（见 service.ts）。
 */
function extLexiconLookup(config: RuntimeConfig, db: BibleDb): { extLexicon?: ExtLexiconLookup; extDefinition?: ExtDefinitionLookup; prepEvidence?: PrepEvidenceLookup } {
  const lexicon = config.lexicon;
  const server = lexicon?.briefing?.length ? workdirServer(config.workdir, lexicon.server) : undefined;
  if (!lexicon || !server) return {};
  let client: Promise<ExtClient | null> | undefined;
  let startError = '';
  const glossCache = new Map<string, BriefingGlosses | undefined>();
  const articleCache = new Map<string, string | null>();
  const connect = () => {
    client ??= connectExt(server, { cwd: config.workdir, name: 'bibleskill-briefing' }).catch((error: unknown) => {
      startError = error instanceof Error ? error.message : String(error);
      return null;
    });
    return client;
  };
  const extDefinition: ExtDefinitionLookup = async (token, resources) => {
    const wordId = db.maculaIds(token.id)[0];
    if (!wordId) return undefined;
    const connected = await connect();
    return connected ? lexiconDefinition(connected, lexicon, wordId, resources) : { error: `扩展服务器 ${lexicon.server} 起不来：${startError}` };
  };
  const extLexicon: ExtLexiconLookup = async (token, bcvs) => {
    const wordId = db.maculaIds(token.id)[0];
    if (!wordId) return undefined;
    const connected = await connect();
    if (!connected) return { error: `扩展服务器 ${lexicon.server} 起不来：${startError}` };
    // 按词类分工（lexicon.briefingBy）：本处义项按这几部的顺序取，第一部是主力；没有规则对上的照 briefing
    const resources = ruleResources(lexicon, token) ?? lexicon.briefing ?? [];
    const glossKey = `${wordId}|${resources.join(',')}`;
    const glosses = glossCache.has(glossKey) ? glossCache.get(glossKey) : await briefingGlosses(connected, lexicon, wordId, resources);
    if (!glosses || 'error' in glosses) return glosses;
    glossCache.set(glossKey, glosses);
    const full = new Set(lexicon.full ?? []);
    const sense: Record<string, string> = {};
    for (const resource of resources) {
      const key = `${resource}|${token.strong}|${token.lemma}`;
      if (!articleCache.has(key)) {
        const article = await fullArticle(connected, lexicon, wordId, resource);
        // 有简义的第一部取不到全文，多半是扩展出了问题：briefing 停下；别的几部只是这个词没有（或取到参见条），跳过
        if (article && 'error' in article) {
          if (resource === glosses.resource) return article;
          articleCache.set(key, null);
        } else {
          articleCache.set(key, article?.html ?? null);
        }
      }
      const html = articleCache.get(key);
      if (!html) continue;
      // 全文档给义项的支配格、介词搭配与所引经文（去掉圣经以外的出处）；其余只给简义
      const text = full.has(resource) ? senseText(html, bcvs) : senseExcerpt(html, bcvs);
      if (text) sense[resource] = text;
    }
    return { glosses: glosses.glosses, ...(Object.keys(sense).length > 0 ? { sense } : {}) };
  };
  return { extLexicon, extDefinition, prepEvidence: lexiconEvidence(db, lexicon, connect) };
}

/**
 * 对照纠错按节取各译本：调 config.json 的 comparison（与编辑器「对照」页同一套扩展工具），每次调用参数补上 { bcv }。
 * 服务器第一次用到时才启动；起不来时返回空，briefing 里记为取不到。
 */
function extComparisonLookup(config: RuntimeConfig): ComparisonLookup | undefined {
  const comparison = config.comparison;
  const server = comparison ? workdirServer(config.workdir, comparison.server) : undefined;
  if (!comparison || !server) return undefined;
  let client: Promise<ExtClient | null> | undefined;
  return async (bcv) => {
    client ??= connectExt(server, { cwd: config.workdir, name: 'bibleskill-compare' }).catch(() => null);
    const connected = await client;
    if (!connected) return [];
    const isOT = Math.floor(bcv / 1_000_000) <= 39;
    const parts = await Promise.all(comparison.calls.map(async ({ tool, args, testament }, call) => {
      if (testament && (testament === 'ot') !== isOT) return [];
      try {
        return parseComparisonResult(call, await connected.callText(tool, { ...args, bcv })).entries;
      } catch {
        return [];
      }
    }));
    return parts.flat();
  };
}

function json(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }] };
}

/** briefing 用分节文本（briefing-text.ts），比 JSON 省字数。 */
function sections(payload: Record<string, unknown>) {
  return { content: [{ type: 'text' as const, text: briefingText(payload) }] };
}

function text(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

/** range 可以是书卷名（整卷）或经文范围；不给为全部。 */
function bookOrRange(args: Record<string, unknown>): { range?: ScriptureRange; books?: Set<string> } {
  const raw = optionalString(args, ['range', 'book', 'passage', 'reference', 'ref']);
  if (!raw) {
    return {};
  }
  const book = findBookByName(raw);
  return book ? { books: new Set([book.name]) } : { range: resolveRange({ range: raw }) };
}

const range = z.string().optional().describe("经文范围，如 '创 1'（整章）、'创 1:1-5'、'约 3:16'。中英文书名与缩写均可。");
const disputes = z.union([z.boolean(), z.string()]).optional().describe('是否处理解经争议。用户要求标出争议时传 true；不传按 style.md 的 disputes（默认 off，不处理）。');
const DISPUTES_HINT = '解经争议默认不处理，用户要求时传 disputes: true。';
const loose = (shape: z.ZodRawShape) => z.object(shape).loose();

const server = new McpServer(
  { name: 'bibleskill', version: '0.1.0' },
  {
    instructions:
      '圣经原文中文翻译工作流：outline（按原文列全卷大纲与小标题）→ analyze（子句切分）→ translate（逐子句翻译）。每步先调 build_*_briefing，再 submit_*。'
      + '数据来自 STEPBible（TAHOT/TAGNT）与 Macula；词 id 只用 briefing 里给出的 id。',
  },
);

/**
 * agy 默认懒加载 MCP 工具：上下文里只有工具名，第一次用某个工具前要先读一次它的定义文件，多一轮请求（每轮都重发整段上下文）。
 * 常用的几个声明 antigravity/alwaysLoad（agy 认 tools/list 里每个工具的这个 _meta），开会话时就把定义放进上下文。
 * 只在 studio 经 ACP 开会话时传来的这一份上声明（BS_EAGER_TOOLS=1）：工作目录 .agents/mcp_config.json 里还有一份同样的服务器，
 * 两份都声明的话这几个工具的定义会进上下文两次。
 */
const EAGER: Record<string, unknown> = process.env.BS_EAGER_TOOLS === '1' ? { 'antigravity/alwaysLoad': true } : {};

server.registerTool('get_passage', {
  description: '取经文逐词数据（TSV：id、原文、词条、扩展 Strong、词法、英文语境译词、Macula 中文简义、是否实词）与词法说明。',
  inputSchema: loose({ range }),
  annotations: { readOnlyHint: true },
}, async (args) => json(getPassage(getDeps(), resolveRange(args))));

server.registerTool('lookup_lexicon', {
  description: '查词典。工作目录配置了学术词典时给学术词典的释义（一次一部，resource 选哪一部，不给时查这类词的主力词典），否则给 UBS 中文词典 + STEPBible 简明词典（TBESH/TBESG）。给 tokenId 或 strong（如 H7225G、G0976）。',
  inputSchema: loose({
    strong: z.string().optional(),
    tokenId: z.string().optional().describe('词 id，如 o010010010012'),
    resource: z.string().optional().describe('学术词典代号，如 briefing 的 lexiconTool 所列；没配置学术词典时不用'),
  }),
  annotations: { readOnlyHint: true },
  _meta: EAGER,
}, async (args) => json(await lookupLexicon(getDeps(), {
  strong: optionalString(args, ['strong', 'strongs', 'strongNumber']),
  tokenId: optionalString(args, ['tokenId', 'wordId', 'id']),
  resource: optionalString(args, ['resource', 'lexicon']),
})));

/**
 * 整段 briefing 常超过 Claude Code 对工具结果的默认落盘线（5 万字符）：超了会存成文件，模型要多花几轮读回来。
 * 工具定义的 _meta 声明更高的上限（Claude Code 认 anthropic/maxResultSizeChars，最高 50 万），整份直接返回。
 */
const LARGE_RESULT = { 'anthropic/maxResultSizeChars': 200_000 };

server.registerTool('build_analysis_briefing', {
  description: `子句切分任务简报：逐词数据、Macula 子句种子（第二意见，不是标准答案）、已有分析与规则。${DISPUTES_HINT}`,
  inputSchema: loose({ range, disputes }),
  annotations: { readOnlyHint: true },
  _meta: { ...LARGE_RESULT, ...EAGER },
}, async (args) => sections(await buildAnalysisBriefing(getDeps(), resolveRange(args), { disputes: optionalBoolean(args, 'disputes') })));

server.registerTool('submit_clause_analysis', {
  description:
    '提交子句切分。clauses 为 JSON 数组，每项 {id, firstWordId, lastWordId, type（仅旧约）, parentId, modifies, '
    + 'subjectRange?, verbRange?, verbPerson?, verbStem?, br?, alone?, status?, alternatives?, logic?, mainline?, seedDiff?, sources?, note?}。'
    + '按节校验，通过的节写入 clause_entities.json，未通过的节在 errors 返回。'
    + '可选 poetry（JSON 对象）：{spans, breaks, strophes, stanzas, devices, chiasms, quotes}，诗的范围、诗行断点与修辞结构，给了就整体替换本 range 内原有的；只改 poetry 时 clauses 可给空数组。'
    + '直接提交完整内容，不要用空数组或占位值试探格式。',
  inputSchema: loose({ range, clauses: z.any().optional(), poetry: z.any().optional() }),
  _meta: EAGER,
}, async (args) => json(await submitClauseAnalysis(getDeps(), resolveRange(args), resolveArray(args, ['clauses', 'clauseEntities', 'items']), {
  poetry: (args as Record<string, unknown>).poetry ?? undefined,
})));

server.registerTool('build_translation_briefing', {
  description: `翻译任务简报：子句与实词、每个实词义项的术语表条目与既有译法、前文译文。${DISPUTES_HINT}`,
  inputSchema: loose({ range, disputes }),
  annotations: { readOnlyHint: true },
  _meta: { ...LARGE_RESULT, ...EAGER },
}, async (args) => sections(await buildTranslationBriefing(getDeps(), resolveRange(args), { disputes: optionalBoolean(args, 'disputes') })));

server.registerTool('submit_translation', {
  description:
    '提交译文。translations 为 JSON 数组，每个子句一项 {clauseId, span, merge?, text, renderings:[{tokens, zh, note?, log?, brief?}], note?, log?, brief?, supplied?:[{text, note?, log?}], paraTitle?}；span>1 时 merge 写合并理由 reorder | constituent。'
    + 'text 里补出的词用 [ ] 标出，supplied 给补词写说明。brief 是短注：直译看不懂处几个字点明意思（15 字内），译文里用括号直接显示；note 是给读者的细节（字面、谐音、专名所指），log 是翻译记录（选词、补词、合并的理由）。'
    + '按节校验结构与用词统一；未通过的节在 errors / consistency 返回并暂存，只补交有问题的几处：{clauseId, fix:[{tokens, zh?, note?, log?, brief?}]} 改个别词，或给那一句完整的一项，没给的句子照暂存的；已写入的节也可以这样改，没给的句子照已存的。'
    + '本段新确定的专名与术语放在 glossary 里一起交（字段同 upsert_glossary 的 entries），不必另调。'
    + 'disputes 与取 briefing 时传的一致（开启时才检查争议是否处理）。'
    + '直接提交完整内容，不要用占位值试探格式；range 是一段连续经文。',
  inputSchema: loose({ range, translations: z.any().optional(), glossary: z.any().optional(), disputes }),
  _meta: EAGER,
}, async (args) => json(await submitTranslation(getDeps(), resolveRange(args), resolveArray(args, ['translations', 'clauses', 'items']), {
  disputes: optionalBoolean(args, 'disputes'),
  glossary: (args as Record<string, unknown>).glossary ? resolveArray(args, ['glossary']) : undefined,
})));

/** 大纲工具的 range：书卷名为整卷，也可以给经文范围。 */
function outlineRange(args: Record<string, unknown>): ScriptureRange {
  const raw = optionalString(args, ['range', 'book', 'passage', 'reference', 'ref']);
  return resolveRange({ ...args, ...(raw ? { range: resolveRangeText(getDeps().db, raw) } : {}) });
}

server.registerTool('build_outline_briefing', {
  description: '大纲任务简报：一段一行原文，用来在翻译之前定大单元和小标题。range 给书卷名（整卷）或经文范围；整卷太长时分成几部分（parts），逐部分取原文、逐部分提交，都列过后再给整卷，返回全部标题供统一。',
  inputSchema: loose({ range }),
  annotations: { readOnlyHint: true },
  _meta: LARGE_RESULT,
}, async (args) => sections(await buildOutlineBriefing(getDeps(), outlineRange(args))));

server.registerTool('submit_outline', {
  description: '提交大纲：theme 为本卷主线（一两句，第一次提交必须给；没有主线的写明没有），units 为大单元 [{at, title, summary}]，headings 为小标题 [{at, title}]，at 是 briefing 列出的段首位置，如 16:11、8:1b。patch: true 时只改给出的几条（title 为空串则删去）；不给时整体替换 range 内原有的大纲（用户改过的标题保留），写入 <书名>/outline.json。不改译文。',
  inputSchema: loose({ range, theme: z.string().optional(), units: z.any().optional(), headings: z.any().optional(), patch: z.any().optional() }),
}, async (args) => json(await submitOutline(
  getDeps(), outlineRange(args),
  (args as Record<string, unknown>).units === undefined ? [] : resolveArray(args, ['units']),
  (args as Record<string, unknown>).headings === undefined && optionalBoolean(args, 'patch') ? [] : resolveArray(args, ['headings', 'titles']),
  optionalBoolean(args, 'patch') ?? false,
  optionalString(args, ['theme'])?.trim() ?? '',
)));

server.registerTool('apply_outline', {
  description: '给已有译文换上大纲的小标题，只改标题、不动译文。默认只预览新旧标题，用户同意后传 apply: true 写入。range 给书卷名或经文范围。',
  inputSchema: loose({ range, apply: z.any().optional() }),
}, async (args) => json(await applyOutline(getDeps(), outlineRange(args), optionalBoolean(args, 'apply') ?? false)));

server.registerTool('upsert_glossary', {
  description:
    '写入术语表。entries 为 JSON 数组，每项 {strong, zh, level: locked|preferred, senseKey?, stem?, frame?, phrase?, lemma?, note?, scope?}。'
    + 'locked 必须照用（专名宜 locked）；preferred 为默认译法，偏离须写理由。'
    + 'stem 是旧约动词的词干（qal、niphal、piel、pual、hiphil、hophal、hithpael；亚兰文 peal、pael、haphel…，即 briefing terms[].stem）：'
    + '只对这个词干生效，优先于同一词的普通条目，同一词根不同词干各写一条（יָחַם qal「交配」、piel「使…交配」）。'
    + 'frame 是搭配：动词在本子句里带的介词原形或 obj（宾语）、obj2（第二宾语），几项用 + 连，如 "obj2+לְ"、"עַל"；'
    + '动词带这几项时搭配条目优先于同一词的普通条目，同一个词不同搭配各写一条。zh 可用「…」表示分开的译法（"算…为"），几个词合译的短语里依次出现即可。'
    + 'phrase 是词组（惯用语）：strong 写主词（多为动词），phrase 写其余的词，原形按原文先后用 + 连，同一位置可换的词用 / 隔开，如 '
    + '{strong: "H1696", phrase: "עַל+לֵב/לֵבָב", zh: "对…的心讲话"}；一句里几个词都在时，译文里要依次有 zh 的各段。不与 frame 同用。'
    + '返回的 phrases 列出全书对得上的节，用来核对写法。',
  inputSchema: loose({ entries: z.any().optional() }),
  _meta: EAGER,
}, async (args) => json(await upsertGlossary(getDeps(), resolveArray(args, ['entries', 'terms', 'glossary']))));

/** 词 id（n44017010008：字母 + 8 位书章节 + 词序）所在的整卷。 */
function tokenBook(tokenId: string): ScriptureRange | null {
  const bookId = Math.floor(Number(tokenId.slice(1, 9)) / 1_000_000);
  const book = Number.isInteger(bookId) && bookId >= 1 && bookId <= 66 ? bookById(bookId) : undefined;
  return book ? resolveRange({ range: `${book.name} 1` }) : null;
}

server.registerTool('consistency_report', {
  description: '用词统一报告。只关心一个词时给 tokenId（或 strong、senseKey）：只返回这个词各义项的全部译法、所在子句、术语偏好，以及同一中文词还译了哪些别的原文词，几百字。'
    + '不给词时是整卷报告：一词多译（同一义项多种译法）与多词一译（不同原文实词同一译法），很长（可达几十万字），只在通查整卷时用。'
    + 'range 给书卷名或经文范围都按所在整卷统计；不给则统计全部书卷。',
  inputSchema: loose({
    range,
    tokenId: z.string().optional().describe('按词查：词 id，如 n44017010008（按它的义项、旧约动词按词干）'),
    strong: z.string().optional().describe('按词查：Strong 号，如 G1599（含这个词的所有义项）'),
    senseKey: z.string().optional().describe('按词查：义项键，如 G1599|15.68'),
  }),
  annotations: { readOnlyHint: true },
  _meta: EAGER,
}, async (args) => {
  const raw = optionalString(args, ['range', 'book', 'passage', 'reference', 'ref']);
  const book = raw ? findBookByName(raw) : undefined;
  const scope = !raw ? null : book ? resolveRange({ range: `${book.name} 1` }) : resolveRange({ range: raw });
  const word = {
    tokenId: optionalString(args, ['tokenId', 'wordId', 'id']),
    strong: optionalString(args, ['strong', 'strongs', 'strongNumber']),
    senseKey: optionalString(args, ['senseKey', 'sense']),
  };
  if (word.tokenId || word.strong || word.senseKey) {
    // 给了词但没给范围：按词所在的书卷统计
    const own = scope ?? (word.tokenId ? tokenBook(word.tokenId) : null);
    return json(await wordConsistency(getDeps(), own, word));
  }
  return json(await consistencyReport(getDeps(), scope));
});

server.registerTool('review_report', {
  description:
    '审校报告：按当前子句分析与术语表复查已写入的译文，列出需要整节改译的范围（retranslate：译文与子句对不上、违反术语表；开启争议时另有未处理的争议）'
    + '和需要人工复核的子句（needs-review；开启争议时另有 ambiguous）。'
    + `range 给书卷名审整卷，给经文范围只审该范围，不给审全部。${DISPUTES_HINT}`,
  inputSchema: loose({ range, disputes }),
  annotations: { readOnlyHint: true },
}, async (args) => json(await reviewReport(getDeps(), bookOrRange(args), { disputes: optionalBoolean(args, 'disputes') })));

server.registerTool('update_style', {
  description:
    '整体改写工作目录的个人风格 style.md（content 为完整 Markdown，可带 --- frontmatter 选项 disputes: off|on（解经争议，默认 off 不处理））。'
    + '风格是偏好级：原文两种译法都成立时才采用。先 build_translation_briefing 或 review_report 看 style 现状，在其基础上增改。',
  inputSchema: loose({ content: z.string().optional() }),
}, async (args) => {
  const content = optionalString(args, ['content', 'style', 'text', 'markdown']);
  if (!content) {
    throw new Error('缺少 content：style.md 的完整内容');
  }
  return json(await updateStyle(getDeps(), content));
});

server.registerTool('update_term_preferences', {
  description:
    '写入术语偏好 terms.yaml（保留文件里的注释）。entries 为 JSON 数组，每项 {lemma, zh, strong?, senseKey?, avoid?:[不要用的译法], note?}；'
    + '按 senseKey / strong / lemma 合并。偏好只在 briefing 里提示，不强制；要强制用 upsert_glossary。',
  inputSchema: loose({ entries: z.any().optional() }),
}, async (args) => json(await updateTermPreferences(getDeps(), resolveArray(args, ['entries', 'terms', 'preferences']))));

server.registerTool('upsert_rule', {
  description:
    '写入项目规则 rules.json（按 id 合并），会出现在对应任务的 briefing 里。rules 为 JSON 数组，每项 '
    + '{id, task: analyze|translate, pattern（原文现象）, resolution（怎么译/怎么切）, examples?:[经文出处与改前改后]}。',
  inputSchema: loose({ rules: z.any().optional() }),
}, async (args) => json(await upsertRules(getDeps(), resolveArray(args, ['rules', 'entries', 'items']))));

server.registerTool('revision_report', {
  description:
    '修改历史报告：汇总译文的人工修改（默认 origin 为 human 与 import），按原文义项列出译词改动（renderingChanges，含当前仍用旧译法的子句），'
    + '以及只有文本的导入历史里的替换片段（textChanges）。range 给书卷名、经文范围或不给（全部）。',
  inputSchema: loose({ range, origins: z.any().optional().describe('要统计的来源：human / import / ai / replace，默认 human,import') }),
  annotations: { readOnlyHint: true },
}, async (args) => {
  const raw = args.origins;
  const list = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : []).filter(Boolean) as string[];
  const unknown = list.filter((item) => !(HISTORY_ORIGINS as readonly string[]).includes(item));
  if (unknown.length > 0) {
    throw new Error(`未知来源：${unknown.join('、')}；可用 ${HISTORY_ORIGINS.join(' / ')}`);
  }
  return json(await revisionReport(getDeps(), bookOrRange(args), list.length > 0 ? list as HistoryOrigin[] : undefined));
});

server.registerTool('replace_rendering', {
  description:
    '批量替换某个原文词的译法：把 strong（不带后缀的基本号含所有后缀变体）或 senseKey 的 rendering 从 from 改成 to，同时改写译文文本。默认只预览（dry-run），'
    + 'apply: true 才写入。range 给书卷名、经文范围或不给（全部）。定位不到的子句列在 skipped，需人工改。',
  inputSchema: loose({
    range,
    strong: z.string().optional(),
    senseKey: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    apply: z.any().optional(),
  }),
}, async (args) => json(await replaceRendering(getDeps(), bookOrRange(args), {
  strong: optionalString(args, ['strong', 'strongs']),
  senseKey: optionalString(args, ['senseKey', 'sense']),
  from: optionalString(args, ['from', 'old']) ?? '',
  to: optionalString(args, ['to', 'new']) ?? '',
}, args.apply === true || args.apply === 'true')));

const listArg = (raw: unknown): string[] | undefined => {
  let value = raw;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try { value = JSON.parse(raw); } catch { /* 当逗号分隔的字符串 */ }
  }
  const list = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，、\s]+/) : []).map(String).filter(Boolean);
  return list.length > 0 ? list : undefined;
};

server.registerTool('build_comparison_briefing', {
  description:
    '对照纠错简报：本项目的子句与译文，对照参照项目（与本项目同格式的另一个翻译目录，逐子句比译文与子句分析）和指定译本（整节译文），'
    + '附机械比出的子句结构差异（structure）与实词用词候选（lexical）。规则见 references/compare-task.md。'
    + 'projects、versions 不给时用 config.json 的 reference 全部；versions 给译本代码，如 CUVS,CNVS,ESV。',
  inputSchema: loose({ range, projects: z.any().optional(), versions: z.any().optional() }),
  annotations: { readOnlyHint: true },
  _meta: LARGE_RESULT,
}, async (args) => sections(await buildComparisonBriefing(getDeps(), resolveRange(args), {
  projects: listArg((args as Record<string, unknown>).projects),
  versions: listArg((args as Record<string, unknown>).versions),
})));

server.registerTool('submit_comparison', {
  description:
    '提交对照纠错的差异清单。items 为 JSON 数组，每条 {clauseId?, verse?, kind: lexical|grammar|syntax|meaning|omission|addition, severity: major|minor, source, ours, theirs, tokens?, '
    + 'verdict: ours-wrong|theirs-wrong|both-ok|unsure, reason, fix?, redo?: translate|analyze}；ours-wrong 要写 fix 与 redo。只列重要差异，连词、虚字、近义词、语序不报。'
    + '范围内有译文的节都记为对照过（没有差异的节不写条目）；按节校验，未通过的节在 errors 返回，改好后这几节一次重提。',
  inputSchema: loose({ range, items: z.any().optional(), sources: z.any().optional() }),
}, async (args) => json(await submitComparison(getDeps(), resolveRange(args), resolveArray(args, ['items', 'differences', 'diffs']), listArg((args as Record<string, unknown>).sources))));

server.registerTool('comparison_report', {
  description:
    '对照纠错清单：列出待处理（open）的差异，按严重程度排，以及要重做的范围（redo.analyze 先重做子句分析、redo.translate 重译）。'
    + 'range 给书卷名、经文范围或不给（全部）；all: true 连已处理的一起列。',
  inputSchema: loose({ range, all: z.any().optional() }),
  annotations: { readOnlyHint: true },
}, async (args) => json(await comparisonReport(getDeps(), bookOrRange(args), { all: optionalBoolean(args, 'all') })));

server.registerTool('set_comparison_status', {
  description: '标对照差异的状态：ids 为 comparison_report 里的 id 数组，status: accepted（已按它改）| dismissed（不改）| open；note 可写理由。',
  inputSchema: loose({ ids: z.any().optional(), status: z.string().optional(), note: z.string().optional() }),
}, async (args) => json(await setComparisonStatus(getDeps(), listArg((args as Record<string, unknown>).ids) ?? [], optionalString(args, ['status']) ?? '', optionalString(args, ['note']))));

server.registerTool('ask_user', {
  description:
    '在「原文读经」编辑器的对话里请用户确认：几种做法都说得通、要用户拿主意时用（规则已能决定的不要问）。'
    + 'questions 为 JSON 数组（1–4 个），每项 {question, header?（12 字以内的小标题）, type: single（单选）| multi（多选）| yesno（是 / 否）, '
    + 'options?: [{label, description?}]（单选、多选 2–6 个，把推荐的放第一个并在 label 后写「（推荐）」；用户总可以另填「其他」）}。'
    + '调用后编辑器弹窗让用户选，你立即结束本轮回复：不要替用户作答、不要接着改；用户的回答会作为下一句发来。不在编辑器里（命令行）时不要用。',
  inputSchema: loose({ questions: z.any().optional() }),
  annotations: { readOnlyHint: true },
  _meta: EAGER,
}, async (args) => {
  const questions = normalizeQuestions(args);
  return json({ shown: questions.length, next: '问题已显示给用户。现在结束本轮回复，等用户回答（会作为下一句发来）。' });
});

await server.connect(new StdioServerTransport());
