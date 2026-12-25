#!/usr/bin/env python3
"""原文语法文章的工具：取经文、把简写行展开成表格、核对引文。用法见 docs/原文语法/工具.md。

  grammar.py verse  "创 1:1" "约 1:1"      打印逐词编号的原文和现有译文
  grammar.py expand 文件.md …              把文件里的 @ 简写行和 % 表头就地展开
  grammar.py check  [文件.md …]            核对引文、译文、标记、编号、用词（默认核对全部）
"""
import argparse, functools, json, os, re, sqlite3, sys, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs" / "原文语法"
ABBR = ("创 出 利 民 申 书 士 得 撒上 撒下 王上 王下 代上 代下 拉 尼 斯 伯 诗 箴 传 歌 赛 耶 哀 结 但 何 珥 摩 俄 拿 弥 鸿 哈 番 该 亚 玛 "
        "太 可 路 约 徒 罗 林前 林后 加 弗 腓 西 帖前 帖后 提前 提后 多 门 来 雅 彼前 彼后 约一 约二 约三 犹 启").split()
FULL = ("创世记 出埃及记 利未记 民数记 申命记 约书亚记 士师记 路得记 撒母耳记上 撒母耳记下 列王纪上 列王纪下 历代志上 历代志下 以斯拉记 尼希米记 以斯帖记 "
        "约伯记 诗篇 箴言 传道书 雅歌 以赛亚书 耶利米书 耶利米哀歌 以西结书 但以理书 何西阿书 约珥书 阿摩司书 俄巴底亚书 约拿书 弥迦书 那鸿书 哈巴谷书 "
        "西番雅书 哈该书 撒迦利亚书 玛拉基书 马太福音 马可福音 路加福音 约翰福音 使徒行传 罗马书 哥林多前书 哥林多后书 加拉太书 以弗所书 腓立比书 歌罗西书 "
        "帖撒罗尼迦前书 帖撒罗尼迦后书 提摩太前书 提摩太后书 提多书 腓利门书 希伯来书 雅各书 彼得前书 彼得后书 约翰一书 约翰二书 约翰三书 犹大书 启示录").split()
assert len(ABBR) == len(FULL) == 66
REF = re.compile(r"(%s) ?(\d+):(\d+)" % "|".join(sorted(ABBR, key=len, reverse=True)))
HEADS = {
    "%T": ("经文", "原文", "直译"),
    "%K": ("类型", "经文", "原文", "直译"),
    "%C": ("编号", "可能", "怎么认", "对理解的影响", "例"),
}
# 译文里不用的词（见总则第七节和项目的翻译原则）
BANNED = ("它", "敬畏", "藉着", "赐")
WORKDIR = None
_db = None


def db():
    global _db
    if _db is None:
        _db = sqlite3.connect(f"file:{ROOT}/data/bible.sqlite?mode=ro", uri=True)
    return _db


def parse(ref):
    m = REF.fullmatch(ref.strip())
    if not m:
        raise ValueError(f"认不出的经文出处：{ref}")
    i = ABBR.index(m[1])
    return i, int(m[2]), (i + 1) * 10**6 + int(m[2]) * 1000 + int(m[3])


@functools.lru_cache(None)
def text(ref):
    bcv = parse(ref)[2]
    s = "".join(a + (b or "") for a, b in db().execute("select surface,after from token where bcv=? order by ord", (bcv,))).strip()
    if not s:
        raise ValueError(f"数据库里没有这一节：{ref}")
    return s


def spans(s):
    return [m.span() for m in re.finditer(r"[^ ־]+", s)]


@functools.lru_cache(None)
def zh(ref):
    if WORKDIR is None:
        return None
    i, ch, bcv = parse(ref)
    p = WORKDIR / FULL[i] / f"ch{ch:02d}" / "clauses.json"
    if not p.exists():
        return None
    out = "".join("".join(t["text"] for t in json.loads(k["formatted"])) for k in json.loads(p.read_text()) if k["bcv"] == bcv and k["formatted"])
    return out or None


strip = lambda s: re.sub(r"\*\*|</?ins>", "", s)
bare = lambda s: re.sub(r"[\s“”‘’，。：；！？、…—「」（）\[\]]", "", s)


def check_zh(ref, t):
    """和现有译文不一致的列成提示，不算错；没有现成译文的不提示。"""
    z = zh(ref)
    if WORKDIR is None or z is None:
        return []
    raw = re.sub(r"（(逐词|现有译文).*?）", "", strip(t))
    return [f"提示：{ref} 与现有译文不同：{s}\n    现有：{z}" for s in re.split("…+", raw) if bare(s) not in bare(z)]


