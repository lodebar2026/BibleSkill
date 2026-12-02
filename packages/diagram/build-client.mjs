/**
 * 把页面脚本（src/client）打包成 dist/assets/diagram.js，页面模板拷到 dist/assets/；
 * 样式（限定在 .bs-diagram 里的嵌套写法，poetry.css 由 diagram.css 引入并进来）压平成普通选择器再写出，旧浏览器打开静态图也正常。
 */
import { cpSync } from 'node:fs';
import { build } from 'esbuild';

await build({
  entryPoints: ['src/client/main.ts'],
  outfile: 'dist/assets/diagram.js',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  loader: { '.html': 'text' },
  logLevel: 'warning',
});
cpSync('src/assets', 'dist/assets', { recursive: true });
await build({
  entryPoints: ['src/assets/diagram.css'],
  bundle: true,
  external: ['https://*'],
  outfile: 'dist/assets/diagram.css',
  target: ['chrome100', 'safari15', 'firefox100'],
  allowOverwrite: true,
  logLevel: 'warning',
});
