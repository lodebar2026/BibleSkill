/**
 * studio 的 HTTP 服务（只监听 127.0.0.1）：页面、结构图数据与样式、编辑 / 复核 / 对照 / 译读 / 对话接口。
 * 接口要求 token（X-BS-Token 头，SSE 用 ?t=），防止别的网页跨站读写工作目录。
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AcpHost, cacheTtlMinutes, loadDiagram, parseScriptureRange, type ScriptureRange } from '@bs/core';
import { DIAGRAM_ASSETS } from '@bs/diagram';
import { Comparison } from './compare.js';
import { ExtServers } from './ext-servers.js';
import { Background } from './background.js';
import { Grammar } from './grammar.js';
import { TRANSLATE_KINDS, Translator, type TranslateRequest } from './translate.js';
import { acceptReview, applyEdit, type EditRequest } from './edit.js';
import { Lexicon } from './lexicon.js';
import { HttpError, openSse, readJson, sendJson, sendText } from './http.js';
import { allBooks, scanLibrary } from './library.js';
import { Runner, sessionView, type AgentSessionQuery, type ChatRequest, type JobRequest } from './runner.js';
import { WorkdirWatcher } from './watch.js';
import { openWorkspace, readState, writeState, type Workspace } from './workspace.js';

const WEB_DIR = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const STATIC: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png' };

/** agents：这个工作目录的 ACP agent 进程（译读、对话、翻译共用）。 */
type Opened = { ws: Workspace; ext: ExtServers; comparison: Comparison; lexicon: Lexicon; grammar: Grammar; background: Background; agents: AcpHost; translator: Translator; runner: Runner; watcher: WorkdirWatcher };

export type StudioOptions = { token: string; workdir?: string; env?: NodeJS.ProcessEnv };

function rangeOf(value: string | null): ScriptureRange {
  if (!value) {
    throw new HttpError(400, '缺少 range');
  }
  try {
    return parseScriptureRange(value);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
}

/** macOS 的选文件夹对话框（Tauri 壳与浏览器里都能用）。取消时为 null。 */
async function chooseFolder(): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)('osascript', ['-e', 'POSIX path of (choose folder with prompt "选择工作目录（有 config.json 的那个）")']);
    return stdout.trim().replace(/\/$/, '') || null;
  } catch {
    return null;
  }
}

