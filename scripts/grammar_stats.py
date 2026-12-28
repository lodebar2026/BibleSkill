#!/usr/bin/env python3
"""按类别统计旧约希伯来文语法的次数和占比（只算希伯来文，不算亚兰文）。

  grammar_stats.py          打印各类的次数、占比和两项各自的档
  grammar_stats.py write    写出 docs/原文语法/希伯来文-分档表.md（条目和定档理由在本文件的 ITEMS）

数据是 data/bible.sqlite 里的 STEPBible 词形标注和 Macula 句法标注。
分档规则见 docs/原文语法/总则.md：占比和次数各定一档，不分主次。
"""
import collections, re, sqlite3, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TIERS = ("罕见", "中等", "常见")


def tiers(n, total):
    """(按占比, 按次数)：占比 10%、1%，次数 500、50 为界。"""
    p = n / total * 100
    return TIERS[2 if p >= 10 else 1 if p >= 1 else 0], TIERS[2 if n >= 500 else 1 if n >= 50 else 0]


def stats():
    db = sqlite3.connect(f"file:{ROOT}/data/bible.sqlite?mode=ro", uri=True)
    C = collections.Counter
    bare = lambda s: re.sub("[\u0591-\u05c7]", "", s or "")
    T = [dict(id=a, bcv=b, lem=bare(c), strong=d, m=e, gloss=f, word=a[:-1]) for a, b, c, d, e, f in db.execute(
        "select id,bcv,lemma,strong,morph,gloss_en from token where bcv<40000000 order by bcv,ord")]
    role = dict(db.execute("select token_id,role from token_syntax where token_id like 'o%'"))
    node = dict(db.execute("select token_id,node_id from token_syntax where token_id like 'o%'"))
    N = {a: (b, c, d, e) for a, b, c, d, e in db.execute("select id,parent_id,role,rule,class from syntax_node")}
    by = {t["id"]: t for t in T}
    verb = lambda t: t["m"].startswith("HV")
    form = lambda t: "coh" if t["m"][3] == "c" and t["m"][4:5] == "1" else t["m"][3]
    out = {}

    V = [t for t in T if verb(t)]
    names = dict(w="wayyiqtol", p="qatal", i="yiqtol", r="分词（主动）", c="不定式附属形", q="weqatal", v="祈使式", s="分词（被动）",
                 j="祈愿式（只算标注认出的）", u="weyiqtol", a="不定式独立形", coh="鼓励式")
    out["动词词形"] = C(names[form(t)] for t in V)
    st = dict(q="Qal", h="Hiphil", p="Piel", N="Niphal", t="Hithpael", P="Pual", H="Hophal")
    out["动词词干"] = C(st.get(t["m"][2], "其他词干") for t in V)
    out["意愿式"] = C(names[form(t)] for t in V if form(t) in ("v", "j", "coh"))
    out["分词的用法"] = C(("主动" if form(t) == "r" else "被动") + ("：作谓语" if role.get(t["id"]) in ("v", "p") else "：作名词或修饰语")
                      for t in V if form(t) in "rs")

    # 不定式附属形前面的介词
    c, prep = C(), {"ל": "לְ", "ב": "בְּ", "כ": "כְּ", "מ": "מִן", "מן": "מִן"}
    for i, t in enumerate(T):
        if verb(t) and form(t) == "c":
            p = T[i - 1]
            if t["lem"] == "אמר" and p["lem"] == "ל" and p["word"] == t["word"]:
                c["לֵאמֹר（引语标记）"] += 1
            elif p["bcv"] == t["bcv"] and re.match("HR|HTc|HAc", p["m"]):
                c[prep.get(p["lem"], "其他介词或连词")] += 1
            else:
                c["前面没有介词"] += 1
    out["不定式附属形前面的词"] = c

    c = C()
    for i, t in enumerate(T):
        if verb(t) and form(t) == "a":
            same = lambda r: any(verb(x) and form(x) != "a" and x["lem"] == t["lem"] and x["bcv"] == t["bcv"] for x in r)
            c["同根动词在后" if same(T[i + 1:i + 5]) else "同根动词在前" if same(T[max(0, i - 4):i]) else "旁边没有同根动词"] += 1
    out["不定式独立形"] = c

    noun = [t["m"] for t in T if re.match(r"HNc[mfbc][spd]", t["m"])]
    out["名词的数"] = C(dict(s="单数", p="复数", d="双数")[m[4]] for m in noun)
    out["名词的性"] = C({"m": "阳性", "f": "阴性"}.get(m[3], "两可") for m in noun)

    # 名词怎样受限定：希伯来文句法树里的短语规则
    seen, c = set(), C()
    lab = {"NPofNP": "附属结构（含代词后缀）", "Np-Appos": "同位语", "NpAdjp": "形容词", "NpRelp": "关系从句", "NpPp": "介词短语",
           "NpaNp": "用 waw 并列", "QuanNP": "“一切”等量词", "NumpNP": "数词", "NpNump": "数词", "Nump2NP": "数词"}
    for x in node.values():
        while x and x not in seen:
            seen.add(x)
            if N[x][2] in lab:
                c[lab[N[x][2]]] += 1
            x = N[x][0]
    out["名词怎样受限定"] = c

    c = C()
    for t in T:
        if t["m"].startswith("HAa") and t["id"] in node:
            x, r = node[t["id"]], role.get(t["id"])
            while r is None and x and (N[x][3] == "adjp" or N[x][2] in ("NPDet",)):
                r, x = N[x][1], N[x][0]
            c["作谓语" if r == "p" else "修饰名词" if x and N[x][2] == "NpAdjp" else "当名词用及其他"] += 1
    out["形容词的用法"] = c

    host = C()
    for i, t in enumerate(T):
        if t["m"].startswith("HSp"):
            p = T[i - 1]
            k = p["m"][1]
            host["名词" if k == "N" else "介词" if k == "R" else "动词（变位）" if k == "V" and form(p) not in "racs" else
                 "不定式" if k == "V" and form(p) in "ac" else "分词" if k == "V" else "宾语标记 אֵת" if p["m"].startswith("HTo") else "其他"] += 1
    out["代词后缀接在什么后面"] = host
    out["词尾"] = C({"HSd": "方向词尾 ה", "HSh": "加长的 ה", "HSn": "加长的 נ"}[t["m"]] for t in T if t["m"] in ("HSd", "HSh", "HSn"))

    c = C()
    for i, t in enumerate(T):
        art = T[i - 1]["m"] == "HTd" and T[i - 1]["word"] == t["word"]
        if t["m"].startswith("HTm"):
            c["זֶה 类，带冠词修饰名词" if art else "זֶה 类，独立使用"] += 1
        elif t["m"].startswith("HPp") and art:
            c["הַהוּא 类（那……）"] += 1
    out["指示词"] = c

    # 独立人称代词所在的子句
    pron = {t["id"] for i, t in enumerate(T) if t["m"].startswith("HPp") and not (T[i - 1]["m"] == "HTd" and T[i - 1]["word"] == t["word"])}
    c, order, nom = C(), C(), C()
    for rule, pred, toks in db.execute("select rule,predicate_token,tokens from seed_clause where bcv_first<40000000"):
        toks = toks.split(",")
        f = form(by[pred]) if pred in by and verb(by[pred]) else None
        for x in toks:
            if x in pron:
                c["名词句" if f is None else "分词作谓语" if f in "rs" else "与变位动词并用" if f != "c" and f != "a" else "名词句"] += 1
        parts = rule.split("-")
        if f in ("p", "i") and "V" in parts:
            pre = [x for x in parts[:parts.index("V")] if x in ("S", "O", "PP", "O2", "IO")]
            order["动词在前（前面只有否定词、副词或连词）" if not pre else "两个以上成分在前" if len(pre) > 1 else
                  {"S": "主语在前", "PP": "介词短语在前"}.get(pre[0], "宾语在前")] += 1
        if f is None and "V" not in parts and "S" in parts and "P" in parts:
            nom["主语在前" if parts.index("S") < parts.index("P") else "谓语在前"] += 1
    out["独立人称代词"] = c
    out["qatal、yiqtol 句的语序"] = order
    out["名词句的语序"] = nom

    def pick(groups, cond=lambda t: True):
        return C({k: sum(1 for t in T if t["m"][0] == "H" and t["strong"] in v and cond(t)) for k, v in groups.items()})
    strong = lambda *a: set(a)
    allst = {t["strong"] for t in T}
    S = lambda *a: {x for x in allst if re.sub(r"[A-Z]$", "", x) in a}
    out["否定词"] = pick({"לֹא": S("H3808"), "אֵין": S("H0369"), "אַל": S("H0408"), "פֶּן": S("H6435"), "בִּלְתִּי": S("H1115"), "בַּל": S("H1077"),
                       "בְּלִי": S("H1097"), "טֶרֶם": S("H2962"), "אֶפֶס": S("H0657")})
    out["有与没有"] = pick({"אֵין": S("H0369"), "יֵשׁ": S("H3426")})
    out["焦点小词"] = pick({"גַּם": S("H1571"), "אַךְ": S("H0389"), "אַף": S("H0637"), "רַק": S("H7535")}, lambda t: not t["m"].startswith("HN"))
    out["引出从句的连词"] = pick({"כִּי": S("H3588"), "אִם": S("H0518"), "כַּאֲשֶׁר": strong("H0834D"), "לְמַעַן": S("H4616"), "פֶּן": S("H6435"),
                             "יַעַן": S("H3282"), "בַּעֲבוּר": S("H5668"), "טֶרֶם": S("H2962"), "לוּ、לוּלֵא": S("H3863", "H3884"), "עֵקֶב": S("H6118")})
    out["关系从句的标记"] = pick({"אֲשֶׁר": strong("H0834A"), "שֶׁ": strong("H9007"), "זוּ": strong("H2098")})

    P = {"לְ": strong("H9005"), "בְּ": strong("H9003") | S("H1119"), "מִן": strong("H9006") | S("H4480"), "עַל": S("H5921"), "אֶל": S("H0413"), "כְּ": strong("H9004") | S("H3644"),
         "עַד": S("H5704"), "עִם": S("H5973", "H5978"), "אֵת“同”": S("H0854"), "תַּחַת": S("H8478"), "בֵּין": S("H0996"), "אַחַר、אַחֲרֵי": S("H0310"), "נֶגֶד": S("H5048")}
    out["介词"] = pick(P)
    fnt = lambda *a: S(*a)
    out["疑问词"] = pick({"הֲ": strong("H9008"), "מָה（含 לָמָּה）": fnt("H4100"), "מִי": fnt("H4310"), "מַדּוּעַ": fnt("H4069"), "אֵיךְ、אֵיכָה": fnt("H0349"),
                      "אַיֵּה、אֵי、אָן": fnt("H0346", "H0335", "H0575"), "מָתַי": fnt("H4970")})
    out["语篇小词"] = pick({"הִנֵּה、הֵן": S("H2009", "H2005"), "עַתָּה": S("H6258"), "אָז": S("H0227"), "אוּלַי": S("H0194"), "אוּלָם、אֲבָל": S("H0199", "H0061"),
                       "אָכֵן": S("H0403")}, lambda t: not t["m"].startswith("HNp"))
    out["感叹词"] = pick({"נָא": S("H4994"), "הוֹי": S("H1945"), "אוֹי": S("H0188"), "חָלִילָה": S("H2486"), "אֲהָהּ": S("H0162"), "אָנָּא": S("H0577"), "הֶאָח": S("H1889")},
                      lambda t: t["m"].startswith("HTj"))
    out["名词的种类"] = C({"c": "普通名词", "p": "专名", "g": "族名", "t": "称号"}[t["m"][2]] for t in T if t["m"].startswith("HN") and t["m"][2:3] in tuple("cpgt"))
    out["连接两项"] = pick({"וְ、וַ": strong("H9001", "H9002"), "אוֹ": S("H0176")})
    out["动词里的 היה"] = C("היה" if t["strong"][:5] == "H1961" else "其他动词" for t in V)
    out["宾语标记"] = C("אֵת" for t in T if t["m"].startswith("HTo"))
    c = C(t["m"][:3] for t in T if t["m"][:3] in ("HAc", "HAo"))
    num = S("H0259", "H8147", "H7969", "H0702", "H2568", "H8337", "H7651", "H8083", "H8672", "H6235", "H6240", "H6242", "H7970", "H0705", "H2572", "H8346", "H7657", "H8084", "H8673", "H3967", "H0505", "H7239")
    out["数词"] = C({"基数": sum(1 for t in T if t["strong"] in num and t["m"][:3] in ("HAc", "HNc")), "序数": c["HAo"]})
    return out


