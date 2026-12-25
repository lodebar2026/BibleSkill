/** 本机预览：只在 127.0.0.1 开静态服务，不对外。 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.ttf': 'font/ttf' };

export function preview(dir: string, port: number): Promise<Server> {
  const root = path.resolve(dir);
  const server = createServer((request, response) => {
    let name: string;
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      name = path.join(root, pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    const inside = name === root || name.startsWith(root + path.sep);
    if (inside && existsSync(name) && statSync(name).isDirectory()) {
      // 同 GitHub Pages：目录网址补上末尾的斜杠，相对链接才对
      if (!pathname.endsWith('/')) {
        response.writeHead(301, { location: `${encodeURI(pathname)}/` }).end();
        return;
      }
      name = path.join(name, 'index.html');
    }
    if (!inside || path.relative(root, name).split(path.sep)[0] === '.git' || !existsSync(name)) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('没有这个页面');
      return;
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(name).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
