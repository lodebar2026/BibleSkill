/** 把前端（web/src）打包成 web/dist/studio.js，并把页面与样式拷到 web/dist/。 */
import { cpSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

mkdirSync('web/dist', { recursive: true });
await build({
  entryPoints: ['web/src/main.ts'],
  outfile: 'web/dist/studio.js',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  loader: { '.html': 'text' },
  logLevel: 'warning',
});
cpSync('web/index.html', 'web/dist/index.html');
cpSync('web/styles', 'web/dist/styles', { recursive: true });
cpSync('server/src/prompts', 'server/dist/prompts', { recursive: true });
