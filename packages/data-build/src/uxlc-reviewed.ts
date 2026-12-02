/**
 * UXLC 与 TAHOT 辅音不同的词，逐个人工核过（scripts/compare-uxlc.mjs 列出）。主干照 UXLC（列宁格勒抄本原样），
 * TAHOT 的形式（多为读型，或编者对抄本的校改）记进 variantNote「TAHOT 作 …」。
 *
 * - word：TAHOT 词行（ref 去掉文本类型）；uxlc、tahot：两边的辅音，对不上就不用这一条（数据更新后要重新核）；
 * - drop：'word' = UXLC 没有这个词，整词移进异文表；数组 = 去掉这几个语素（从 1 数）；
 * - strong / lemma / morph：按语素（从 1 数）改 TAHOT 的标注；
 * - significant：影响翻译（开启争议时列出）。
 */
export type ReviewedWord = {
  word: string;
  uxlc: string;
  tahot: string;
  drop?: 'word' | number[];
  strong?: Record<number, string>;
  lemma?: Record<number, string>;
  morph?: Record<number, string>;
  significant?: boolean;
  note?: string;
};

export const UXLC_REVIEWED: ReviewedWord[] = [
  { word: 'Gen.9.21#07', uxlc: 'אהלה', tahot: 'אהלו' },
  { word: 'Gen.12.8#08', uxlc: 'אהלה', tahot: 'אהלו' },
  { word: 'Gen.14.2#16', uxlc: 'צבויים', tahot: 'צבוים' },
  { word: 'Gen.33.4#07', uxlc: 'צוארו', tahot: 'צואריו' },
  { word: 'Gen.35.21#04', uxlc: 'אהלה', tahot: 'אהלו' },
  { word: 'Exo.32.17#06', uxlc: 'ברעה', tahot: 'ברעו' },
  { word: 'Exo.35.11#12', uxlc: 'בריחו', tahot: 'בריחיו' },
  { word: 'Exo.36.21#02', uxlc: 'אמת', tahot: 'אמות' },
  { word: 'Lev.23.13#11', uxlc: 'ונסכה', tahot: 'ונסכו' },
  { word: 'Num.3.51#05', uxlc: 'הפדים', tahot: 'הפדוים' },
  { word: 'Deu.27.10#07', uxlc: 'מצותו', tahot: 'מצותיו' },
  { word: 'Isa.58.14#07', uxlc: 'במותי', tahot: 'במתי' },
  { word: 'Jer.2.3#05', uxlc: 'תבואתה', tahot: 'תבואתו' },
  { word: 'Jer.15.8#03', uxlc: 'אלמנתו', tahot: 'אלמנתיו' },
  { word: 'Jer.22.18#24', uxlc: 'הדה', tahot: 'הדו' },
  { word: 'Jer.27.20#09', uxlc: 'יכוניה', tahot: 'יכניה' },
  { word: 'Lam.3.25#03', uxlc: 'לקוו', tahot: 'לקויו' },
  { word: 'Ezk.3.20#18', uxlc: 'צדקתו', tahot: 'צדקתיו' },
  { word: 'Ezk.16.36#10', uxlc: 'כתזנותיך', tahot: 'בתזנותיך', strong: { 1: 'H9004' }, lemma: { 1: 'כ' }, significant: true },
  { word: 'Ezk.31.18#25', uxlc: 'המונה', tahot: 'המונו' },
  { word: 'Ezk.32.32#15', uxlc: 'המונה', tahot: 'המונו' },
  { word: 'Ezk.39.11#24', uxlc: 'המונה', tahot: 'המונו' },
  { word: 'Ezk.40.31#01', uxlc: 'ואלמו', tahot: 'ואלמיו' },
  { word: 'Ezk.43.11#12', uxlc: 'צורתו', tahot: 'צורתיו' },
  { word: 'Ezk.43.15#04', uxlc: 'ומהאראיל', tahot: 'ומהאריאל' },
  { word: 'Ezk.44.3#07', uxlc: 'לאכול', tahot: 'לאכל' },
  { word: 'Dan.2.29#01', uxlc: 'אנתה', tahot: 'אנת' },
  { word: 'Dan.2.31#01', uxlc: 'אנתה', tahot: 'אנת' },
  { word: 'Dan.2.37#01', uxlc: 'אנתה', tahot: 'אנת' },
  { word: 'Dan.2.38#14', uxlc: 'אנתה', tahot: 'אנת' },
  { word: 'Dan.2.39#05', uxlc: 'ארע', tahot: 'ארעא' },
  { word: 'Dan.3.15#12', uxlc: 'קתרס', tahot: 'קתרוס' },
  { word: 'Dan.4.25(4.22)#21', uxlc: 'עליך', tahot: 'עלך' },
  { word: 'Dan.4.25(4.22)#27', uxlc: 'עליא', tahot: 'עלאה' },
  { word: 'Dan.5.10#18', uxlc: 'וזיוך', tahot: 'וזיויך' },
  { word: 'Dan.5.31(6.1)#02', uxlc: 'מדיא', tahot: 'מדאה' },
  { word: 'Amo.7.2#04', uxlc: 'לאכל', tahot: 'לאכול' },
  { word: 'Hab.3.4#09', uxlc: 'עזה', tahot: 'עזו' },
  { word: 'Zec.2.4(2.8)#02', uxlc: 'אלו', tahot: 'אליו' },
  { word: 'Job.38.12#04', uxlc: 'ידעתה', tahot: 'ידעת' },
  { word: 'Job.39.30#01', uxlc: 'ואפרחו', tahot: 'ואפרחיו' },
  { word: 'Psa.123.4#08', uxlc: 'לגאיונים', tahot: 'לגאייונים', significant: true },
  { word: 'Pro.6.13#02', uxlc: 'בעינו', tahot: 'בעיניו' },
  { word: 'Pro.6.13#04', uxlc: 'ברגלו', tahot: 'ברגליו' },
  { word: 'Pro.23.3#02', uxlc: 'תתאו', tahot: 'תתאיו' },
  { word: 'Jos.10.24#19', uxlc: 'ההלכו', tahot: 'ההלכוא' },
  { word: 'Jdg.19.13#03', uxlc: 'לך', tahot: 'לכה', drop: [2] },
  { word: 'Jdg.19.21#03', uxlc: 'ויבול', tahot: 'ויבל' },
  { word: '1Sa.3.18#14', uxlc: 'בעינו', tahot: 'בעיניו' },
  { word: '1Sa.17.17#09', uxlc: 'הקלי', tahot: 'הקליא' },
  { word: '1Sa.18.14#04', uxlc: 'דרכו', tahot: 'דרכיו' },
  { word: '1Sa.18.22#04', uxlc: 'עבדו', tahot: 'עבדיו' },
  { word: '1Sa.19.23#04', uxlc: 'נוית', tahot: 'ניות' },
  { word: '2Sa.14.7#12', uxlc: 'ונמיתהו', tahot: 'ונמתהו' },
  { word: '2Sa.15.21#12', uxlc: '', tahot: 'אם', drop: 'word', significant: true },
  { word: '2Sa.20.8#14', uxlc: 'ועלו', tahot: 'ועליו' },
  { word: '2Ki.10.2#02', uxlc: 'כבא', tahot: 'בבא', strong: { 1: 'H9004' }, lemma: { 1: 'כ' }, significant: true },
  { word: '2Ki.19.23#21', uxlc: 'קצה', tahot: 'קצו' },
  { word: '2Ki.20.13#08', uxlc: 'נכתה', tahot: 'נכתו' },
  { word: '2Ch.27.4#07', uxlc: 'ביריניות', tahot: 'בירניות' },
  { word: '2Ch.35.4#01', uxlc: 'והכונו', tahot: 'והכינו' },
  { word: '2Ch.36.14#07', uxlc: 'למעול', tahot: 'למעל' },
  { word: 'Ezr.4.11#08', uxlc: 'ארתחששת', tahot: 'ארתחששתא' },
  { word: 'Ezr.4.11#10', uxlc: 'עבדיך', tahot: 'עבדך' },
  { word: 'Neh.5.7#15', uxlc: 'נשים', tahot: 'נשאים' },
  { word: 'Est.4.4#01', uxlc: 'ותבואינה', tahot: 'ותבאינה' },
];
