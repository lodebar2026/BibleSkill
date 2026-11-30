#!/usr/bin/env node
/**
 * studio 服务入口：Tauri 壳把它当 sidecar 启动（也可单独跑，开发与测试用）。
 *
 *   node apps/studio/server/dist/main.js [--workdir 目录] [--port 0] [--token xxx] [--exit-with-stdin]
 *
 * 起好后在 stdout 打一行 `STUDIO_READY <地址>`（地址带 ?t=token），壳读到后让窗口打开它。
 * 不给 --workdir 时打开上次的工作目录（~/.config/bibleskill/studio.json），其次 ~/Documents/原文读经。
 */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { createStudio } from './app.js';
import { defaultWorkdir } from './workspace.js';

const { values } = parseArgs({
  options: {
    workdir: { type: 'string' },
    port: { type: 'string', default: '0' },
    token: { type: 'string' },
    /** Tauri 壳启动时加：stdin 关闭（壳退出）就跟着退出。 */
    'exit-with-stdin': { type: 'boolean', default: false },
  },
});

const token = values.token ?? randomBytes(16).toString('hex');
let workdir = values.workdir ?? defaultWorkdir();
let studio;
try {
  studio = createStudio({ token, workdir });
} catch (error) {
  // 上次的工作目录打不开（被删、没装好）：先起服务，界面里再选
  process.stderr.write(`${(error as Error).message}\n`);
  workdir = undefined;
  studio = createStudio({ token });
}
const { server, close } = studio;
server.listen(Number(values.port), '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  process.stdout.write(`STUDIO_READY http://127.0.0.1:${port}/?t=${token}\n`);
});
const stop = () => {
  void close().finally(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
// 壳退出时 stdin 关闭：跟着退出，不留孤儿进程
if (values['exit-with-stdin']) {
  process.stdin.on('end', stop);
  process.stdin.resume();
}
