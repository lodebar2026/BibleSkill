/** 对话页信息栏用的小图标（12px，线条跟随文字颜色）。 */
const svg = (body: string) => `<svg class="ico" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICON = {
  /** 提示词缓存：钟。 */
  cache: svg('<circle cx="8" cy="8" r="6.2"/><path d="M8 4.6V8l2.3 1.6"/>'),
  /** 缓存已过期：钟上一道斜线。 */
  expired: svg('<circle cx="8" cy="8" r="6.2"/><path d="M8 4.6V8l2.3 1.6"/><path d="M2.5 13.5 13.5 2.5"/>'),
  /** 接着会话：回转箭头。 */
  resume: svg('<path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1"/><path d="M12.3 1.6v2.9H9.4"/>'),
  /** 新开会话：加号。 */
  fresh: svg('<circle cx="8" cy="8" r="6.2"/><path d="M8 5v6M5 8h6"/>'),
  /** 模型：芯片。 */
  model: svg('<rect x="4" y="4" width="8" height="8" rx="1.5"/><path d="M6.5 1.8v2.2M9.5 1.8v2.2M6.5 12v2.2M9.5 12v2.2M1.8 6.5h2.2M1.8 9.5h2.2M12 6.5h2.2M12 9.5h2.2"/>'),
  /** 思考级别：灯泡。 */
  think: svg('<path d="M5.6 10.6A4.3 4.3 0 1 1 10.4 10.6V12H5.6z"/><path d="M6.3 14.2h3.4"/>'),
  /** 用时：沙漏。 */
  time: svg('<path d="M4.5 1.8h7M4.5 14.2h7M5 1.8c0 3.4 6 3.6 6 6.2s-6 2.8-6 6.2M11 1.8c0 3.4-6 3.6-6 6.2s6 2.8 6 6.2"/>'),
  /** 用量：一叠。 */
  tokens: svg('<ellipse cx="8" cy="4.2" rx="5" ry="2"/><path d="M3 4.2v3.8c0 1.1 2.2 2 5 2s5-.9 5-2V4.2M3 8v3.8c0 1.1 2.2 2 5 2s5-.9 5-2V8"/>'),
  caret: '<span class="caret" aria-hidden="true">▾</span>',
} as const;
