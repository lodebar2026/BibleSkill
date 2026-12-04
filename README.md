# BibleSkill

把**希伯来文旧约**和**希腊文新约**译成**中文**的 AI 工作流：一组可公开的 skill，加一个基于开放数据（STEPBible、Macula、UBS 中文词典）的 MCP server。模型先做子句分析，再逐子句翻译，并检查用词统一；按需标出解经争议（默认关闭，省 token），不列经文异文。译文贴近原文形式还是偏重意义分 5 档（逐字、直译、平衡、意义对等、意译），按工作目录设定，默认直译。同一份 skill 可在 Claude Code、Gemini CLI、agy（Google Antigravity CLI）、Codex 中使用，因此可以选用 Claude、Gemini、GPT 等模型。

工作流分四步，另有一个从修改历史学习的步骤：

1. **analyze**：把经文切分为子句并确定从属关系。Macula 句法树作为第二意见，不当作标准答案。
2. **translate**：按设定的档位逐子句翻译，同时给出实词的译法对照，并检查用词统一。
3. **consistency**：汇总一词多译、多词一译，把判定结果固化进术语表。
4. **review**：按当前子句分析与术语表复查已写入的译文，列出需要整节改译的范围和需要人工复核的子句。
5. **learn**：汇总人工修改历史，整理成术语偏好、个人风格和项目规则，经用户确认后写入；可以批量替换不一致的译词。

结果用脚本画成原文结构图（单文件交互 HTML）：主句、从句与修饰关系，附译文。

> **English summary.** BibleSkill is an open-source AI workflow for translating the Hebrew Bible (Old Testament) and the Greek New Testament into Chinese. It ships agent skills (`bible-analyze`, `bible-translate`, `bible-consistency`, `bible-review`, `bible-learn`) and a Model Context Protocol (MCP) server built only from openly licensed data: STEPBible TAHOT/TAGNT, Clear Bible's Macula Hebrew/Greek syntax trees, and the UBS Chinese Hebrew and Greek dictionaries. The model first segments each passage into clauses, then translates clause by clause at one of five literalness levels (word-for-word, literal, balanced, dynamic equivalence, paraphrase), records a rendering for every content word, enforces a shared glossary, and, on request (off by default to save tokens), flags interpretive disputes (textual variants are not listed: the New Testament follows the UBS5/NA28 text, the Old Testament the Leningrad Codex read with Qere) with alternative renderings. The same skills run in Claude Code, Gemini CLI, Google Antigravity CLI (agy), and OpenAI Codex. Results are rendered by a script as an interactive source-text structure diagram (standalone HTML). MIT licensed.

## 数据来源

只使用开放许可的数据：

