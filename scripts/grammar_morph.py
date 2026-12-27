#!/usr/bin/env python3
"""核对 docs/原文语法/词形标注对照表.md 是否解释了 STEPBible 词形标注的每一个字段值。

  grammar_morph.py          列出对照表里漏掉的、写错的值（有就以 1 退出）
  grammar_morph.py write    先填好表里的“次数”一栏，再核对

表里第一栏用反引号写标注值，一格可以写几个，次数是合计：
  `Stem=Qal`、`Gender=Masculine` 照“字段=值”写；词类下面的 Form 写成 `Noun/Common`。
分“希伯来文、亚兰文、希腊文”三个二级标题，各核对各的。
"""
import collections, re, sqlite3, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOC = ROOT / "docs/原文语法/词形标注对照表.md"


def values(expansion):
    """一条英文说明里的全部值；“(hence …)”里的也算。"""
    out = []
    for part in expansion.split(" + "):
        pairs = [(k.strip(), v.strip()) for k, _, v in (x.partition("=") for x in re.split(r";|\(hence ", part)) if k.strip()]
        func = dict(pairs).get("Function")
        for k, v in pairs:
            if v.count(")") > v.count("("):
                v = v[:v.rindex(")")].strip()
            out.append(f"{func}/{v}" if k == "Form" else f"{k}={v}")
    return set(out)


def tally():
    db = sqlite3.connect(f"file:{ROOT}/data/bible.sqlite?mode=ro", uri=True)
    used = {(m, ot): n for m, ot, n in db.execute("select morph, bcv<40000000, count(*) from token group by 1, 2")}
    langs = {"希伯来文": collections.Counter(), "亚兰文": collections.Counter(), "希腊文": collections.Counter()}
    for code, exp in db.execute("select code, expansion from morph_code"):
        # 亚兰文代码没有连字符，状态、人称等写法与希伯来文相同；希腊文的 ADV、ARAM 也以 A 开头，要先分出来
        greek = "-" in code or code in ("ADV", "ARAM", "COND", "CONJ", "HEB", "INJ", "PREP", "PRT")
        lang = "希腊文" if greek or code[0] not in "HA" else "希伯来文" if code[0] == "H" else "亚兰文"
        for v in values(exp):
            langs[lang][v] += used.get((code, 0 if lang == "希腊文" else 1), 0)
    return langs


def main():
    langs, text, bad, lines, lang = tally(), DOC.read_text(), [], [], None
    seen = {k: set() for k in langs}
    for line in text.split("\n"):
        if line.startswith("## "):
            lang = next((k for k in langs if k in line), None)
        if lang and line.startswith("| `"):
            cells = line.split(" | ")
            vals = re.findall(r"`([^`]*)`", cells[0])
            bad += [f"{lang}：标注里没有 {v}" for v in vals if v not in langs[lang]]
            bad += [f"{lang}：重复 {v}" for v in vals if v in seen[lang]]
            seen[lang].update(vals)
            n = sum(langs[lang][v] for v in vals)
            if sys.argv[1:] == ["write"]:
                cells[1] = str(n)
                line = " | ".join(cells)
            elif cells[1] != str(n):
                bad.append(f"{lang}：{vals[0]} 的次数应为 {n}")
        lines.append(line)
    if sys.argv[1:] == ["write"]:
        DOC.write_text("\n".join(lines))
    for k, c in langs.items():
        bad += [f"{k}：没有解释 {v}（{n} 次）" for v, n in c.most_common() if v not in seen[k]]
    print("\n".join(bad) or f"对照表齐全：" + "，".join(f"{k} {len(c)} 个值" for k, c in langs.items()))
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