export function createStudio(options: StudioOptions): { server: Server; close(): Promise<void> } {
  const env = options.env ?? process.env;
  let opened: Opened | null = null;

  const open = (workdir: string) => {
    if (opened?.runner.busy) {
      throw new HttpError(409, '还有译读或对话在跑，等它结束再换工作目录');
    }
    const ws = openWorkspace(workdir);
    const ext = new ExtServers(ws.workdir, env);
    // config.json 写了 claude 的期限时，按它告诉 Claude Code 用哪种缓存期（超过 5 分钟就要 1 小时的）；没写时 AcpHost 按登录方式定
    const claudeMinutes = ws.config.sessionReuseMinutes.claude;
    const agents = new AcpHost(ws.workdir, env, claudeMinutes === undefined ? {} : { claudeCacheTtl: claudeMinutes > cacheTtlMinutes('5m') ? '1h' : '5m' });
    const next: Opened = {
      ws, ext, comparison: new Comparison(ws, ext), lexicon: new Lexicon(ws, ext), grammar: new Grammar(ws, ext), background: new Background(ws, ext), agents, translator: new Translator(ws, agents),
      runner: new Runner(ws, agents, env), watcher: new WorkdirWatcher(ws.workdir),
    };
    void closeOpened(opened);
    opened = next;
    writeState({ workdir: ws.workdir });
    return next;
  };
  const closeOpened = async (item: Opened | null) => {
    if (!item) return;
    item.watcher.close();
    await item.runner.close();
    await item.agents.dispose();
    await item.ext.close();
    item.ws.close();
  };
  if (options.workdir) {
    open(options.workdir);
  }
  const need = (): Opened => {
    if (!opened) {
      throw new HttpError(412, '还没有打开工作目录');
    }
    return opened;
  };

  const state = () => ({
    workdir: opened?.ws.workdir ?? null,
    range: readState().range ?? null,
    models: opened?.ws.config.models ?? null,
    comparison: opened ? { configured: opened.comparison.configured, calls: opened.comparison.calls, chapter: opened.comparison.hasChapter, order: opened.ws.config.comparison?.order ?? [], reference: opened.comparison.reference } : null,
    lexicon: opened ? { configured: opened.lexicon.configured } : null,
    grammar: opened ? { configured: opened.grammar.configured, article: opened.grammar.canFetchArticle } : null,
    background: opened ? { configured: opened.background.configured, commentary: opened.background.hasCommentary, tipnr: opened.ws.deps.db.hasTipnr() } : null,
    busy: opened?.runner.busy ?? false,
  });

  async function api(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const route = `${request.method} ${url.pathname}`;
    const query = (name: string) => url.searchParams.get(name);
    switch (route) {
      case 'GET /api/state':
        return sendJson(response, 200, state());
      case 'POST /api/state': {
        const body = await readJson<{ range?: string }>(request);
        writeState({ range: body.range });
        return sendJson(response, 200, state());
      }
      case 'GET /api/prefs':
        return sendJson(response, 200, readState().ui ?? {});
      case 'POST /api/prefs': {
        // 界面偏好：前端 localStorage 随端口变而丢失，记在这里
        const body = await readJson<{ key?: unknown; value?: unknown }>(request);
        if (typeof body.key !== 'string' || !body.key || typeof body.value !== 'string') {
          return sendJson(response, 400, { error: 'key、value 须为字符串' });
        }
        writeState({ ui: { ...readState().ui, [body.key]: body.value } });
        return sendJson(response, 200, { ok: true });
      }
      case 'POST /api/workdir': {
        const body = await readJson<{ path?: string }>(request);
        const chosen = body.path ?? await chooseFolder();
        if (!chosen) {
          return sendJson(response, 200, state());
        }
        open(chosen);
        return sendJson(response, 200, state());
      }
      case 'GET /api/library':
        return sendJson(response, 200, await scanLibrary(need().ws));
      case 'GET /api/books':
        return sendJson(response, 200, allBooks(need().ws));
      case 'GET /api/chapter': {
        const { ws } = need();
        const range = rangeOf(query('range'));
        const chapters = [];
        for (let chapter = Math.floor(range.startBcv / 1000) % 1000; chapter <= Math.floor(range.endBcv / 1000) % 1000; chapter += 1) {
          chapters.push({ chapter, entities: await ws.deps.store.readClauseEntities(range.bookName, chapter), texts: await ws.deps.store.readClauseTexts(range.bookName, chapter), poetry: await ws.deps.store.readPoetry(range.bookName, chapter) });
        }
        const words = ws.deps.db.tokensInRange(range.startBcv, range.endBcv).map((token) => ({ id: token.id, bcv: token.bcv, text: token.surface, after: token.after, gloss: token.glossZh ?? token.glossEn }));
        return sendJson(response, 200, { bookName: range.bookName, isOT: range.isOT, startBcv: range.startBcv, endBcv: range.endBcv, chapters, words });
      }
      case 'GET /api/diagram': {
        // 结构图数据：前端直接挂图（@bs/diagram/client），子句为空时前端提示先译读
        const { ws } = need();
        const data = await loadDiagram(ws.deps.db, ws.deps.store, rangeOf(query('range')));
        return sendJson(response, 200, { data, subtitle: `结构以子句分析为准 · ${ws.workdir}` });
      }
      case 'GET /api/history': {
        const { ws } = need();
        const key = query('key') ?? '';
        const bcv = Number(key.match(/^\d+/)?.[0]);
        const sub = key.replace(/^\d+/, '');
        const entries = await ws.deps.store.readHistory(query('book') ?? '', Math.floor(bcv / 1000) % 1000);
        return sendJson(response, 200, entries.filter((entry) => entry.bcv === bcv && (entry.sub === sub || entry.sub === '')).reverse());
      }
      case 'POST /api/edit':
        return sendJson(response, 200, await applyEdit(need().ws, await readJson<EditRequest>(request)));
      case 'POST /api/review/accept': {
        const body = await readJson<{ bookName: string; clauseId: string; note?: string }>(request);
        return sendJson(response, 200, await acceptReview(need().ws, body.bookName, body.clauseId, body.note));
      }
      case 'GET /api/compare': {
        const { comparison } = need();
        return sendJson(response, 200, await comparison.lookup(Number(query('bcv')), Number(query('call') ?? 0), query('refresh') === '1'));
      }
      case 'GET /api/compare/chapter': {
        const start = Number(query('start'));
        const end = Number(query('end'));
        if (!start || !end || end < start || Math.floor(start / 1000) !== Math.floor(end / 1000)) {
          return sendJson(response, 400, { error: 'start、end 须是同一章里的节' });
        }
        return sendJson(response, 200, await need().comparison.chapter(start, end, Number(query('call') ?? 0), query('version') ?? undefined));
      }
      case 'GET /api/compare/reference': {
        return sendJson(response, 200, await need().comparison.referenceVerse(Number(query('bcv'))));
      }
      case 'GET /api/compare/items': {
        return sendJson(response, 200, await need().comparison.items(Number(query('bcv'))));
      }
      case 'POST /api/compare/status': {
        const body = await readJson<{ ids?: string[]; status?: string; note?: string }>(request);
        if (!Array.isArray(body.ids) || !['open', 'accepted', 'dismissed'].includes(body.status ?? '')) {
          return sendJson(response, 400, { error: 'ids 须为数组，status 为 open / accepted / dismissed' });
        }
        return sendJson(response, 200, await need().comparison.setStatus(body.ids, body.status as 'open' | 'accepted' | 'dismissed', body.note));
      }
      case 'GET /api/lexicon': {
        const id = query('id');
        if (!id) return sendJson(response, 400, { error: '缺少 id' });
        try {
          return sendJson(response, 200, need().lexicon.local(id));
        } catch (error) {
          return sendJson(response, 404, { error: (error as Error).message });
        }
      }
      case 'GET /api/lexicon/ext': {
        const id = query('id');
        if (!id) return sendJson(response, 400, { error: '缺少 id' });
        return sendJson(response, 200, await need().lexicon.ext(id, query('detail') === 'definition' ? 'definition' : 'gloss'));
      }
      case 'GET /api/lexicon/article': {
        const id = query('id');
        const resource = query('resource');
        if (!id || !resource) return sendJson(response, 400, { error: '缺少 id 或 resource' });
        return sendJson(response, 200, await need().lexicon.article(id, resource));
      }
      case 'GET /api/grammar': {
        const bcv = Number(query('bcv'));
        if (!bcv) return sendJson(response, 400, { error: '缺少 bcv' });
        return sendJson(response, 200, await need().grammar.lookup(bcv, query('refresh') === '1'));
      }
      case 'GET /api/grammar/article': {
        const resource = query('resource');
        const ref = query('ref');
        if (!resource || !ref) return sendJson(response, 400, { error: '缺少 resource 或 ref' });
        return sendJson(response, 200, await need().grammar.article(resource, ref));
      }
      case 'GET /api/background': {
        const start = Number(query('start'));
        const end = Number(query('end'));
        if (!start || !end || end < start) return sendJson(response, 400, { error: '缺少 start、end' });
        return sendJson(response, 200, await need().background.passage(start, end, query('refresh') === '1'));
      }
      case 'GET /api/background/entity': {
        const id = query('id');
        if (!id) return sendJson(response, 400, { error: '缺少 id' });
        return sendJson(response, 200, await need().background.entity(id, Number(query('start')) || undefined, Number(query('end')) || undefined));
      }
      case 'GET /api/background/commentary': {
        const start = Number(query('start'));
        const end = Number(query('end'));
        if (!start || !end) return sendJson(response, 400, { error: '缺少 start、end' });
        return sendJson(response, 200, await need().background.commentary(start, end));
      }
      case 'POST /api/translate':
      case 'POST /api/translation': {
        const body = await readJson<Omit<TranslateRequest, 'kind'> & { kind?: string; refresh?: boolean }>(request);
        const kind = TRANSLATE_KINDS.find((item) => item === body.kind);
        if (!kind) return sendJson(response, 400, { error: `kind 应为 ${TRANSLATE_KINDS.join(' / ')}` });
        const { translator } = need();
        return sendJson(response, 200, route === 'POST /api/translation'
          ? translator.saved(kind, body.title ?? '', body.text ?? '')
          : await translator.translate({ ...body, kind, title: body.title ?? '', text: body.text ?? '' }, { refresh: body.refresh }));
      }
      case 'POST /api/jobs': {
        const { session, turn, open } = need().runner.startJob(await readJson<JobRequest>(request));
        return sendJson(response, 200, { sessionId: session.id, turnId: turn.id, open });
      }
      case 'POST /api/chat': {
        const { session, turn } = need().runner.sendChat(await readJson<ChatRequest>(request));
        return sendJson(response, 200, { sessionId: session.id, turnId: turn.id });
      }
      case 'GET /api/agent-sessions': {
        const number = (name: string) => (query(name) ? Number(query(name)) : undefined);
        const mode = query('mode');
        const agentQuery: AgentSessionQuery = {
          range: query('range') ?? '', chapter: number('chapter'), focus: query('focus') ?? undefined,
          startBcv: number('startBcv'), endBcv: number('endBcv'), model: query('model') ?? undefined, last: query('last') ?? undefined,
          mode: mode === 'new' || mode === 'continue' ? mode : 'auto',
        };
        if (!agentQuery.range) return sendJson(response, 400, { error: '缺少 range' });
        return sendJson(response, 200, await need().runner.agentSessions(agentQuery));
      }
      case 'GET /api/agent-status':
        return sendJson(response, 200, await need().runner.agentStatus(query('model') ?? undefined));
      case 'GET /api/sessions':
        return sendJson(response, 200, need().runner.list(query('book') ?? undefined));
      case 'GET /api/events': {
        const { watcher } = need();
        let unsubscribe = () => {};
        const sse = openSse(request, response, () => unsubscribe());
        unsubscribe = watcher.subscribe((change) => sse.send('chapter', change));
        return;
      }
    }
    const sessionRoute = /^\/api\/sessions\/([\w-]+)(?:\/(events|cancel|undo|log))?(?:\/([\w-]+))?$/.exec(url.pathname);
    if (sessionRoute) {
      const { runner } = need();
      const [, id, action, turnId] = sessionRoute;
      const session = runner.session(id);
      if (!session) {
        throw new HttpError(404, `找不到会话 ${id}`);
      }
      if (request.method === 'GET' && !action) {
        return sendJson(response, 200, sessionView(session));
      }
      if (request.method === 'GET' && action === 'events') {
        let unsubscribe = () => {};
        const sse = openSse(request, response, () => unsubscribe());
        unsubscribe = runner.subscribe(id, (event) => sse.send(event.type, event));
        sse.send('session', { type: 'session', session: sessionView(session) });
        return;
      }
      if (request.method === 'GET' && action === 'log' && turnId) {
        return sendJson(response, 200, runner.transcript(id, turnId));
      }
      if (request.method === 'POST' && action === 'cancel') {
        runner.cancel(id, (await readJson<{ turnId: string }>(request)).turnId);
        return sendJson(response, 200, { ok: true });
      }
      if (request.method === 'POST' && action === 'undo') {
        const turn = await runner.undo(id, (await readJson<{ turnId: string }>(request)).turnId);
        return sendJson(response, 200, { ok: true, turnId: turn.id });
      }
    }
    throw new HttpError(404, `没有这个接口：${route}`);
  }

  async function page(response: ServerResponse, url: URL): Promise<boolean> {
    const asset = Object.hasOwn(DIAGRAM_ASSETS, url.pathname.slice(1)) ? DIAGRAM_ASSETS[url.pathname.slice(1)] : undefined;
    if (asset !== undefined) {
      sendText(response, 200, asset, STATIC[path.extname(url.pathname)]);
      return true;
    }
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const resolved = path.resolve(WEB_DIR, file);
    if (resolved.startsWith(WEB_DIR) && STATIC[path.extname(resolved)]) {
      try {
        sendText(response, 200, readFileSync(resolved), STATIC[path.extname(resolved)]);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    try {
      if (url.pathname === '/favicon.ico') {
        response.writeHead(204).end();
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        const token = request.headers['x-bs-token'] ?? url.searchParams.get('t');
        if (token !== options.token) {
          throw new HttpError(403, 'token 不对：请从应用里打开');
        }
        await api(request, response, url);
        return;
      }
      if (!(await page(response, url))) {
        throw new HttpError(404, '没有这个地址');
      }
    } catch (error) {
      if (response.headersSent) {
        response.end();
        return;
      }
      // 校验没过、参数不对一律 400；本地工具，出错信息直接给界面看
      const status = error instanceof HttpError ? error.status : (error as Error).name === 'ConflictError' ? 409 : 400;
      const message = status === 409 && !(error instanceof HttpError) ? `${(error as Error).message}。文件已在别处改过，已重新载入` : (error as Error).message;
      sendJson(response, status, { error: message });
    }
  });
  return {
    server,
    close: async () => {
      server.close();
      await closeOpened(opened);
    },
  };
}