| 数据 | 用途 | 许可 |
|---|---|---|
| [STEPBible-Data](https://github.com/STEPBible/STEPBible-Data)：TAHOT / TAGNT / TBESH / TBESG / TEHMC / TEGMC | 主干词流（原文、扩展 Strong、词法、英文语境译词、版本异文）、简明词典、词法说明 | CC BY 4.0 |
| [Macula Hebrew](https://github.com/Clear-Bible/macula-hebrew) / [Macula Greek](https://github.com/Clear-Bible/macula-greek) | 句法树（子句种子）、中文简义、义项（SDBH / Louw-Nida） | CC BY 4.0 |
| [UBS Open License](https://github.com/ubsicap/ubs-open-license) 希伯来文 / 希腊文新约词典简体中文版 | 中文词典 | CC BY-SA 4.0 |
| [UXLC](https://tanach.us)（Unicode/XML Leningrad Codex，Tanach.us）| 旧约词形（可选，构建时给 `--uxlc`）、旧约 פ/ס 分段 | 经文可不受限制地使用，请注明出处 |

数据库由本地数据**构建**，不随仓库分发。署名见 [NOTICE.md](NOTICE.md)。

### 主干选择

- **新约**：默认用 TAGNT 的 NA 文本：主干是 TAGNT 中版本列含 NA28 的词，共 137,954 词；词行本身不属 NA28、NA28 的读法只记在异文列的 64 处（如徒 8:31 ὁδηγήσῃ），取 NA28 读法顶替进主干。用户自己有 UBS5 或 NA28 原文时，构建时给 `--critical-text`，按它挑词行、定标点，逐节 UBS5 优先于 NA28（见“扩展 MCP”）。双括号 `〚 〛` 内的经文（可 16:8 短结尾和 16:9-20 长结尾、路 22:43-44、路 23:34a、约 7:53–8:11）在主干内，并带有标记，译文用 `〚 〛` 标出。新约只按校勘本正文，结构图与 briefing 都不列异文（旧约同样不列）。数据里的标点默认来自 THGNT。断句、分段都已写在数据里，模型照 briefing 做，不另取原文。
- **旧约**：列宁格勒抄本，按读型（Qere）读。词序、语素切分、词法、Strong 来自 TAHOT（L 列宁格勒抄本、Q 读型、R 恢复文本）；LXX 补入文本（X）以及插入的补文进异文表。构建时给了 UXLC（`--uxlc`）就以它为准：UXLC 逐字照抄本（含抄本的笔误），TAHOT 改正过一部分、没有逐处注明。逐节把 UXLC 的字母与 TAHOT 的语素对齐，词形、maqaf、sof pasuq 换成 UXLC 的，词法照旧（约 2,900 个语素的词形与 TAHOT 不同，多为元音、重音，以及连写、分写）。辅音不同的 66 个词（多为抄本只写写型而 TAHOT 按读型，如创 9:21 אָהֳלֹה / אָהֳלוֹ，或 TAHOT 校改了抄本，如王下 10:2 כְּבֹא / בְּבֹא）逐个人工核过，见 [uxlc-reviewed.ts](packages/data-build/src/uxlc-reviewed.ts)：主干照 UXLC，TAHOT 的形式记在词的说明里；撒下 15:21 TAHOT 多出的 אִם 移进异文表。读型、写型按 UXLC 的 `<q>`、`<k>` 标出（没有 UXLC 时按 TAHOT 的 Q 类型与写型说明），结构图里读型加虚下划线和小字「读」，写型以灰字跟在读型后。两份文本的差异可以用 `node scripts/compare-uxlc.mjs --uxlc <Tanach.xml/Books>` 列出。
- **分段**（可选）：新约可以按 UBS5 等原文版本、旧约可以按 ESV 等译本分段、加小标题；旧约没有分段文件时可以用 UXLC 的 פ/ס，见下文“分段与小标题”。没有分段数据的书卷，分段与小标题由模型自拟。
- **节号**：用英文（NRSV）节号体系，与和合本基本一致。原文节号保留在 `ref` 列，用于对齐 Macula。
- **词 id**：定宽格式。旧约为 `o` + 书(2) 章(3) 节(3) 词(3) 语素(1)，新约为 `n` + 书(2) 章(3) 节(3) 词(3)，字典序即词序。格式与 Macula 相同，但编号不同；Macula 的 id 只出现在映射表里。

## 安装

需要 Node ≥ 22.13（使用内置 `node:sqlite`）和 pnpm。

```bash
# 1. 取得数据（放在任意位置）
git clone https://github.com/STEPBible/STEPBible-Data
git clone https://github.com/Clear-Bible/macula-hebrew
git clone https://github.com/Clear-Bible/macula-greek
git clone https://github.com/ubsicap/ubs-open-license
# 可选：从 https://tanach.us 下载 UXLC（Tanach.xml.zip）并解压

# 2. 构建
pnpm install
pnpm build
pnpm data:build --step ../STEPBible-Data --macula-hebrew ../macula-hebrew \
  --macula-greek ../macula-greek --ubs ../ubs-open-license
# 约 30 秒；输出各约映射率与 build_report 统计
# 可选：--uxlc ../Tanach.xml/Books（旧约词形以 UXLC 为准）、--critical-text data/critical-text.json（见“扩展 MCP”）、
#       --paragraphs data/paragraphs.json（可给多个，见“分段与小标题”）
# 数据库表结构升级后，旧库会被拒绝打开，重新运行这一步即可

# 3. 安装到一个翻译工作目录
./scripts/install.sh ~/圣经翻译
```

`install.sh` 写入以下内容：

| CLI | 内容 |
|---|---|
| Claude Code | `.claude/skills/`、`.mcp.json` |
| agy / Gemini CLI | `.agents/skills/`、`.agents/mcp_config.json`、`.gemini/settings.json`、`.gemini/policies/` |
| Codex | `.agents/skills/`；MCP 片段由脚本打印，需手动加入 `~/.codex/config.toml` |
| 通用 | `AGENTS.md`、`config.json`（数据库路径）；`style.md`、`terms.yaml`（有个人设置时） |

个人风格与术语偏好：`install.sh --style <style.md> --terms <terms.yaml>` 拷进工作目录。不传时，如果 `~/.config/bibleskill/style.md`、`~/.config/bibleskill/terms.yaml` 存在、而工作目录里还没有，就自动拷入；工作目录里已有的不覆盖。

**agy 无头模式**（`agy -p`）不能弹出权限确认。需要在 `~/.gemini/antigravity-cli/settings.json` 的 `permissions.allow` 里加入 `mcp(bibleskill/<工具名>)`，工具名见下表。

## 翻译档位

在工作目录的 `style.md` 里用 frontmatter 选项 `literalness` 设定档位（不写时为 2）：

```markdown
---
literalness: 4   # 1 逐字 / 2 直译 / 3 平衡 / 4 意义对等 / 5 意译
---
（下面是个人风格正文，可以不写）
```

| 档 | 名称 | 做法 | 校验 |
|---|---|---|---|
| 1 | 逐字 | 原文语序与词数，一个原文词对应一个译词 | 不能合并子句（span 只能为 1） |
| 2 | 直译（默认） | 形式对等，中文不能成句时才调整语序、合并子句 | 原有规则 |
| 3 | 平衡 | 保留意象与重要结构，句式按中文调整 | 同 2 |
| 4 | 意义对等 | 按意思重组句子，比喻、成语、度量衡可译出其意，可补主语 | 不用 `[ ]`；∅ 不必写 note；偏离既有译法或 `preferred` 只提示不拦 |
| 5 | 意译 | 释义，可补出读者理解所需的隐含信息，但不加原文没有的论断 | 同 4 |

各档通用：依据原文、不照搬其他译本、开启争议时争议必须标出、每个实词都要给 rendering（第 4、5 档可以用 `首-末` 区间对应整个短语）、`locked` 术语必须照用。各档的细则见 [prompts/literalness.md](prompts/literalness.md)。briefing 的 `approach` 把当前档位告诉模型。

一个工作目录用一个档位。想要另一档的译本，另开一个工作目录。中途换档位时，已译的经文不会被改写：每条译文记下写入时的档位（`literalness`），审校按各自的档位复查，并在 `otherLevel` 里列出与当前档位不同的节。`clauseOrder`（后置状语从句合并前置还是保留原文语序）只在第 2、3 档起作用；第 1 档固定保留原文语序，第 4、5 档固定按中文语序。

## 使用

在工作目录里启动任一 CLI：

```text
/bible-analyze 创 1:1-5
/bible-translate 创 1:1-5
/bible-consistency 创世记
/bible-review 创世记
/bible-learn 创世记
```

查看结果（原文结构图）：

```bash
pnpm run view 徒 7:17-18 --workdir ~/圣经翻译 --diagram ~/圣经翻译/图示/使徒行传/徒7-17-18.html
```

### 词法覆盖

原文同形、两读都成立而 Macula 只标了一种时（创 30:32 הָסֵר 既可作 Hiphil 不定式独立格 `HVhaa`，也可作命令式 `HVhv2ms`，七十士译本读作命令式），可以在工作目录覆盖这个词的词法，不动数据库：

```bash
pnpm morph 创 30:32 הסר HVhv2ms --note "七十士译本作命令式；35 节由拉班动手" --workdir ~/圣经翻译
pnpm morph 创 30:32 הסר --clear --workdir ~/圣经翻译     # 删除，恢复原标注
pnpm morph --list --workdir ~/圣经翻译
```

词写字形（只比辅音 / 字母）或词 id，同形多处用 `--nth`；新词法须是数据库里有的代码。覆盖写进 `morph-overrides.json`，之后读词一律用新词法：briefing 的逐词表照新的给，另列 `morphOverrides`（原标注 → 新标注与理由）；结构图的字色、底色照新的画，词卡列出原标注与理由。文件改了下次读取即生效，MCP server 不必重启；已有的分析与译文不会自动重做，要按新读法改的节重跑分析、翻译。

### 复核待复核的子句

子句分析用 `seedDiff` 推翻 Macula 的检查时，校验放行但把该句标为 `needs-review`，被推翻的检查记在子句的 `reviewReasons`。结构图框头的「待复核」悬停可看模型的理由与推翻的检查，详情里列为「不同于 Macula」「推翻的检查」。人工判断理由成立后标记复核通过：

```bash
pnpm clause-review 徒 13 --workdir ~/圣经翻译                         # 列出待复核的子句与原因
pnpm clause-review 徒 13:46a --note "前置分词单列" --workdir ~/圣经翻译  # 复核通过
pnpm clause-review 徒 13 --refresh --workdir ~/圣经翻译               # 给早于 reviewReasons 的分析补记原因
```

复核通过的子句改为 `accepted`、`sources` 加 `human`，`seedDiff` 与 `reviewReasons` 保留（详情里仍列出）；`--note` 追加到子句说明。之后重提这一节的分析，带 `human` 的子句不再降级。理由不成立的，按 Macula 用 bible-analyze 重新分析这一节。

也可以在结构图编辑器（见下文「结构图编辑器」）的「复核」页逐条看原因、确认复核通过，效果相同。

### 原文结构图

`pnpm run view <范围> --workdir <目录> --diagram <文件>.html` 按子句分析画一张可交互的结构图（单文件 HTML，惯例写到工作目录的 `图示/<中文书名>/`，每卷一个文件夹；同一文件夹的图共用旁边的 `diagram.css`、`diagram.js`，每次生成都重写，已有的图刷新即用新版）：

- **层级**：每个子句一行，按原文先后自上而下，缩进表示从属；框头标子句编号，「详情」在框的右上角，下面一行是译文。只有一个说话动词的引语框架（εἰπόντες、λέγων、לֵאמֹר）不单占一行，放在母句那一行的行尾（旧约在左侧）；只有一个 הָיָה 的过渡句（וַיְהִי、וְהָיָה）、新约不超过三个词的 ἐγένετο（δέ）加不定式过渡句（徒 9:32），引出的第一个从句也排在它那一行的行尾，两框竖向居中，连线走在中部。
- **连线**：从从句出发，走在缩进留出的沟槽里，箭头伸进母句框，指到被修饰的词（加下划线）；分词等状语从句指到动词（排在母句上方的，箭头穿过框头、停在动词那块的顶边，如徒 9:38c → ἀπέστειλαν），独立属格（徒 9:38a ἐγγὺς δὲ οὔσης Λύδδας）和时间、条件从句（12:6a Ὅτε δὲ ἤμελλεν…、11:17a εἰ οὖν…）给整句定框架，修饰整个母句，箭头落在母句框起始一侧的框边、标「修饰全句」；按引导连词的 Louw-Nida 义项判定：ὅτε、ὅταν、ἐπάν 和取时间义（67 域）的 ὡς、ἐπειδή、ἐάν、καθώς 算时间，89.65–89.68 算条件，比较的 ὡς（8:32c）、表“是否”的 εἰ（10:18b）、ἕως 这类说动作时限的仍指动词。指向同一个词的从句只有并列的（后一句以 καί、τε、ἤ、וְ 开头，如 9:27d–f）才汇成一条主干（两句之间夹着母句的词时不算，如 9:40a 与 40c 之间隔着 ὁ Πέτρος）；同一段引语接连的几句不论有没有连词，也汇成一条（徒 10:4f–6a）；旧约挂在 אמר、דבר 下的话语内容也算引语（创 30:31c וַיֹּאמֶר 下的 31d–33d 汇成一条再分叉，第一句 25d、31d 这类本可直上的也从右侧横接主干；只有说话动词的 לֵאמֹר 框架不算）；角色相同（连线标签一样，如都是定语）、中间没有母句别的子句的相邻几句也汇成一条（10:22c καὶ φοβούμενος、22d μαρτυρούμενός τε 都是 ἀνήρ 的定语），其余各走各的线，箭头在词上错开。母句同一侧有几组线时左右交替，按目标词从起始侧往尾侧排：第一组走起始侧沟槽，下一组走尾侧，这样横道不会横穿另一组的竖线（10:22c–d→ἀνήρ 在左、22e–f→ἐχρηματίσθη 在右；指向同一个词的，跨度大的在起始侧，如 9:38a 在左、38c 在右；同一个词有三组以上时照样交替，箭头在词上按侧别错开——走起始侧的落在词的起始一段，走尾侧的落在尾段，如 10:25a 在左、25c 在右、25e 从框底直下）；正对着被修饰词、能一根竖线直上的不算哪一侧，直接用直线（徒 10:17e 直上 ἄνδρες，17f 从右侧绕到 ἐπέστησαν）；被修饰词在子句框范围内、只是偏在一端的也直上，不折小台阶（徒 11:29c 直上 ὥρισαν；横折不到 48px 的也直上，免得「宾语」这类标签把台阶整个盖住，如 13:28c → ᾐτήσαντο）。叙事主线（脊线和接进主线句的短横线）先算好，句法连线挑走法时把横穿它算作交叉（徒 11:29a 在 29b 前、挂 29b 下的 29c，改从右侧绕下来指 πέμψαι，不再穿过 29b 接主线的短横线）。连线、箭头都压在文字下面（按绘制顺序叠放：框外连线 → 方框 → 框内箭头 → 文字）。逻辑关系与句法不同时另画虚线，从本句连到关联的子句；标签（如「结果 → 15a–16d」）写的是本句之于对方的关系，贴在本句那头（徒 11:17d）；关联的是一大段（超过 12 句，如 13:38a οὖν 总结 32a–37b 整段论证）时不画虚线，只在框头写出关系。
- **嵌入**：夹在一个子句中间的从句（分析里范围落在外层子句之内）单独成框，外层只列自己的词，嵌入处显示占位符，标出原文顺序；占位符只列顶层的子句，下面的从句不列（悬停看全部），超过两个写成范围（如 `⟨32c–33c⟩`）。连线一律指到被修饰的词（名词或动词），占位符只标原文位置、不作箭头终点（徒 10:17e 指 ἄνδρες、17f 指 ἐπέστησαν，两句共用占位符 `⟨17e 17f⟩`）；点占位符跳到那个子句。收起的分支（「只看主句」、框头「收起分支」、连线旁的「收起」）不再从母句里消失：在母句框里按原文位置显示这一支的整段原文，下面是它的译文，虚线框灰字，取代那一处的占位符（没有占位符的按词序插进去），点它展开。修饰名词等的嵌入子句紧跟在所修饰的词后面、那一处只嵌它一句（连同它下面的从句）时也不放，连线直上指到那个词（徒 10:18b Σίμων 后面的 18c ὁ ἐπικαλούμενος Πέτρος）；那一处嵌了好几句的照放（10:17d οἱ ἄνδρες `⟨17e 17f⟩`）。修饰动词、紧挨着动词的分词句不放占位符，靠上下位置看顺序：在动词前面的（连同它下面的从句）排在母句上方（徒 9:38c–d 在 38b 之上），在动词后面的排在下方。排在母句前后的从句，在母句开头或末尾放占位符，标出接在哪里。可以不放的只有两种：连线指向某个词或成分的，与那个词紧挨着（关系从句紧跟在母句末尾的先行词后面；徒 9:38c 紧接 ἀπέστειλαν 之前）；连线指向全句的（独立属格），在母句开头或结尾。同一侧接连几句都指向挨着的那个词、又汇成一条主干（同一个分支：并列连词开头、同一段引语、角色相同）的，也算紧挨着：徒 10:34a Ἀνοίξας δὲ Πέτρος τὸ στόμα εἶπεν· 后面 34b–43a 是同一段讲话，末尾不放；汇不成一条的是几个分支，照放：10:34b καταλαμβάνομαι 后面的 34c ὅτι…、35a ἀλλ᾽… 不并列，末尾放 `⟨34c 35a⟩`。所以徒 10:15b ἃ ὁ θεὸς ἐκαθάρισεν 与 κοίνου 隔着 σὺ μή，15c 开头放 `⟨15b⟩`；10:4e εἶπεν δὲ αὐτῷ· 后面的引语指 εἶπεν，末尾放 `⟨4f–6b⟩`；9:38b ἀπέστειλαν δύο ἄνδρας πρὸς αὐτόν 末尾放 `⟨38e⟩`。母句中间还有占位符时，后接的从句与母句隔着那几行，末尾也放（徒 8:32a 末尾的 `⟨32c–33c⟩`）。提前、后置成分（排在母句前后，却挂在母句下级子句上）母句里看不出接在哪里，也一律放：徒 11:29a `τῶν δὲ μαθητῶν καθὼς εὐπορεῖτό τις` 在 29b 前面、挂 29b 下的 29c `πέμψαι`，29b 开头放 `⟨29a⟩`。只有一个说话动词的分词（λέγων）排在母句那一行的行尾，不标。
- **成分**：每个句子成分一块。主语、谓语取自分析的 `subjectRange`、`verbRange`，句首连词按词法认出（wayyiqtol、weqatal 的 וַ / וְ 是动词形式的一部分，与动词同块、连写，字色底色随动词，不单列）；其余的词照 Macula 短语树分成宾语、间接宾语、状语、表语等（子句切分仍以分析为准）。块太长时折行，排得下就不断；要断时同一级的断点一起断。旧约只看停顿重音（atnach ＞ zaqef ＞ tipcha ＞ revia ＞ pashta 等，按整个重音单位算，maqqef 后不断），不用分析里的 `br`，希伯来文的介词短语按状语显示；新约按短语树，并列的 καί 前最先断，其次是嵌入的分词短语、关系从句（连同冠词）前后，断开的嵌入部分缩进；冠词、介词之后不断（徒 12:12b ἐπὶ τὴν οἰκίαν 不让 ἐπί 单独成行）。
- **字体**：希腊文、希伯来文默认用本机装的 SBL 字体（SBL Greek、SBL Hebrew，或两者都有的 SBL BibLit），没装时才用网络字体（Gentium Book Plus、Noto Serif Hebrew）。
- **配色**：两约共用一套通道，每种手段只表示一个维度（详见 [docs/结构图颜色方案.md](docs/结构图颜色方案.md)）。字色标新约名词性词的格：主格不着色（黑）、宾格蓝、属格绿、与格紫、呼格玫红。限定动词、不定式的字色标时态或动词形式，两约按「体」对齐：不定过去与 wayyiqtol 黑、完成与 qatal 红（过去完成深红）、将来与 yiqtol 绿、现在与 weqatal 蓝、新约未完成紫红、不定式灰；分词有名词性，字色仍标格，时态画成外框（旧约分词一律棕框）。底色标语气，有底色就是动词：直说米色、祈使红、虚拟紫、祈愿与 jussive、cohortative 绿、不定式灰。右上角小字标语态或词干：新约主动不标，中间「中」红、被动「被」蓝、中被同形「中?」（异态动词照形式标）；旧约 qal 不标，Ni、Pi、Hi、Ht 等按词干类着色，被动词干（Pu、Ho）加框。强调用荧光笔底色：旧约动词前的实词成分（前置）整块涂底、框头标「前置」，同根不定式（מוֹת תָּמוּת）与新约显性的第一、二人称主格代词（ἐγώ、σύ）涂在词上。方框边框不表示语法。
- **主线**：框头标出句型（旧约）或谓语的时态与语气（新约），用中性色。旧约叙事与新约叙事书卷（福音书、使徒行传、启示录）的顶层主句用最外侧的竖线串起来（竖线与接进各句的短横线线宽、颜色同修饰连线），不是主线形式的（旧约不用 wayyiqtol，新约不用不定过去式直说语气）标「离线」，不接到主线竖线上；同一说话动词下的各句汇成一条主干，是会话序列。书信暂不画主线。
- **诗行与修辞**：分析标了诗行与联（每章 `poetry.json`）时，旧约诗默认按诗行排（工具栏「诗行」可切回子句树）：每个联一块，每行一排成分块，行尾是这一行的中文（子句译文按换行切出），后几行缩进。成分对应按 a b c // a′ b′ c′ 标字母、同色（反义对照加红框），同序的联按列对齐，交错的不对齐、用虚线连起对应的成分，承前省略的成分画虚线 ∅ 占位；联的侧注写格局（同序、交错、部分交错、省略 b）与语义标签，悬停一个成分加亮与它对应的。诗行不画树线，从句与逻辑关系写在行尾的小字里。交错造成的前置不涂强调底色。诗节有分隔线与小标题，长段交错标 A B … B′ A′，离合字母、整行同性的名词（♂ ♀）标在行号旁。新约与散文里的修辞结构（成员是子句的联）叠在子句树上：对应的词下加同色粗线并标字母，框头写格局；新约引用旧约的子句框头标出处，悬停看工作目录里的旧约译文。页首的诗也按诗行分行。「对应」开关可隐去颜色、字母与连线。
- **原文与译文对照**：悬停原文词（页首原文、逐节对照、结构图），译它的中文一起加亮（页首译文、逐节译文、框头译文、诗行的中文）；反过来悬停中文，也加亮它译的原文词。实词按 renderings 的词级对齐：`首-末` 区间对整个短语，被隔开的译法（「受…苦」）各段都算，几个词合译成同一个中文词时一起加亮。没有 rendering 的词（连词、介词、冠词、宾格标记 אֵת、代词与代词词尾等）在显示时就近补上：候选依次是 Macula 按语境给的中文（glossZh，「在~上」算被隔开的两段）、常见虚词表、按人称和数造的代词，只在它挂靠的词（介词、冠词、关系词、宾格标记、疑问词看后面的词，代词词尾看前面的词，连词、叹词看两边）的译文旁边三个字内找（冠词两个字内，可以隔着量词、「些」「被」）；同一处有长短几个候选时取长的（הִנֵּה 取「看哪」不取「看」）；候选里「和、与、同、跟」互换，「当~的时候」也认「当…时」；分几轮对，上一轮对上的词可作下一轮的挂靠词（אִתּוֹ：介词对上「与…在一起」，词尾才对上「他」）；与挂靠词之间已对上别的词的字（修饰语）按四分之一个字算距离（「给亚伯拉罕的兄弟拿鹤」）；独立代词在整行里找、取最近的（名词句 גֵּר… אָנֹכִי「我…是寄居者」）；「那里」「这里」（שָׁם）前的「在」并进来；句首的连词、叹词（וַ、כִּי、הִנֵּה、καί）可以对到小句开头，疑问的 הֲ 对句末的「吗」「呢」，关系词（אֲשֶׁר、ὅς）的「的」接在先行词前或在小句末；表处所的介词（ב、עַל、ἐν、εἰς…）宾语后面的方位词（里、上、中、之间、面前…）算介词的意思；译作 ∅ 的不对。语法带出的字与词义分开，记在带出它的词上，加亮时用浅一档的底色加虚下划线：复数的「们」「些」、属格与代词词尾的「的」、旧约连写形带出的「的」（「神的灵」的「的」记在「灵」上）、作定语的分词、形容词后的「的」（「在地上爬行的」「大的光体」）、中心语前的「的」（中心语是连写形的记在它上，否则记在它的代词词尾或属格成分上：「他们所有的粮食」）、全称 כֹּל、πᾶς 带出的「都」、数词与指示词后的量词（「一个」「两个」「那位」）、完成体（不定过去、完成；qatal、wayyiqtol）的「了」「过」、分词与进行的「正」「着」、将来（yiqtol、weqatal）的「要」「将」「必」（限定动词可隔着状语往前找到句读）、被动的「被」、祈使与 jussive、cohortative 的「吧」「让」「愿」（「让」「愿」「要」可以隔着主语，往前找到句读为止），以及动词人称带出、原文没有代词的主语（「于是我下来」的「我」记在 κατέβην 上）；这些字写在 rendering 里（「他们」「过了」）时也分出来。每个语法字记下来源（复数、属格、连写形、定语、量词、全称、完成体、进行、将来、被动、意愿式、人称）：悬停原文词时，它的词义字实黄、语法字浅底虚下划线，原文词上方小字标出它带出的语法（「复数、属格」）；悬停语法字时，带出它的原文词改为浅底虚框、标出这个字的来源，同一个词的词义字照样实黄；语法字悬停另有提示。名词句补出的「是」不挂（原文没有系动词）。现有译文的中文字（不算标点）有对照的，创世记 56% → 89%、尼希米记 61% → 91%、使徒行传 55% → 84%（补词约占剩下的七分之一）；补上的是推断，个别会对错，词法认不出的也挂不上（TAHOT 把不少 jussive 标成未完成式，那里的「让」就挂不上）。剩下的多是中文语法自己要的字（名词句的「是」、「把」字句的「把」、没有原文的「在」「都」），以及冠词、宾格标记 אֵת、叙事连词这些中文里本来就不译的词。数据里译文片段的 `w` 是所译的原文词 id，`g` 是由哪些词的语法带出、`gk` 是语法的来源（`core/diagram-align.ts`、`align-infer.ts`、`align-morph.ts`）。对照存在各章的 `alignment.json`（见下文「词级对照与词义统计」），画图时读它。
- **读型与写型**：旧约读型（Qere）加虚下划线，读型词末标小字「读」；写型（Ketiv）是抄本的写法，不加元音，以灰字跟在读型后，写型后标小字「写」（有写无读的跟在前一个词后）。页首原文、结构图、诗行视图都这样标，词卡里另有说明；复制原文时不带写型。
- **交互**：点框头展开逐词词义与“分析与翻译记录”（分析备注、另一种分析、译注、补词说明、用词说明、合并说明、其他译法，自动列出；两约都不展示经文异文）；点词弹出词卡（词法、本处译法与它的说明、UBS 中文词典、STEPBible 简明词典）；可切换词法、英文、成分名（只留色条）、明暗。
- **译注**：译文里的 note 都看得到。整句的说明（译注）、补词的说明（补词，悬停补词也能看）与实词译法的说明（用词，renderings 的 note）列进详情；有这些说明的子句框头标「注 N」，点一下展开、再点收起详情（与「详情」按钮同步，展开时实心）；有用词说明的词，下面的中文译法带「注」角标，悬停看说明，词卡里列在“译注”一栏。常见的用词说明只在详情里列为「用词（常规）」，不计数、不标：过渡用的 וַיְהִי / וְהָיָה 译作 ∅；同一个词同样译法反复写说明的——全卷 5 处以上（年龄的 בֶּן、בֵּין…וּבֵין 只译一处“之间”）或本图里 3 处以上（创 37 的“哥哥们”）。页首译文的说明弹框标题写原文词与译法。译作 ∅（有意不译出的词）在说明里写成「（不译）」，词卡写“不译”，图例也有说明。几句合译时整句的 note 是提交时要求写的合并理由（如“嵌入子句 41:25d 译作前置定语”），只在详情里列为「合并说明」，不算译注，框头不计数、页首译文不标（有其他译法时它是主译的取舍理由，照常算译注）。页首的译文段落里，有说明的译法加细实线下划线（补词仍是点状下划线），整句的说明和落不到文字上的译法说明（译作 ∅ 的词）合成一个上标「注」放在该子句末尾（句末标点前），悬停或点击弹出说明；复制译文时不带注标。

子句功能按挂接关系取默认值：顶层为“主句”、修饰名词的为“定语从句”，连线标“修饰“…””，框头的大意取该子句的译文。

### 按设定的模型跑分析与翻译

子句分析和翻译可以交给不同的模型。默认两项都用 agy 的 Gemini 4 Hydrogen（medium，速度约为 Argon 的两倍；它常犯的错已写进提示词，见 [docs/模型评估-Hydrogen-徒9.md](docs/模型评估-Hydrogen-徒9.md)）。要更稳可改用分析 Gemini 4 Argon（找争议最全）、翻译 Claude Code 的 Opus（译文最好）：

```bash
pnpm passage 创 30:32-33 --workdir ~/圣经翻译                      # 先分析再翻译
pnpm passage 创 30:32-33 --workdir ~/圣经翻译 --step translate     # 只翻译
pnpm passage 创 30:32-33 --workdir ~/圣经翻译 --translate claude:opus@high   # 本次临时换模型
```

模型写在工作目录 `config.json` 的 `models` 里，写法 `claude:<模型>[@思考级别]` 或 `agy:<模型>`（agy 的思考级别含在模型名里，见 `agy models`）：

```json
{ "models": { "analyze": "agy:gemini-4-hydrogen-medium", "translate": "claude:opus" } }
```

安装时用 `install.sh --analyze-model <写法> --translate-model <写法>` 设定；不给时沿用已有设定，或取 `~/.config/bibleskill/models.json`，再没有就用上面的默认。agy 默认带 `--dangerously-skip-permissions` 运行（无头模式不能弹权限确认）；已在 agy 设置里放行 bibleskill 工具的，可加 `--no-skip-permissions`。

#### 长篇与整卷

范围可以只写书名（`pnpm passage 创世记 --workdir …`，整卷）。超过 25 节的范围按段首切块（`packages/core/src/chunks.ts`），每块单独调一次模型、先分析再翻译，免得一个会话里堆满几十批 briefing、上下文撑满：

- 每块约 15 节，块界选离 15 节最近的段首；带小标题的段首优先。
- 段首有分段数据时按它（见“分段与小标题”）；没有时旧约用 MT 的段落记号 פ（开放段）、ס（封闭段）与章首，新约用章首与句末标点。
- 25 节内找不到段首时，宁可把块拉长到 40 节以内也不从段中切开；还找不到，才在最弱处切（句末、章首、节界）。块末剩下不到 6 节时并进前一块。
- `--skip-done` 跳过已分析（每节都有子句覆盖）、已翻译（块内每个子句都有译文行）的块，中断后加上它重跑就从断处接着做。

创世记约切成 90 块，以赛亚书约 80 块；一块失败就停下，已提交的块保留。

在 CLI 里直接 `/bible-translate` 而经文还没有分析时，模型会说明设定的分析模型和命令，问你是去跑那个模型，还是由它直接分析。

### 在 agy 下跑端到端测试

```bash
cd ~/圣经翻译
printf '%s' '/bible-analyze 创 1:1-3' > /tmp/p.txt
AGY_MODEL="Gemini 3.8 Flash (Medium)" AGY_PROMPT_FILE=/tmp/p.txt AGY_IDLE=120 AGY_HARD=900 \
  python3 /path/to/BibleSkill/scripts/agy-pty.py
```

`agy -p` 在管道下不输出、在 pty 里也不会自己退出，所以用 `scripts/agy-pty.py` 包装。

## 结构图编辑器（原文读经.app）

macOS 桌面应用，`scripts/install.sh` 在装了 Rust（cargo）时构建并装到 `~/Applications/原文读经.app`，双击打开，不用命令行。它是一个 Tauri 外壳：用登录 shell 的 PATH 启动仓库里的 Node 服务 `apps/studio/server`，窗口打开它的页面；界面与逻辑改了重新 `pnpm build` 即可，外壳（`apps/studio/src-tauri`）没改过 install.sh 不会重建。没有 Rust 时也可以 `node apps/studio/server/dist/main.js`，在浏览器里打开它打印的地址。

- **布局**：顶栏书卷菜单与模式切换，中间区，右侧面板（子句 / 译文 / 复核 / 对照 / 词典 / 对话）。中间区有两种模式：「对照阅读」只看原文与译文，可选「逐节」（每节原文在上、译文在下）或「左右」（原文、译文两栏，各按段落排，保留分段、诗行等版式；两栏宽度按算法定比例让两边尽量等高，拖中间的虚线可调宽度，双击恢复自动），点一个词选中它所在的子句、点一节选中这节的第一个子句，右侧面板随之显示；拖选原文的词或译文的字、或点节号选整节，选区上方浮出「问 AI」「改译」，选的是原文时还有「查词」（整节只有「问 AI」，见下文「改译文」「对话」「词典」）；「结构图」只看结构图，右键菜单、点选目标等编辑都在这里（要在图上点选时自动切过来）。选的模式与排版下次打开仍保留。结构图与 `pnpm view` 生成的静态图用同一份脚本与样式，直接挂在中间区（不套 iframe），数据变了原地重画、滚动位置不变。右侧面板可收起，让结构图占满：顶栏右端的两栏图标（右栏涂满 = 面板展开）或 ⌘\；点「待复核」、右键菜单等要用到右侧面板时自动展开，收起状态下次打开仍保留。顶栏右端的月亮 / 太阳按钮切换黑夜模式（结构图跟着换配色），选过就一直沿用，没选过跟随系统。旁边的齿轮按钮打开设置面板：顶上是当前工作目录与「更换…」；结构图工具栏的选项（诗行、对应、中文、词法、英文、成分名、逻辑关系、句型 / 时态等开关，展开 / 收起详情、只看主句、展开分支）都放在这里，图上方不再列出。对照阅读与结构图各记各的滚动位置，来回切换不互相影响，打开别的章时都从头开始。
- **书卷菜单**：点顶栏「书名 章」打开，左边旧约 / 新约简称，右边所选书卷的章号，按工作目录里的数据着色（已译 / 已分析 / 未做，待复核数作角标）；左右两侧的 ‹ › 是本卷的上一章 / 下一章，三个按钮连成一组。点哪一章都直接打开，没分析过的章在结构图处提示，点「译读」开始。只译一小段（`徒 13:38-41`）时打开的就是那一段，按钮上写出范围。
- **编辑结构图**：右键词——在此切分子句、换行、设主语 / 谓语范围；右键框——与下一句合并、改挂（点母句里被修饰的词）、改为顶层、逻辑关系、复核通过。「子句」页改句型、状态、主线、alone、说明、seedDiff 与逻辑关系（点选关联的子句或一段）。
- **编辑诗行**：诗行视图里右键词——在这个词后分诗行（或取消）；右键成分块——与另一行的成分对应（再点另一行的成分，选词对类型；两行不在同一联时先合成一联）、删去对应；右键行——与下一行成联、联的语义标签、拆开这个联、从这一行起设诗节（再点诗节最后一行）。分行改了，同一节后面诗行的编号跟着挪，联与诗节一起更新（`core/poetry-edit.ts`）；保存走分析提交时同一套诗行校验，整章一个版本号作乐观锁。对应细到词、补偿成分、诗节小标题、修辞手法与长段交错，在「对话」里让模型改。
- **改译文**：「译文」页改一行译文（补词用 `[ ]`）、整句说明、补词说明、段落标题、用词对照，合并 / 拆分译文行，看这一行的改动记录。也可以在对照阅读里就地改译：选中原文的词（几个相邻的词也行）或译文的字，点「改译」写新译法（原文侧可顺带写用词说明），译文正文与用词对照一起改——原文侧按词级对齐找到它在译文里的那几个字换掉，几个词并成一条 `首-末` 对照；译文侧照选中的位置换，与它正好重合的对照跟着改。没有用词对照的词（冠词、连词等）、译法被隔开的（「受…苦」）、跨了补词边界的，提示改选译文文字或到「译文」页改；改动照常走提交校验，记为人工改动。
- **复核**：点结构图框头的「待复核」（或右键「复核…」）打开「复核」页，看这一句的原因；每句下面直接有说明输入框（可空）与「复核通过」按钮，点按钮或在输入框里回车即写入（同 `pnpm clause-review`）。
- **译本对照**：「对照」页按节列出各译本，来自私有扩展（ext.json 的 `comparison`，见下文「扩展 MCP」）；没配置时这一页为空。
- **词典**：点原文词（对照阅读、结构图都行）或有词级对照的中文（查它译的原文词，几个词合译时查第一个），「词典」页换成这个词（不自动切页签）；选中原文点「查词」则切过去，查选区的第一个词。上面是原形、音译、Strong、本处词形与词法；「UBS 语义」逐义项列出语义域、简义、释义、子域与核心域，新约带 LN 号；本处用的义项标「本处」（新约按 LN 号；旧约 UBS 词典与 Macula 的义项编号不是一套，看哪个义项的出处含本节，只有一个时才标），每个义项列前 10 节出处（别卷的加书卷简称，同一节出现几次只列一次），点了打开那一章、选中那一节。下面是 STEPBible 简明词典（折叠）。配置了扩展词典（ext.json 的 `lexicon`，见下文「扩展 MCP」）时，中间多一段「扩展词典」，分简义 / 释义 / 详细三档（选过的下次沿用），详细档每部词典点「展开全文」，在沙箱 iframe 里显示。
- **译读**：顶栏「结构图」右边的「译读」选范围与步骤（分析 → 翻译 → 结构图），各步模型从下拉里选（Hydrogen、Neon、Opus；界面上的模型名只留一个词，不带厂家、版本与思考级别，列表在 `apps/studio/web/src/models.ts`），默认选中 config.json 的 models；执行方式与 `pnpm passage` 相同（`packages/core/src/agent.ts`）。同一工作目录同时只跑一个任务。范围可以只写书名（整卷）；长的范围按段首分块（见下文“长篇与整卷”），「对话」页列出共几块、做完几块、正在做哪块，展开看每块各步的状态，完整记录里每步标出是哪一块；开始后只打开第一块所在的章。勾选「跳过已做完的段」（默认勾上）时，已分析、已翻译的块跳过，中断后再跑一次就是接着做；要重做已有的分析、译文就取消勾选。结构图跨章时每章写一张（`图示/<书名>/<书名><章>.html`），没有分析的章不画。
- **对话**：译读结束后在「对话」页接着说要怎么改（可针对选中的子句），模型（下拉选，默认 config.json 的 `models.chat`，没写时同 analyze）按 bible-analyze / bible-translate / bible-review 的规则通过 MCP 直接写入，结构图自动刷新；在对照阅读里选中文字点「问 AI」，引用显示在输入框上方（可去掉），模型拿到选中的文字（原文侧逐词带词法、简义）和所在各节的原文与现译，只回答、不改；每轮列出改动，可「撤销本轮」（之后又被改过则不覆盖）。会话存在工作目录 `.studio/sessions/`，重开应用可以继续。
- **完整记录**：译读、对话的每一轮实时显示此刻在做什么（调用哪个工具、等了几秒）和用量（输入 / 输出 token）；点「完整记录」在结构图位置打开这一轮发给模型的提示词、模型的文字与思考、每次工具调用的参数与结果（太长的先显示前一段）。agy 与 claude 都用 stream-json 输出；agy 把 MCP 工具包在 `call_mcp_tool` 里，显示时拆成真正的工具与参数；工具显示中文名（如“查词典”“提交译文”，悬停看原名；扩展的工具注明服务器），数组参数只写项数；对话输出里的工具行写成「动作：对象」：读 skill 文件只写文件名（「读 skill bible-analyze：SKILL.md」），agy 读工具定义写「查工具说明：取分析资料」，读存起来的长输出写「读工具输出：第 1–800 行」，只有一个参数的只写值（「取分析资料：尼希米记 1:1-11」），相邻、冒号前相同的几行合成一行；模型的文字与思考按简单 Markdown 显示（标题、列表、加粗、斜体、行内代码、代码块、引用）；agy 自带工具（如读文件）的结果只有摘要。记录存在 `.studio/sessions/<会话>/<轮>.json`。应用关闭时还在跑的轮次，下次打开标为「中断」（已写入的数据保留）。

所有保存都走 MCP 提交的同一套校验，带版本号：别处（模型、命令行、另一窗口）先改过时提示冲突并重新载入。人工改的译文在修改历史里记为 human。

## MCP 工具

| 工具 | 作用 |
|---|---|
| `get_passage` | 逐词数据（TSV）、词法说明 |
| `lookup_lexicon` | UBS 中文词典 + TBESH/TBESG |
| `build_analysis_briefing` / `submit_clause_analysis` | 子句切分 |
| `build_translation_briefing` / `submit_translation` | 翻译（按档位） |
| `upsert_glossary` / `consistency_report` | 术语表与用词统一报告 |
| `review_report` | 审校：复查已写入的译文，列出需要改译的范围与需要人工复核的子句 |
| `revision_report` | 修改历史：按原文义项汇总人工改过的译词，以及导入历史里的文本替换 |
| `replace_rendering` | 批量替换某个原文词的译法（默认预览，`apply` 才写入） |
| `update_style` / `update_term_preferences` / `upsert_rule` | 写入个人风格、术语偏好、项目规则 |

入参都用 `range`（如 `创 1:1-5`、`John 3`），schema 写得宽松，校验在工具内部进行：校验失败作为工具错误返回，模型能照着改。

## 存储

### 只读数据库 `data/bible.sqlite`

表结构见 [packages/core/src/db-schema.ts](packages/core/src/db-schema.ts)：

| 表 | 内容 |
|---|---|
| `token` | 主干词 |
| `variant_token` | 不进主干的异文词（只存不展示） |
| `token_macula` | 主干词与 Macula 词的映射 |
| `seed_clause` | Macula 子句种子 |
| `syntax_node` | Macula 短语树结点（角色、规则、类别），结构图分成分块、折行用 |
| `token_syntax` | 主干词挂在短语树的哪个结点上 |
| `lexicon` | 词典（UBS 中文词典另存逐义项的 JSON：LN 号、语义域、出处，供编辑器「词典」页用） |
| `morph_code` | 词法代码说明 |
| `build_report` | 构建记录：对不上的地方和所作的判断 |

### 工作目录

```
config.json                        数据库路径
glossary.json                      术语表 {strong, senseKey, lemma, zh, level: locked|preferred, note, scope}
rules.json                         分析/翻译规则 {id, task, pattern, resolution, examples}（手工维护，或由 bible-learn 写入）
style.md                           翻译档位与个人风格：Markdown，可带 frontmatter 选项（literalness: 1-5，clauseOrder: fluent|source，disputes: off|on）
terms.yaml                         术语偏好 [{lemma, strong?, senseKey?, zh, avoid?, note?}]，可写注释
morph-overrides.json               词法覆盖 [{token, morph, note}]（pnpm morph 维护）
<中文书名>/chNN/clause_entities.json  子句分析
<中文书名>/chNN/clauses.json          译文
图示/<中文书名>/                    结构图 HTML，每卷一个文件夹
<中文书名>/chNN/history.jsonl         译文修改历史 {bcv, sub, at, origin: ai|human|replace|import, before, after}
<中文书名>/chNN/alignment.json        词级对照（每行译文的切分：所译原文词、语法带出的字及来源），见“词级对照与词义统计”
```

`clause_entities.json`（`ClauseEntity`）与 `clauses.json`（`ClauseText`）的字段保持稳定，新功能只追加字段：

- 子句：`status`（accepted / ambiguous / needs-review）、`alternatives`（其他切法与依据）、`seedDiff`、`reviewReasons`（needs-review 时被推翻的 Macula 检查，校验写入）、`sources`、`note`
- 译文：`renderings`（每条可带 `at`：译词在本行译文中的位置，存盘时自动定位）、`alternatives`（其他译法 `{text, kind, basis}`）、`sources`、`literalness`（写入时的档位，旧数据没有，按 2 算）
- `formatted` 是 `TranslationSegment[]`（`{text, styleName?, note?}`）的 JSON 字符串。补出的词单独成段，`styleName: "added"`，`text` 不带括号，`note` 是补词的说明；主译的取舍理由在最后一个普通段的 note 上。模型提交时仍在 `text` 里写 `[ ]`、用 `supplied: [{text, note}]` 写补词说明，由系统拆成段；briefing、文本视图里再拼回 `[ ]`。`renderings` 的 `zh`、`at` 按不带括号的纯文本计算。HTML 视图和结构图里补词加点状下划线（不带括号），悬停可看补词说明。

  旧版本把 `[ ]` 直接写在正文里。转换成补词段（文字不变，对齐位置随之调整，不记修改历史）：

  ```bash
  pnpm migrate:segments --workdir ~/圣经翻译 [--dry-run]
  ```

  `review_report` 会在 `legacy` 里列出还没转换的节。

两个文件都有 `version` 字段，按节整体替换，写入是原子的（先写临时文件再 rename）。

## 用词统一

- **归并键**：`senseKey` = 扩展 Strong + Macula 义项（旧约 SDBH，新约 Louw-Nida）。扩展 Strong 已经区分同形词和专名个体。Macula 给一个词标了几个义项时取第一个（术语表里旧的多义项键照此归一）。
- **译法对照**：提交译文时，每个实词（名词、动词、形容词）都要给出 `renderings`。这些对照构成译法记忆，不另外落盘，扫描工作目录实时汇总。它们同时就是词级对齐：`zh` 在译文里出现不止一处、或落在别的译词里（「地」在「大地」里）时，存盘时按「给定的 `at` → 长词优先 → 词序」定到具体位置，结构图与对照阅读据此做原文与译文的双向加亮（见上文「原文与译文对照」）。
- **提交检查**：
  - 违反 `locked` 术语 → 拒绝该节。
  - 偏离 `preferred` 术语或既有主导译法、又没写 `note` → 拒绝该节，并列出既有译法（第 4、5 档只列出，不拒绝）。
  - 写了理由 → 放行。
- **用词审校**：`consistency_report` 列出一词多译和多词一译，供 `bible-consistency` skill 判定后写入术语表。报告里的 `lexical` 按词义统计（见下面「词级对照与词义统计」），一词多译、多词一译以它为准。
- **词级对照与词义统计**：结构图、对照阅读用的词级对照（见上文「原文与译文对照」）存在各章的 `alignment.json`，每行译文一行：`segments` 依次拼起来就是这一行的纯文本，每段的 `w` 是所译的原文词、`g` 是由哪些词的语法带出、`k` 是语法的来源；`inferred` 是没有 rendering、靠推断对上的词；`hash` 是译文、renderings 与这一行所译的词（子句切分）的指纹。读取时按指纹核对：对不上的行重算（译文不论从哪条路径改的都一样），对得上的照旧，所以推断规则改进后已存的结果不变，统计可以前后比较。`manual: true` 的行是人工改正过的，指纹对不上时不重算、标 `stale` 等人看。生成结构图（`pnpm view`、编辑器）时会核对并写回；`consistency_report` 是只读的，过期的行只在内存里重算。补生成与报告用命令：

  ```bash
  pnpm alignment 创世记 --workdir ~/圣经翻译             # 核对并补齐这卷各章的 alignment.json
  pnpm alignment 全部 --rebuild --workdir ~/圣经翻译      # 不是人工改正的行一律按现在的规则重算（规则改进后用，已存的统计会变）
  pnpm alignment 创世记 --report --workdir ~/圣经翻译     # 另写 <书名>/词义统计-<书名>.md（全部：词义统计.md）
  ```

  词义统计里每个原文词的译法只取它的词义字，复数「们」、完成体「了」、属格「的」等语法带出的字不算（「他们」与「他」算同一译法）。实词按 senseKey 列一词多译，按 Strong 号（不带字母后缀，同名的不同人物、同一个词的不同义项译成同一个字不算）列多词一译；虚词、代词、代词词尾按 Strong 号另列（大多靠推断对上，只作参考）；语法字按来源统计译成了哪些字（复数：们 923、些 36……）；几个词合译成同一段中文的只计数。现有三卷的报告：已译的词 36,151 个，对上词义 77%（其中靠推断 9,885），没对上的多是不译的冠词、宾格标记、连词。

## 审校

提交时的检查只在提交那一刻生效。之后术语表改了，或者重新做了子句分析，已写入的译文不会自动复查。`review_report` 会把已存的译文还原成提交格式，按当前数据重跑提交检查：

| 类别 | 含义 |
|---|---|
| `structure` | 子句分析在翻译之后改过，译文对不上：缺译子句、子句 id 变了、rendering 越界、实词缺 rendering、本节没有子句分析 |
| `dispute` | 开启争议时：子句后来标为 ambiguous，但译文还没有处理 |
| `glossary` | 违反当前术语表（`locked` 不符；`preferred` 不符且没写 note） |

报告给出两份清单：`retranslate` 把需要改译的节合并成连续范围（如 `创世记 1:3-5`），可以直接交给 bible-translate；`humanReview` 列出 needs-review 子句（开启争议时另有 ambiguous），交人工复核。`bible-review` skill 按这份报告逐段重译，最后再跑一次确认清零。`upsert_glossary` 返回时会提示跑审校；重新分析已有译文的节时，`submit_clause_analysis` 会在 `translatedVerses` 里提醒。

## 个人风格、术语偏好与修改历史

- **个人风格**（`style.md`）进入 analyze、translate briefing 和审校报告的 `style` 字段。它是偏好级：原文两种译法都成立时才采用，与当前档位的原则、术语表冲突时以原则为准（档位 `literalness` 本身不是偏好，必须遵守）；审校不会因为风格不符要求重译。frontmatter 的 `clauseOrder` 控制后置状语从句是合并前置（`fluent`，默认）还是保留原文语序（`source`）。
- **术语偏好**（`terms.yaml`）在 translate briefing 的 `terms[].preference` 里提示，只对还没有术语表条目的词生效；`consistency_report` 的 `preferenceConflicts` 列出与偏好不同的现有译法。要强制统一，把它写成术语表的 `preferred`。
- **修改历史**：每次写入译文，变化了的子句都把改前改后追加到该章的 `history.jsonl`，`origin` 区分 AI 提交（`ai`）、视图里的人工编辑（`human`）、批量替换（`replace`）和导入（`import`）。别处的修改历史可以导入：

  ```bash
  pnpm revisions import 历史.jsonl --workdir ~/圣经翻译
  # 每行 {"ref": "撒上 5:8", "before": "改前文本", "after": "改后文本"}，也可以用 bcv、sub、time
  ```

  `revision_report` 对工具写入的历史按原文义项列出“从 A 改成 B”，对导入的纯文本历史按字符 diff 归并替换片段；`bible-learn` skill 据此分类，经用户确认后写入 terms.yaml、style.md、rules.json。
- **批量替换**：`replace_rendering` 按 strong 或 senseKey 把某个译法换成另一个，同时改写译文文本与对齐位置；默认只预览。

## 争议处理

解经争议**默认不处理**，省 token：briefing 不带歧义线索，模型不标 `ambiguous`、不列争议读法，提交和审校也不查。需要时有两种开法：

- 单次：在请求里说要标出争议（如“翻译 约 1:1-5，带争议”），skill 会给 briefing、提交和审校都传 `disputes: true`；`pnpm passage` 用 `--disputes`。
- 持久：在 `style.md` 的 frontmatter 写 `disputes: on`。

开启后，争议尽量标出，主译之外并列其他译法，各自写依据（规则见 [prompts/disputes.md](prompts/disputes.md)）：

- **系统已知的争议**：子句分析里标为 `ambiguous` 的结构争议，必须给出其他译法，并在 note 里写明主译为什么这样取舍。
- **不列经文异文**：新约只按校勘本正文（UBS5 / NA28），旧约只按列宁格勒抄本、按读型读；briefing 不给异文，模型也不因别的抄本、版本的读法给 `textual` 类的其他译法。数据库仍存着异文（`variant_token`、词的 `variant_note`），只是不展示。
- **其他争议由模型主动标出**，分为断句、句法、词义几类，规则文档里给了常见例子。
- **主语检查**：以 Macula 句法树的主语标注为证据，漏标主语、把表语当成主语、把主语切到别的子句里，都会被拒绝。模型可以写理由推翻 Macula 的判断，但该子句会被标为 `needs-review`，交人工复核（`pnpm clause-review`，见上文）。
- **视图**：结构图点开子句，在“分析与翻译记录”里列出其他译法、各自的依据和主译的取舍理由。

## 扩展 MCP

skill 不依赖任何私有数据。私有扩展用 `install.sh --ext <ext.json>` 安装（不传时自动读取 `~/.config/bibleskill/ext.json`），格式同 `.mcp.json`。每个扩展分到隔离目录 `<workdir>/.ext/<名字>/`，配置里的 `${EXT_DIR}` 会替换成这个目录：如果扩展自带写工作文件的工具，就让它写到这里。

新约断句以 UBS5/NA28 为准。ext.json 里可以用顶层字段 `"criticalText"` 声明哪些扩展工具能取校勘本原文：一个 `{"server", "tool", "args", "source"}`，或按优先级排的数组（如 `[{…, "source": "UBS5"}, {…, "source": "NA28"}]`，没写 `source` 的当作 NA28）。工具按 `{range: "<书名> <章>", ...args}` 调用，返回 `bcv,经文` 的 CSV（NA 节号）。没有扩展的用户不受影响：数据库照 TAGNT，模型按自己对 UBS5/NA28 断句的了解判断。

有校勘本原文时，数据库的新约正文按它挑词。TAGNT 版本列里的“NA28”并不总是 NA28：马可福音、使徒行传等卷跟的是 ECM（徒 9:8 οὐδένα、可 1:2 ἐγώ），NA28 单括号里的词也常不算（徒 9:12 [ἐν ὁράματι]）；UBS5 与 NA28 也偶有不同（徒 8:31 UBS5 作 ὁδηγήσει）。先用 `node scripts/fetch-critical-text.mjs` 逐章取原文，每个来源存一个文件 `data/critical-text-<来源>.json`（受版权保护，已在 .gitignore 里，只留在本机；也可以自备同格式的文件：`{"source": "UBS5", "verses": {"<bcv>": "<一节经文>"}}`，旧的 `{"<bcv>": …}` 当作 NA28），再在 `pnpm data:build` 后面加 `--critical-text`（可给多次，如 `--critical-text data/critical-text-ubs5.json --critical-text data/critical-text-na28.json`）。构建时逐节取优先的一份（UBS5 先于 NA28），拿它对 TAGNT 的词行（本行读法或异文列里的读法），改挑对得上的行进主干；原文本身不写进数据库。本节有词对不上，或者校勘本把八个版本都有的词算在邻节（分节不同）时，这一节照 TAGNT。改了哪些节记在 `build_report`（`nt-critical-text`、`nt-critical-unmatched`）。

同一份原文还用来定新约的标点（`critical-punctuation.ts`）：逐节与主干词对齐，词后标点改成校勘本的（约 5,300 个词与 THGNT 不同）；校勘符号只跳过，不记。直接引语的开头按两种本子各自的写法标出：NA28 不用引号、引语开头也不大写，而是在说话动词后加上点 `·`；UBS5 在说话动词后用逗号、引语首词大写（εἶπεν, Ἆρά γε …），`ὅτι` 引出的直接引语也大写。briefing 原文里写成词前的 `“`。这样模型不用再取原文自己核对，briefing 也不再提示它去取。扩展里用不到的工具（写入、校验、扩展自己的工作流）可以列在 `"hideTools": {"<服务器>": [工具名…]}` 里，不放进模型上下文，省 token：agy 写成 `disabledTools`，Gemini 写成 `excludeTools`，`pnpm passage` 调 Claude Code 时转成 `--disallowedTools`。`--no-ext` 可以跳过自动读取扩展配置。

结构图编辑器的「对照」页用顶层字段 `"comparison": {"server", "calls": [{"tool", "args", "testament"?}…], "order"?}` 声明按节取各译本的扩展工具：每次调用的参数补上 `{bcv}`，几次调用并行、先到先显示（如按来源拆开，快的先出来）；`testament` 为 `ot` / `nt` 时只在旧约 / 新约调用。可选 `"order": [版本码…]` 定各译本的先后：列出的按此顺序排在前面，没列出的按调用先后排在后面（不受哪次调用先到影响）。工具返回 JSON `{ reference?, entries: [{ version, label, text, footnotes?, mappingNote?, error? }] }`。本仓库不含任何译本或来源，译文只在界面上显示，不写入工作文件。

「词典」页用顶层字段 `"lexicon": {"server", "tool", "args"?}` 声明按词查学术词典的扩展工具。参数是 `{...args, wordId, detail, sources: []}`：`wordId` 是这个词的 Macula 词 id（旧约 Macula 编号，新约 Nestle1904 编号；扩展用别的编号时在 `args` 里说明，由扩展自己换算），`detail` 为 `gloss`（每部一行简义）、`definition`（另附一段释义）或 `full`（整篇词条，同时给 `resource` 指定一部）。返回 JSON，词典列表放在 `lexicons` 字段（或以 `Lexicons` 结尾的同类字段）：`gloss` / `definition` 时是 `[{ resource, title, glosses, definition? }]`，`full` 时是 `{ resource, title, html }`；不可用时给 `{ available: false, reason }`，找不到词时给 `{ found: false, reason }`。同一部词典有简体中文版（代号多 `-zh-hans` 后缀）时，界面上不再列英文版。词典内容只在界面上显示，不写入工作文件。

如果环境里有其他 MCP 工具提供学术词典、注释书、交叉引用、引语层级、语法书检索等能力，skill 会用它们辅助判断，并在 `sources` 中记为 `ext:<能力>`。工作文件里只写结论，不写入受版权保护的原文。

## 分段与小标题

译文的段落与小标题记在段首子句的 `paraTitle` 上（`null` 不是段首，`"[]"` 是段首但没有小标题），段首可以在一节中间。结构图的页首原文与译文按段落排，带小标题；结构图里段首子句的方框上方也显示小标题。

构建时加 `--paragraphs <文件>`，文件里有的书卷就按它定段首，如新约用 UBS5、旧约用 ESV；`--paragraphs` 可以给多个，新旧约各一个文件。文件受版权保护的话只留在本机（`data/paragraphs*.json` 已在 .gitignore 里），需自备，格式：

```json
{ "source": "UBS5",
  "breaks": [
    { "book": 44, "chapter": 8, "verse": 1, "letters": 0 },
    { "book": 44, "chapter": 8, "verse": 1, "letters": 36, "heading": "Saul Persecutes the Church" } ] }
```

`book` 是新教 66 卷序号，`chapter`、`verse` 用原文节号（旧约按 BHS，如英文创 31:55 写作 32:1）；`letters` 是本节在分段处之前的字母数（NFD 分解后只数字母，不计重音、标点、空格），`0` 即节首；`heading` 是段前的小标题，没有就省略。构建时按字母数落到主干词上（旧约要落在词的首个语素上），对不上的记进 `build_report`（`paragraph-unmatched`）。

有分段数据时：

- 长篇译读（应用的「译读」、`pnpm passage`）按它分块，见“长篇与整卷”。
- 分析 briefing 的 `paragraphStarts` 列出节中的段首词，段首词必须开新子句，否则该节被退回。
- 翻译 briefing 里段首子句带 `paragraph`（含英文小标题）。模型把小标题译成中文写进 `paraTitle`，专名、术语照本段译文；段首由系统设定，模型不能增删。
- 审校列出分段、小标题与数据不符的节，以及段首词落在子句中间、需要重做分析的节。

给了 UXLC（`--uxlc`）时，分段文件里没有的旧约书卷按抄本的段落标记分段：开放段 פ、封闭段 ס（节中的也算），没有小标题。

没有分段数据（文件里没有这卷书，或构建时没给 `--paragraphs`、`--uxlc`）时，`paraTitle` 照旧可选，由模型在自然段开头给出。两种情况都要求：段首前一子句的译文以句末标点收住，段首不并进前一子句。

## 常见问题

**BibleSkill 是什么？**
一个开源的圣经原文中文翻译工作流。它让 AI 模型按“子句分析 → 逐子句翻译 → 用词统一 → 审校”的步骤，把希伯来文旧约和希腊文新约译成中文，每一步的结果都写进工作目录，可以人工复核和修改。

**用的是什么原文底本？**
新约以 UBS5/NA28 为准（默认取 STEPBible TAGNT 中 NA28 的词，有 UBS5 或 NA28 原文时按它挑），旧约用列宁格勒抄本（给了 UXLC 时以它为准，否则用 TAHOT 的 L；都按读型 Qere 读）。异文另存，不展示，也不作为争议列出。详见“主干选择”。

**支持哪些 AI 模型和工具？**
同一份 skill 可在 Claude Code、Gemini CLI、agy（Google Antigravity CLI）和 Codex 中使用，因此可以选用 Claude、Gemini、GPT 等模型；子句分析和翻译还可以分别交给不同的模型。

**是不是照抄和合本或其他现成译本？**
不是。原则是依据原文翻译、不照搬其他译本；节号沿用英文（NRSV）体系，与和合本基本一致，只为方便对照。

**直译还是意译？**
可以选。档位分 5 级：逐字、直译、平衡、意义对等、意译，默认直译。一个工作目录用一个档位。

**原文数据从哪里来，能否商用？**
只用开放许可的数据：STEPBible-Data 与 Macula 为 CC BY 4.0，UBS 中文词典为 CC BY-SA 4.0。数据库在本地构建，不随仓库分发；使用时请保留 [NOTICE.md](NOTICE.md) 中的署名。代码为 MIT 许可。

**需要联网或付费数据吗？**
MCP server 和数据库都在本地运行，不依赖任何私有或付费数据。翻译时调用的模型取决于你使用的 CLI。

## 开发

```bash
pnpm build && pnpm test        # 单元测试（校验器、档位、补词分段、审校、迁移、引用解析、句型换算、对齐定位、结构图）
pnpm verify:passage            # 用真实 MCP client 在临时目录走一遍完整流程
```

| 包 | 职责 |
|---|---|
| `packages/core` | 经文引用、词 id、schema、工作文件存储、数据库读取、结构图编辑操作（`edit-ops.ts`）、调模型（`agent.ts`，`pnpm passage` 与编辑器共用） |
| `packages/data-build` | 开放数据 → sqlite |
| `packages/diagram` | 结构图页面：`src/assets/` 样式（限定在 `.bs-diagram` 里，构建时压平嵌套）与页面模板，`src/client/` 页面脚本（构建时用 esbuild 打包成一个 diagram.js；`mount.ts` 也以 `@bs/diagram/client` 供编辑器直接挂图） |
| `packages/mcp-server` | MCP 工具与提交校验；编辑器的人工保存（`edit.ts`）、调扩展 MCP 工具（`ext-client.ts`） |
| `packages/viewer` | 命令行：生成结构图（`--diagram`）、导入修改历史、迁移译文分段、词级对照补生成与词义统计（`pnpm alignment`） |
| `apps/studio` | 结构图编辑器：`server/` Node 服务（接口、译读与对话的排队执行、会话与撤销、译本对照与词典的扩展调用），`web/` 前端（`src/panels/` 是右侧各页），`src-tauri/` macOS 外壳 |
| `skills/`、`prompts/` | skill 与规则文档（安装时把 prompts 复制进各 skill 的 `references/`） |

## 二期

- 新约引用旧约的译法对照
