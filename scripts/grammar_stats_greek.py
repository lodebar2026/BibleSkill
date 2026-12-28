#!/usr/bin/env python3
"""按类别统计新约希腊文语法的次数和占比，用法与 grammar_stats.py 相同。

  grammar_stats_greek.py          打印各类的次数、占比和两项各自的档
  grammar_stats_greek.py write    写出 docs/原文语法/希腊文-分档表.md（条目和定档理由在本文件的 ITEMS）
"""
import collections, re, sqlite3, sys, unicodedata
from grammar_stats import A, B, D, E, F, M, ROOT, W, show, table

TENSE = dict(P="现在", I="未完成", F="将来", A="不定过去", R="完成", L="过去完成")
MOOD = dict(I="直陈式", S="虚拟式", O="祈愿语气", M="祈使式", N="不定式", P="分词")
VOICE = dict(A="主动", M="中间", P="被动", E="中间或被动", D="只有中间形", O="只有被动形", N="只有中间或被动形")


def stats():
    db = sqlite3.connect(f"file:{ROOT}/data/bible.sqlite?mode=ro", uri=True)
    C = collections.Counter
    T = [dict(id=a, bcv=b, lem=unicodedata.normalize("NFC", c), m=d) for a, b, c, d in db.execute(
        "select id,bcv,lemma,morph from token where bcv>=40000000 order by bcv,ord")]
    where = {a: (b, c) for a, b, c in db.execute("select token_id,node_id,role from token_syntax where token_id like 'n%'")}
    N = {a: (b, c, d, e) for a, b, c, d, e in db.execute("select id,parent_id,role,class,clause_type from syntax_node")}
    out = {}

    V = []
    for i, t in enumerate(T):
        x = re.match(r"V-2?([PIFARL])([A-Z])([ISOMNP])(?:-(\S+))?", t["m"])
        if x:
            V.append((i, t, *x.groups()))
    out["直陈式的时态"] = C(TENSE[v[2]] for v in V if v[4] == "I")
    out["不定过去时的词形"] = C("第二" if v[1]["m"].startswith("V-2") else "第一" for v in V if v[2] == "A")
    out["καί 开头的合写"] = C(t["lem"] for t in T if "+" in t["m"] and t["lem"].startswith("κἀ") or t["lem"] == "κἄν")
    out["动词的语气"] = C(MOOD[v[4]] for v in V)
    out["动词的语态"] = C(VOICE.get(v[3], "其他") for v in V)
    out["分词的位置"] = C("紧接在冠词后面" if T[i - 1]["m"].startswith("T-") and T[i - 1]["bcv"] == t["bcv"] else "不紧接冠词"
                      for i, t, *v in V if v[2] == "P")
    out["名词的格"] = C(dict(N="主格", G="属格", D="与格", A="宾格", V="呼格").get(t["m"].split("-")[1][0], "不变格")
                    for t in T if t["m"].startswith("N-"))
    kind = dict(P="人称代词", R="关系代词", D="指示代词", X="不定代词", I="疑问代词", F="反身代词", S="物主代词", C="相互代词", K="关联代词", Q="关联代词")
    out["代词"] = C(kind[t["m"][0]] for t in T if re.match(r"[PRDXIFSCKQ]-", t["m"]))
    out["形容词的级"] = C(dict(C="比较级", S="最高级").get(t["m"][-1] if re.search(r"-[CS]$", t["m"]) else "", "原级") for t in T if t["m"].startswith("A-"))
    out["介词"] = C(t["lem"] for t in T if t["m"] == "PREP" and t["lem"] not in ("ὅτε", "ὅταν", "ἵνα"))
    out["连词"] = C(t["lem"] for t in T if t["m"].startswith(("CONJ", "COND")) or t["lem"] in ("ὡς", "ὅτε", "ὅταν", "ἵνα"))
    out["提醒与感叹"] = C(t["lem"] for t in T if t["lem"] in ("ἰδού", "ἴδε", "ἀμήν", "οὐαί", "ὦ"))

    # 中性复数名词作主语时动词的数：从名词往上走到主语成分，再看同一小句里的动词
    verbs = {}
    for i, t, *v in V:
        if v[2] not in "NP" and t["id"] in where:
            verbs.setdefault(where[t["id"]][0], t["m"])
    c = C()
    for t in T:
        if not re.match(r"N-NPN", t["m"]) or t["id"] not in where:
            continue
        node, role = where[t["id"]]
        while node in N and role != "s" and N[node][2] == "np":
            role = N[node][1]
            node = N[node][0]
        if role == "s" and node in verbs and verbs[node][-2:] in ("3S", "3P"):
            c["单数动词" if verbs[node].endswith("3S") else "复数动词"] += 1
    out["中性复数名词作主语时的动词"] = c
    return out


