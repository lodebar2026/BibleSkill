/** HTTP 小工具：读 JSON 请求体、回 JSON、Server-Sent Events。 */
import type { IncomingMessage, ServerResponse } from 'node:http';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function readJson<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return (raw ? JSON.parse(raw) : {}) as T;
  } catch {
    throw new HttpError(400, '请求体不是 JSON');
  }
}

export function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(payload));
}

export function sendText(response: ServerResponse, status: number, body: string | Buffer, type: string): void {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  response.end(body);
}

export type Sse = { send(event: string, data: unknown): void; closed(): boolean };

/** 开一条 SSE；客户端断开时 onClose。每 20 秒发一次注释行保活。 */
export function openSse(request: IncomingMessage, response: ServerResponse, onClose?: () => void): Sse {
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
  response.write(': open\n\n');
  let closed = false;
  const ping = setInterval(() => response.write(': ping\n\n'), 20000);
  request.on('close', () => {
    closed = true;
    clearInterval(ping);
    onClose?.();
  });
  return {
    send(event, data) {
      if (!closed) {
        response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    },
    closed: () => closed,
  };
}