def expand_row(line):
    """@[类型|]经文|词范围|主标|对照|译文"""
    f = [x.strip() for x in line[1:].split("|")]
    pre = [f.pop(0)] if len(f) == 6 else []
    if len(f) != 5:
        raise ValueError(f"格数不对：{line}")
    ref, rng, main, sub, t = f
    o, sp = text(ref), spans(text(ref))
    a, b = (int(x) for x in (rng.split("-") if "-" in rng else (rng, rng))) if rng else (0, len(sp) - 1)
    ins = []
    for spec, x, y in ((main, "**", "**"), (sub, "<ins>", "</ins>")):
        for s in spec.split():
            u, _, v = s.partition("-")
            u, v = int(u), int(v or u)
            if not a <= u <= v <= b < len(sp):
                raise ValueError(f"词序超出范围（这一节共 {len(sp)} 词）：{line}")
            e = sp[v][1]
            while o[e - 1] in "׃׀.,;·\u0387\u037e":
                e -= 1
            ins += [(sp[u][0], x), (e, y)]
    s0, h = sp[a][0], o[sp[a][0]:sp[b][1]]
    for p, x in sorted(ins, reverse=True):
        h = h[:p - s0] + x + h[p - s0:]
    h = re.sub(r"(׃ ?[פס]?|׃|׀)$", "", h).strip()
    return "| " + " | ".join(pre + [ref, h, t]) + " |"


def bare_row(line):
    """结论表的行：编号|可能|怎么认|影响|例"""
    return "| " + " | ".join(x.strip() for x in line.split("|")) + " |"


def expand(path):
    out = []
    for l in path.read_text().split("\n"):
        if l in HEADS:
            out += ["| " + " | ".join(HEADS[l]) + " |", "|" + "---|" * len(HEADS[l])]
        else:
            out.append(expand_row(l) if l.startswith("@") else bare_row(l) if re.match(r"[HG]\d[\d.]*\|", l) else l)
    path.write_text("\n".join(out))


def codes(files):
    """大纲列出的条目号，加上正式稿标题和结论表里的号。"""
    s = "\n".join(p.read_text() for p in files)
    return set(re.findall(r"^(?:#+ |- |\| )([HG]\d+(?:\.\d+)*)\b", s, re.M))


def check(path, known):
    bad = []
    for n, l in enumerate(path.read_text().split("\n"), 1):
        err = []
        if l.startswith(("@", "%")):
            err.append("还没展开")
        if l.count("**") % 2 or l.count("<ins>") != l.count("</ins>"):
            err.append("标记不成对")
        c = [x.strip() for x in l.strip("| ").split(" | ")] if l.startswith("|") else []
        for i in range(len(c) - 2):
            if REF.fullmatch(c[i]) and re.search(r"[\u0590-\u05ff\u0370-\u03ff\u1f00-\u1fff]", c[i + 1]):
                try:
                    o = unicodedata.normalize("NFC", text(c[i]))
                    for seg in re.split("…+", strip(c[i + 1])):
                        if unicodedata.normalize("NFC", seg.strip()) not in o:
                            err.append(f"{c[i]} 引文与数据不符：{seg}")
                except ValueError as e:
                    err.append(str(e))
                err += check_zh(c[i], c[i + 2])
                err += [f"译文用了“{w}”" for w in BANNED if w in c[i + 2]]
        for m in re.finditer(r"(?<![A-Za-z])[HG]\d+(?:\.\d+)+", l):
            if m[0] not in known:
                err.append(f"没有这个编号：{m[0]}")
        bad += [f"{path.relative_to(DOCS) if path.is_relative_to(DOCS) else path}:{n} {e}" for e in err]
    return bad


def main():
    global WORKDIR
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--workdir", default=os.environ.get("BS_WORKDIR"), help="翻译工作目录（也可用环境变量 BS_WORKDIR），用来取现有译文")
    ap.add_argument("cmd", choices=["verse", "expand", "check"])
    ap.add_argument("args", nargs="*")
    a = ap.parse_args()
    if a.workdir:
        WORKDIR = Path(a.workdir).expanduser()
        if not (WORKDIR / "config.json").exists():
            ap.error(f"{WORKDIR} 不是翻译工作目录（没有 config.json）")
    else:
        print("没给工作目录，不核对现有译文（用 --workdir 或 BS_WORKDIR 指定）", file=sys.stderr)
    if a.cmd == "verse":
        for r in a.args:
            print("■", r, " ".join(f"{i}{text(r)[x:y]}" for i, (x, y) in enumerate(spans(text(r)))))
            if zh(r):
                print("  译:", zh(r))
        return
    every = sorted(DOCS.rglob("*.md"))
    files = [Path(x).resolve() for x in a.args] or [p for p in every if re.fullmatch(r"[HG]\d+", p.stem) or "样稿" in p.name]
    if a.cmd == "expand":
        for p in files:
            expand(p)
    known = codes(every)
    bad = [e for p in files for e in check(p, known)]
    if bad:
        print("\n".join(bad))
    errors = [e for e in bad if " 提示：" not in e]
    if not errors:
        print(f"核对通过：{len(files)} 份" + (f"，提示 {len(bad)} 条" if bad else ""))
    sys.exit(bool(errors))


if __name__ == "__main__":
    main()