# (编号, 名称, 状态, 类别, 成员, 定档, 说明)。成员 None = 整类；类别 None = 数不出
W, A, B, D, E = "已写", "补写", "续补", "再补", "增补"  # 补写：按分档表后来加写的；续补：审稿后又加的；再补：按词形标注补的；增补：审校译文时补的
F, M, L = "常见", "中等", "罕见"
NC = "数不出"
ITEMS = [
    ("H1.1", "qatal", W, "动词词形", ["qatal"], F, ""),
    ("H1.2", "yiqtol", W, "动词词形", ["yiqtol"], F, ""),
    ("H1.3", "wayyiqtol 与叙事主线", W, "动词词形", ["wayyiqtol"], F, ""),
    ("H1.4", "weqatal", W, "动词词形", ["weqatal"], F, "遍布律法和先知书，不会读就分不清指示与预告"),
    ("H1.5", "分词作谓语", W, "分词的用法", ["主动：作谓语", "被动：作谓语"], F, ""),
    ("H1.6", "诗歌里 qatal 与 yiqtol 交替", W, None, None, None, ""),
    ("H1.7", "分词作名词或修饰语，含被动分词", A, "分词的用法", ["主动：作名词或修饰语", "被动：作名词或修饰语"], F, ""),
    ("H1.8", "היה 的几种意思：是、成为、发生", A, "动词里的 היה", ["היה"], M, "次数很多，但多数一看就懂；只需讲容易读错的几种"),
    ("H1.9", "动词末尾多出来的 ־ָה 与 ־ן", D, "词尾", ["加长的 ה", "加长的 נ"], F, "不影响意思，写短"),
    ("H2.1", "祈使式、祈愿式、鼓励式", W, "动词词形", ["祈使式", "祈愿式（只算标注认出的）", "鼓励式"], F, "命令、请求、愿望的分别影响大"),
    ("H2.2", "意愿式串联", W, None, None, None, ""),
    ("H2.3", "两种禁止", W, None, None, None, "其中 אַל 有 724 次；לֹא 里有多少是禁止，标注没有分"),
    ("H2.4", "weyiqtol 单独的用法", A, "动词词形", ["weyiqtol"], M, "表目的、结果的用法已在 H2.2，这里只补其余"),
    ("H3.1", "Qal", W, "动词词干", ["Qal"], F, ""),
    ("H3.2", "Niphal", W, "动词词干", ["Niphal"], F, "被动、反身容易读错"),
    ("H3.3", "Piel", W, "动词词干", ["Piel"], F, "“加强”的误解很普遍"),
    ("H3.4", "Hiphil", W, "动词词干", ["Hiphil"], F, ""),
    ("H3.5", "Hithpael", W, "动词词干", ["Hithpael"], F, "七个主要词干之一，不能缺"),
    ("H3.6", "被动词干（Pual、Hophal）与不说出施事者", W, "动词词干", ["Pual", "Hophal"], F, "认不出就不知道是被动"),
    ("H3.7", "其他词干", A, "动词词干", ["其他词干"], L, "145 次里 131 次是同一个词“下拜”，查词典就够；Polel 一类在标注里另归别的词干，没有算进来"),
    ("H4.1", "不定式独立形加同根动词", W, "不定式独立形", ["同根动词在后", "同根动词在前"], F, "标注没有直接标出，用前后四个词以内有没有同根动词来判断，是约数；影响大"),
    ("H4.2", "不定式附属形", W, "动词词形", ["不定式附属形"], F, "时间、目的、说明容易混"),
    ("H4.3", "不定式独立形单独使用", A, "不定式独立形", ["旁边没有同根动词"], F, "可以当命令，读错影响大；约数，算法同 H4.1"),
    ("H5.1", "附属结构的各种关系", W, "名词怎样受限定", ["附属结构（含代词后缀）"], F, ""),
    ("H5.2", "有定与无定", W, None, None, None, ""),
    ("H5.3", "数", W, "名词的数", ["复数", "双数"], F, "这里数的是全部复数；尊称、抽象等特别用法标注没有分"),
    ("H5.4", "语法性与所指", W, "名词的性", ["阴性", "两可"], F, "这里数的是阴性和两可的名词；与所指不一致的有多少，标注没有分"),
    ("H5.5", "同位语", W, "名词怎样受限定", ["同位语"], F, "其中很多只是人名加称呼"),
    ("H5.6", "比较与最高级", W, None, None, None, ""),
    ("H5.7", "形容词：修饰还是作谓语", A, "形容词的用法", ["修饰名词", "作谓语"], F, ""),
    ("H5.8", "数词", A, "名词怎样受限定", ["数词"], M, "次数虽多，多数照字面就懂；只讲约数、“三……四……”和序数"),
    ("H5.9", "方向词尾 ה", A, "词尾", ["方向词尾 ה"], F, "用法简单，可以写短"),
    ("H5.10", "族名", D, "名词的种类", ["族名"], M, "照字面就懂；只讲单数指整族的"),
    ("H6.1", "独立代词与动词并用", W, "独立人称代词", ["与变位动词并用"], F, ""),
    ("H6.2", "代词后缀：所属还是对象", W, "代词后缀接在什么后面", ["名词", "不定式"], F, "是主语还是宾语，标注没有分"),
    ("H6.3", "人称与数的突然转换", W, None, None, None, ""),
    ("H6.4", "指示代词", A, "指示词", None, F, ""),
    ("H6.5", "不定的说法：有人、无论谁、彼此、什么都不", A, None, None, M, "凭判断；אִישׁ 是泛指还是指某一个人，标注没有分"),
    ("H7.1", "动词前的成分：话题与焦点", W, "qatal、yiqtol 句的语序", ["主语在前", "介词短语在前", "宾语在前", "两个以上成分在前"], F, ""),
    ("H7.2", "名词句", W, "名词句的语序", None, F, ""),
    ("H7.3", "悬置成分加复指代词", W, None, None, None, ""),
    ("H7.4", "省略与一词管两行", W, None, None, None, ""),
    ("H7.5", "主语与动词的性数不一致", A, None, None, M, "凭判断；要逐句比对才数得出"),
    ("H7.6", "宾语：אֵת、双宾语与同源宾语", A, "宾语标记", None, M, "次数极多，但多数不影响理解，只讲双宾语、同源宾语和容易看错的"),
    ("H7.7", "呼语", A, None, None, M, "凭判断；呼语与主语不易分辨时影响句意"),
    ("H8.1", "waw", W, "连接两项", ["וְ、וַ"], F, ""),
    ("H8.2", "כִּי", W, "引出从句的连词", ["כִּי"], F, "各义项数不出：英文译词没有分开“当”和“却”"),
    ("H8.3", "אֲשֶׁר 从句", W, "关系从句的标记", ["אֲשֶׁר"], F, ""),
    ("H8.4", "条件句与誓言式 אִם", W, "引出从句的连词", ["אִם"], F, "与事实相反的 לוּ、לוּלֵא 只有 36 次，不另立条，加进这里作一个义项"),
    ("H8.5", "介词 בְּ、לְ、מִן、עַל", W, "介词", ["בְּ", "לְ", "מִן", "עַל"], F, ""),
    ("H8.6", "疑问句", W, "疑问词", None, F, ""),
    ("H8.7", "两个动词合说一件事", W, None, None, None, ""),
    ("H8.8", "焦点小词 גַּם、אַף、רַק、אַךְ", A, "焦点小词", None, F, ""),
    ("H8.9", "否定词，兼讲有与没有（יֵשׁ、אֵין）", A, "否定词", None, F, ""),
    ("H8.10", "目的与防止：לְמַעַן、פֶּן、בַּעֲבוּר", A, "引出从句的连词", ["לְמַעַן", "פֶּן", "בַּעֲבוּר"], M, ""),
    ("H8.11", "其他从句：כַּאֲשֶׁר、יַעַן、טֶרֶם、עֵקֶב", A, "引出从句的连词", ["כַּאֲשֶׁר", "יַעַן", "טֶרֶם", "עֵקֶב"], F, ""),
    ("H8.12", "其余介词：אֶל、כְּ、עַד、עִם、אֵת、תַּחַת 等", A, "介词", ["אֶל", "כְּ", "עַד", "עִם", "אֵת“同”", "תַּחַת", "בֵּין", "אַחַר、אַחֲרֵי", "נֶגֶד"], F, "多数意思单一，可以合成一条写短"),
    ("H8.13", "感叹词 הוֹי、אוֹי、חָלִילָה 等", A, "感叹词", ["הוֹי", "אוֹי", "חָלִילָה", "אֲהָהּ", "אָנָּא", "הֶאָח"], M, "הוֹי 是哀悼还是责备，影响先知书的语气，但总数不多"),
    ("H8.14", "אוֹ“或”", A, "连接两项", ["אוֹ"], L, "意思清楚，留号、写一行"),
    ("H8.15", "不用连词", B, None, None, M, "凭判断；标注没有标出哪里少了连词"),
    ("H8.16", "让步：虽然、即使", B, None, None, M, "凭判断；用的词平常另有意思，要看上下文才认得出"),
    ("H8.17", "动词带的介词", E, None, None, F, "凭判断；介词是动词带的还是状语，标注没有分"),
    ("H10.3", "הִנֵּה", W, "语篇小词", ["הִנֵּה、הֵן"], F, ""),
    ("H10.6", "וְעַתָּה 与 לָכֵן", W, "语篇小词", ["עַתָּה"], F, "只数了 עַתָּה；它的次数里也有单说时间的“现在”"),
    ("H10.9", "אָז、אוּלַי、אוּלָם、אָכֵן", A, "语篇小词", ["אָז", "אוּלַי", "אוּלָם、אֲבָל", "אָכֵן"], M, "单个都不多，合成一条写短"),
]


