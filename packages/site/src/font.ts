/** 从 TTF 的 name 表取内嵌的版权（0）、商标（7）与许可全文（13）；字体文件本身原样复制，不经过这里。 */
export function fontLicense(font: Buffer): string {
  const names = new Map<number, string>();
  const tables = font.readUInt16BE(4);
  for (let i = 0; i < tables; i += 1) {
    const entry = 12 + i * 16;
    if (font.toString('latin1', entry, entry + 4) !== 'name') continue;
    const base = font.readUInt32BE(entry + 8);
    const strings = base + font.readUInt16BE(base + 4);
    for (let n = 0; n < font.readUInt16BE(base + 2); n += 1) {
      const record = base + 6 + n * 12;
      const id = font.readUInt16BE(record + 6);
      const start = strings + font.readUInt16BE(record + 10);
      const raw = font.subarray(start, start + font.readUInt16BE(record + 8));
      // 平台 3（Windows）、0（Unicode）是 UTF-16BE，优先于平台 1（Mac）
      const platform = font.readUInt16BE(record);
      if (platform === 1 ? !names.has(id) : true) names.set(id, platform === 1 ? raw.toString('latin1') : new TextDecoder('utf-16be').decode(raw));
    }
  }
  const license = names.get(13);
  if (!license) throw new Error('字体文件里没有许可全文（name 表 13 号）');
  return `${[names.get(0), names.get(7), license].filter(Boolean).join('\n\n').replace(/\r\n?/g, '\n')}\n`;
}
