/**
 * 正文里的希腊文、希伯来文用 SBL 字体：两个只覆盖两希字符的字体（unicode-range），排在正文字体最前面，
 * 中英文不受影响，也不用给原文逐段包标签。studio.css 里有同样的定义（给整个页面）；这里给沙箱 iframe（词典全文）用。
 * 与结构图一致：希腊文先用 SBL Greek、希伯来文先用 SBL Hebrew，没有时用 SBL BibLit。
 */
export const ORIGINAL_FONT_FACES = `
@font-face { font-family: "BS Greek"; src: local("SBL Greek"), local("SBLGreek"), local("SBL BibLit"), local("SBLBibLit"); unicode-range: U+0300-036F, U+0370-03FF, U+1F00-1FFF; size-adjust: 110%; }
@font-face { font-family: "BS Hebrew"; src: local("SBL Hebrew"), local("SBLHebrew"), local("SBL BibLit"), local("SBLBibLit"); unicode-range: U+0590-05FF, U+FB1D-FB4F; size-adjust: 115%; }`;

/** 排在字体列表最前面。 */
export const ORIGINAL_FONTS = '"BS Greek", "BS Hebrew"';