def table(lang, script, items, out, scope, source, intro):
    """写出一种语言的分档表；grammar_stats_greek.py 也用"""
    def row(it):
        code, name, state, cat, keys, final, why = it
        if cat is None:
            return [code, name, state, "—", NC, NC, "—", "—", final or "—", why or "已写全，不改"]
        c = out[cat]
        assert keys is None or all(c[k] for k in keys), it
        n, total = sum(c[k] for k in keys) if keys else sum(c.values()), sum(c.values())
        a, b = tiers(n, total)
        if keys is None:
            a, share = "—", "整类"
        else:
            share = f"{n / total * 100:.1f}%"
            assert final == a == b or why, it
        assert a != b or final == a, it
        return [code, name, state, f"{cat}（{total}）", str(n), share, a, b, f"**{final}**", why]
    rows = [row(i) for i in items]
    md = lambda head, rs: "\n".join(["| " + " | ".join(head) + " |", "|" + "---|" * len(head)] + ["| " + " | ".join(r) + " |" for r in rs])
    new = [i for i in items if i[2] == A]
    cnt = collections.Counter(i[5] for i in new)
    later, more, extra = ([i[0] for i in items if i[2] == s] for s in (B, D, E))
    s = f"""# {lang}语法分档表

由 `{script} write` 生成，不要手改；条目、定档和理由在脚本的 `ITEMS` 里改。

## 一、怎样分档

占比和次数各定一档，不分主次。

| 档 | 按占比（在同类里） | 按次数（在{scope}里） |
|---|---|---|
| 常见 | 10% 以上 | 500 次以上 |
| 中等 | 1%–10% | 50–499 次 |
| 罕见 | 不到 1% | 不到 50 次 |

- 两项一致的，直接采用。
- 两项不一致的，看对理解的影响，决定归哪一档，写明理由。
- 整类立为一条的，占比没有意义，只看次数和影响。
- 数不出的，写明是凭判断；已经写全的条目不因分档删减。

{source}

## 二、条目

按本表补写了 {len(new)} 条（2026-12-25）：常见 {cnt[F]}，中等 {cnt[M]}，罕见 {cnt[L]}。审稿后又续补 {len(later)} 条（2026-12-26）：{"、".join(later)}。按词形标注核对后再补 {len(more)} 条（2026-12-27）：{"、".join(more)}。审校译文时又增补 {len(extra)} 条（2026-12-28）：{"、".join(extra)}。{intro}

{md(["编号", "条目", "状态", "类别（总数）", "次数", "占比", "按占比", "按次数", "定档", "说明或理由"], rows)}

## 三、各类的详细数字
"""
    for name, c in out.items():
        total = sum(c.values())
        s += f"\n### {name}（共 {total}）\n\n" + md(["成员", "次数", "占比", "按占比", "按次数"],
            [[k, str(n), f"{n / total * 100:.1f}%", *tiers(n, total)] for k, n in c.most_common() if n]) + "\n"
    p = ROOT / f"docs/原文语法/{lang}-分档表.md"
    p.write_text(s)
    print(p.relative_to(ROOT), "补写", len(new), dict(cnt))


def show(out):
    for name, c in out.items():
        total = sum(c.values())
        print(f"\n## {name}（共 {total}）")
        for k, n in c.most_common():
            print("  ", k, n, f"{n / total * 100:.1f}%", *tiers(n, total))


if __name__ == "__main__":
    out = stats()
    if sys.argv[1:] == ["write"]:
        table("希伯来文", "scripts/grammar_stats.py", ITEMS, out, "旧约希伯来文",
              "数字来自 STEPBible 词形标注和 Macula 句法标注，会随标注略有出入。只算希伯来文，不算亚兰文。",
              "H9、H11 全部和 H10 其余各条要靠理解才能认出，标注数不出，已经写全，不列在表里。")
    else:
        show(out)
