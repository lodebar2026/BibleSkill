/**
 * 编辑器里调用的扩展 MCP 服务器（工作目录 .mcp.json 里登记的）：按服务器名各启动一次、常驻复用，
 * 「对照」「词典」「语法」几页共用；启动失败的下次再试。
 */
import { connectExt, workdirServer, type ExtClient } from '@bs/mcp-server/ext-client';

export class ExtServers {
  private readonly clients = new Map<string, Promise<ExtClient>>();

  constructor(private readonly workdir: string, private readonly env: NodeJS.ProcessEnv) {}

  get(name: string): Promise<ExtClient> {
    let client = this.clients.get(name);
    if (!client) {
      const server = workdirServer(this.workdir, name);
      if (!server) {
        return Promise.reject(new Error(`工作目录 .mcp.json 里没有 ${name} 服务器：重跑 install.sh --ext`));
      }
      client = connectExt(server, { cwd: this.workdir, env: this.env, name: 'bibleskill-studio' });
      client.catch(() => this.clients.delete(name));
      this.clients.set(name, client);
    }
    return client;
  }

  async close(): Promise<void> {
    const clients = [...this.clients.values()];
    this.clients.clear();
    await Promise.all(clients.map((client) => client.then((item) => item.close()).catch(() => {})));
  }
}
