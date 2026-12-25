/** 词典分片名：Strong 号的语言字母加前两位数字，如 G0891 → g08。生成与页面脚本共用。 */
export const shardOf = (strong: string): string => strong.slice(0, 3).toLowerCase();
