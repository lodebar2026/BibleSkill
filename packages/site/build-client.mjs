/** 把章页脚本（src/client）打包成 dist/client/site.js，样式压平成普通选择器写到 dist/client/site.css。 */
import { build } from 'esbuild';

const target = ['chrome100', 'safari15', 'firefox100'];
await build({ entryPoints: ['src/client/main.ts'], outfile: 'dist/client/site.js', bundle: true, format: 'iife', target, minify: true, loader: { '.html': 'text' }, logLevel: 'warning' });
await build({ entryPoints: ['assets/site.css'], outfile: 'dist/client/site.css', bundle: true, target, external: ['../fonts/*'], logLevel: 'warning' });