# (编号, 名称, 状态, 类别, 成员, 定档, 说明)，规则同 grammar_stats.py
ITEMS = [
    ("G1.2", "不定过去时", W, "直陈式的时态", ["不定过去"], F, ""),
    ("G1.3", "现在时，含 G1.4 历史现在时", W, "直陈式的时态", ["现在"], F, ""),
    ("G1.5", "未完成时", W, "直陈式的时态", ["未完成"], F, ""),
    ("G1.6", "完成时与过去完成时", W, "直陈式的时态", ["完成", "过去完成"], F, "选用它多半有用意，影响大"),
    ("G1.7", "将来时", W, "直陈式的时态", ["将来"], F, ""),
    ("G1.8", "“第一”“第二”时态", D, "不定过去时的词形", ["第二"], F, "意思不变，写短；这里只数不定过去时"),
    ("G2.1", "中间语态，以及只有中间、被动形的动词", W, "动词的语态", ["中间", "只有中间形", "只有中间或被动形", "只有被动形", "中间或被动"], F, ""),
    ("G2.2", "被动", W, "动词的语态", ["被动"], F, ""),
    ("G2.3", "虚拟式，含 G2.4 οὐ μή", W, "动词的语气", ["虚拟式"], F, "目的、条件、否定都常用它"),
    ("G2.5", "命令与禁止", W, "动词的语气", ["祈使式"], F, "时态的误解很普遍"),
    ("G2.6", "祈愿语气", A, "动词的语气", ["祈愿语气"], M, "次数刚过界，但保罗的“绝不可”和祝祷都用它"),
    ("G3.1", "主格与呼格", W, "名词的格", ["主格", "呼格"], F, ""),
    ("G3.2", "属格", W, "名词的格", ["属格"], F, ""),
    ("G3.3", "与格", W, "名词的格", ["与格"], F, ""),
    ("G3.4", "宾格", W, "名词的格", ["宾格"], F, ""),
    ("G4.5", "形容词的位置：修饰还是作谓语", A, "形容词的级", None, F, "这里数的是全部形容词；多少是作谓语，没有分"),
    ("G4.6", "比较级与最高级", A, "形容词的级", ["比较级", "最高级"], M, ""),
    ("G5.1", "人称代词，含 G5.2 αὐτός", W, "代词", ["人称代词"], F, ""),
    ("G5.3", "关系代词", W, "代词", ["关系代词"], F, "这里数的是全部关系代词，与先行词不合的只是一小部分"),
    ("G5.4", "指示代词", A, "代词", ["指示代词"], F, ""),
    ("G5.5", "不定代词与疑问代词", A, "代词", ["不定代词", "疑问代词"], M, "次数虽多，多数照字面就懂"),
    ("G5.6", "反身代词与相互代词", B, "代词", ["反身代词", "相互代词"], M, "容易读错的只是反身当“彼此”用的"),
    ("G5.7", "物主代词", D, "代词", ["物主代词"], M, "其中约一半其实是人称代词 ἐμοῦ，标注没有分开"),
    ("G5.8", "关联代词", D, "代词", ["关联代词"], M, ""),
    ("G6.1", "分词作状语等，含 G6.2–G6.4", W, "分词的位置", ["不紧接冠词"], F, "其中也有不带冠词而作修饰语的"),
    ("G6.5", "不定式", W, "动词的语气", ["不定式"], F, "目的、结果、内容容易混"),
    ("G6.6", "带冠词的分词", A, "分词的位置", ["紧接在冠词后面"], F, ""),
    ("G6.7", "分词单独当命令", B, None, None, M, "凭判断；语法书说很少见，但罗 12 章的劝勉整段用到，写短"),
    ("G7.4", "人称与数：主谓不一致、“我们”指谁、泛指的“他们”", A, "中性复数名词作主语时的动词", None, M, "只数得出中性复数名词一项，是约数；其余凭判断"),
    ("G8.1", "καί、δέ、οὖν、γάρ", W, "连词", ["καί", "δέ", "οὖν", "γάρ"], F, ""),
    ("G8.2", "ἵνα 与 ὅτι", W, "连词", ["ἵνα", "ὅτι"], F, "目的、结果、原因、内容容易混"),
    ("G8.3", "条件句", W, "连词", ["εἰ", "ἐάν"], F, "“既然”的误解很普遍"),
    ("G8.4", "介词 ἐν、εἰς、διά、ὑπέρ、ἀντί", W, "介词", ["ἐν", "εἰς", "διά", "ὑπέρ", "ἀντί"], F, ""),
    ("G8.6", "介词 ἐκ、ἀπό、παρά、ὑπό", A, "介词", ["ἐκ", "ἀπό", "παρά", "ὑπό"], F, ""),
    ("G8.7", "介词 ἐπί、κατά、πρός、περί", A, "介词", ["ἐπί", "κατά", "πρός", "περί"], F, ""),
    ("G8.8", "介词 μετά、σύν、πρό、χωρίς", A, "介词", ["μετά", "σύν", "πρό", "χωρίς"], M, "多数照字面就懂"),
    ("G8.9", "时间与比较：ὅτε、ὅταν、ἕως、ὡς、καθώς", A, "连词", ["ὅτε", "ὅταν", "ὡς", "καθώς"], M, "多数照字面就懂；另有 ἕως 146 次，标注归在介词里，没有算进来，容易读过头的主要是它"),
    ("G8.10", "结果与推论：ὥστε、διό、ἄρα", A, "连词", ["ὥστε", "διό", "ἄρα"], M, "与 G8.1 的 οὖν 相近，写短"),
    ("G8.11", "提醒与感叹：ἰδού、ἀμήν、οὐαί", A, "提醒与感叹", ["ἰδού", "ἀμήν", "οὐαί"], M, "合成一条写短；占比只是在这几个词里算的，参考意义不大"),
    ("G8.12", "让步：καίπερ、εἰ καί、καὶ ἐάν", B, None, None, M, "凭判断；εἰ、ἐάν 后面的 καί 是不是表示让步，标注没有分"),
    ("G8.13", "καί 与后一个词合写", D, "καί 开头的合写", None, M, ""),
    ("G8.14", "动词带的介词", E, None, None, F, "凭判断；介词是动词带的还是状语，标注没有分"),
]
INTRO = ("G7.1–G7.3、G9、G10、G11 各条，以及 G1.1、G4.1–G4.4、G8.5，要靠上下文才能认出，或标注数不出，已经写全，不列在表里。"
         "占比的分母是同类的全部词，例如各时态只在直陈式里比。")

if __name__ == "__main__":
    out = stats()
    if sys.argv[1:] == ["write"]:
        table("希腊文", "scripts/grammar_stats_greek.py", ITEMS, out, "新约希腊文", "数字来自 STEPBible 词形标注和 Macula 句法标注，会随标注略有出入。", INTRO)
    else:
        show(out)
