/**
 * 调用扩展 MCP 服务器（ext.json / 工作目录 .mcp.json 里登记的私有服务器）的工具：NA28 原文（criticalText）、译本对照（comparison）等。
 * 本仓库只知道服务器名和工具名（来自配置），不含任何扩展自己的逻辑。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export type McpServerConfig = { command: string; args?: string[]; env?: Record<string, string>; cwd?: string };

/** 把配置里的 ${EXT_DIR}、${WORKDIR} 换成给定目录（ext.json 里的写法；install.sh 写进工作目录时已换好）。 */
export function resolvePlaceholders(server: McpServerConfig, dirs: { extDir: string; workdir: string }): McpServerConfig {
  return JSON.parse(JSON.stringify(server).replaceAll('${EXT_DIR}', dirs.extDir).replaceAll('${WORKDIR}', dirs.workdir)) as McpServerConfig;
}

/** 工作目录 .mcp.json 里登记的服务器配置；没有时为 undefined。 */
export function workdirServer(workdir: string, name: string): McpServerConfig | undefined {
  try {
    const config = JSON.parse(readFileSync(path.join(workdir, '.mcp.json'), 'utf8')) as { mcpServers?: Record<string, McpServerConfig> };
    return config.mcpServers?.[name];
  } catch {
    return undefined;
  }
}

export type ExtClient = {
  /** 调一个工具，返回各段文本拼起来的结果；工具报错时抛出。 */
  callText(tool: string, args: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
};

export async function connectExt(server: McpServerConfig, options: { cwd: string; env?: NodeJS.ProcessEnv; name?: string }): Promise<ExtClient> {
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args ?? [],
    env: { ...(options.env ?? process.env), ...server.env } as Record<string, string>,
    cwd: server.cwd ?? options.cwd,
    stderr: 'ignore',
  });
  const client = new Client({ name: options.name ?? 'bibleskill-ext-client', version: '0' });
  await client.connect(transport);
  return {
    async callText(tool, args) {
      const result = await client.callTool({ name: tool, arguments: args });
      const text = (result.content as Array<{ type: string; text?: string }>).map((item) => item.text ?? '').join('\n');
      if (result.isError) {
        throw new Error(text || `${tool} 调用失败`);
      }
      return text;
    },
    close: () => client.close(),
  };
}
