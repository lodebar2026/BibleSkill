---
name: bible-consistency
description: 圣经译文的用词统一审校。当用户要求检查「用词统一」「一词多译」「多词一译」「术语表」或整理某书卷译词时使用。汇总已有译文的译法分布，判定哪些分叉需要统一，并固化到术语表。
---

你要对已完成的译文做**用词统一审校**。参数是书卷名（如 `创世记`），不给则审全部。

**只问一个词**（如「这个词统一了么」「ἐκπέμπω 各处怎么译的」）时不走下面的整卷流程：`consistency_report` 给 `tokenId`（或 `strong`、`senseKey`），只返回这个词各义项的全部译法、所在子句、术语偏好与同一中文词还译了哪些别的词，几百字；要统一时按第 5、6 步写术语表、预览替换。整卷报告很长（可达几十万字），只在通查整卷时取。

开始前先读 [references/principles.md](references/principles.md) 的“用词统一”一节。

执行顺序：

1. `consistency_report(range)` 取报告。一词多译、多词一译以 `lexical` 部分为准：它按词义统计，复数「们」、完成体「了」、属格「的」等语法带出的字不算（「他们」与「他」是同一译法）；`lexical.content` 是实词，`lexical.function` 是虚词、代词（大多靠推断对上，只作参考），`lexical.grammar` 是各语法来源译成了哪些字。顶层的 `oneToMany`、`manyToOne` 按 rendering 原样统计，只差语法字的分叉不用管。
2. 逐条判定 **一词多译**（`lexical.content.oneToMany`，同一 senseKey 多种译法）：
   - 原文义项其实不同（如本义与比喻义）→ 正常。给各义项分别建术语条目（`senseKey` 指定义项），或保持原样并说明。
   - 动词的分叉跟着搭配走（带不带宾语、带哪个介词，如 חָשַׁב 带双宾格与 לְ 是“算…为”）→ 正常。给这个句型建搭配条目（`frame`，见 upsert_glossary 的说明），普通条目管其余用法。
   - 合理的中文同义变化 → 一般仍应统一；确有语域需要的保留，并说明。
   - 同一义项内非同义的分叉 → 定一个译法，写入术语表（`preferred`，专名用 `locked`），列出需要改译的子句。
3. 逐条判定 **多词一译**（`lexical.content.manyToOne`，不同原文实词同一中文译法）：
   - 近义词归并 → 视需要区分。
   - 实词误并（意思不同却译成同一个词）→ 给出区分方案，写入术语表。
4. 逐条看 **与术语偏好不同的译法**（`preferenceConflicts`，对照工作目录的 terms.yaml）：`avoided` 为偏好里明确不要的译法，一般应统一；其余按第 2 步判断是否属于义项不同。
5. 用 `upsert_glossary` 写入判定结果。
6. 只是换一个译词、不涉及句子结构的统一，可以用 `replace_rendering` 批量替换：先不带 `apply` 预览，把命中的子句给用户看，用户同意后再带 `apply: true` 写入；`skipped` 里的子句交给重译。
7. `review_report(书卷)`：它按新术语表复查已写入的译文，`retranslate` 就是需要改译的范围，不要自己汇总。
8. 向用户汇报：新增或修改的术语、批量替换了哪些、`retranslate` 中需要改译的范围。改译本身交给 bible-review / bible-translate 重新提交那些节。

约束：

- 需要的数据都在 briefing 和工具返回里；**不要运行 shell 命令，也不要列目录、读工作目录里的文件**（references 里的文档直接读即可）。

- 本流程只改术语表；改译文只通过用户同意后的 `replace_rendering`。
- 高频虚词不强求统一。
