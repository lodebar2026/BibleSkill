/** 静态结构图页的脚本（打包成 diagram.js）：读页面里内嵌的数据，把图挂在 body 上。 */
import type { DiagramData } from '@bs/core';
import { mountDiagram } from './mount.js';

const el = document.getElementById('data')!;
const data = JSON.parse(el.textContent!) as DiagramData;
document.title = `${data.title} 结构图`;
mountDiagram(document.body, data, { subtitle: el.dataset.subtitle ?? '', hash: location.hash });
