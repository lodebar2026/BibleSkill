/**
 * studio 的 HTTP 服务（只监听 127.0.0.1）：页面、结构图、编辑 / 复核 / 对照 / 译读 / 对话接口。
 * 接口要求 token（X-BS-Token 头，SSE 与结构图页面用 ?t=），防止别的网页跨站读写工作目录。
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadDiagram, parseScriptureRange, type ScriptureRange } from '@bs/core';
import { DIAGRAM_ASSETS, renderDiagramPage } from '@bs/diagram';
import { Comparison } from './compare.js';
import { acceptReview, applyEdit, type EditRequest } from './edit.js';
import { HttpError, openSse, readJson, sendJson, sendText } from './http.js';
import { allBooks, bookChapters, scanLibrary } from './library.js';
import { Runner, sessionView, type ChatRequest, type JobRequest } from './runner.js';
import { WorkdirWatcher } from './watch.js';
import { openWorkspace, readState, writeState, type Workspace } from './workspace.js';

const WEB_DIR = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const STATIC: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

type Opened = { ws: Workspace; comparison: Comparison; runner: Runner; watcher: WorkdirWatcher };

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
    const next: Opened = { ws, comparison: new Comparison(ws, env), runner: new Runner(ws, env), watcher: new WorkdirWatcher(ws.workdir) };
    void closeOpened(opened);
    opened = next;
    writeState({ workdir: ws.workdir });
    return next;
  };
  const closeOpened = async (item: Opened | null) => {
    if (!item) return;
    item.watcher.close();
    await item.runner.close();
    await item.comparison.close();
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
    comparison: opened ? { configured: opened.comparison.configured, calls: opened.comparison.calls, order: opened.ws.config.comparison?.order ?? [] } : null,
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
        return sendJson(response, 200, allBooks());
      case 'GET /api/book-chapters':
        return sendJson(response, 200, bookChapters(need().ws, query('book') ?? ''));
      case 'GET /api/chapter': {
        const { ws } = need();
        const range = rangeOf(query('range'));
        const chapters = [];
        for (let chapter = Math.floor(range.startBcv / 1000) % 1000; chapter <= Math.floor(range.endBcv / 1000) % 1000; chapter += 1) {
          chapters.push({ chapter, entities: await ws.deps.store.readClauseEntities(range.bookName, chapter), texts: await ws.deps.store.readClauseTexts(range.bookName, chapter) });
        }
        const words = ws.deps.db.tokensInRange(range.startBcv, range.endBcv).map((token) => ({ id: token.id, bcv: token.bcv, text: token.surface, after: token.after, gloss: token.glossZh ?? token.glossEn }));
        return sendJson(response, 200, { bookName: range.bookName, isOT: range.isOT, startBcv: range.startBcv, endBcv: range.endBcv, chapters, words });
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
      case 'POST /api/jobs': {
        const { session, turn } = need().runner.startJob(await readJson<JobRequest>(request));
        return sendJson(response, 200, { sessionId: session.id, turnId: turn.id });
      }
      case 'POST /api/chat': {
        const { session, turn } = need().runner.sendChat(await readJson<ChatRequest>(request));
        return sendJson(response, 200, { sessionId: session.id, turnId: turn.id });
      }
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
    if (url.pathname === '/diagram') {
      const { ws } = need();
      const range = rangeOf(url.searchParams.get('range'));
      const data = await loadDiagram(ws.deps.db, ws.deps.store, range);
      if (data.clauses.length === 0) {
        sendText(response, 200, `<!doctype html><meta charset="utf-8"><body style="font:14px system-ui;color:#888;padding:2em">${data.title} 还没有子句分析：点上方「译读」开始。</body>`, STATIC['.html']);
        return true;
      }
      sendText(response, 200, renderDiagramPage(data, `结构以子句分析为准 · ${ws.workdir}`), STATIC['.html']);
      return true;
    }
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
      if (url.pathname === '/diagram' && url.searchParams.get('t') !== options.token) {
        throw new HttpError(403, 'token 不对：请从应用里打开');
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
