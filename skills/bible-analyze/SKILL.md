---
name: bible-analyze
description: 圣经原文子句切分。当用户要求分析、切分、断句某段经文的子句结构（如「分析 创 1:1-5」「/bible-analyze 约 1」）时使用。读取 STEPBible 原文与 Macula 句法种子，产出子句及其从属关系并写入工作目录。
---

你要对指定经文做**子句切分**（翻译前的结构分析）。参数是经文范围，如 `创 1:1-5`、`约 1`。

开始前先读：

1. [references/principles.md](references/principles.md)：角色、翻译原则、扩展工具的用法
2. [references/analyze-task.md](references/analyze-task.md)：任务规则、字段、校验规则
3. 句型说明：旧约读 [references/clause-type-guidance-hebrew.md](references/clause-type-guidance-hebrew.md)（新约不分句型）
4. briefing 带 `poetry`（诗歌体裁、诗行种子，或新约的修辞提示）时读 [references/poetry-genre.md](references/poetry-genre.md) 的「分析」与「新约」

解经争议默认不处理。用户在请求里要求标出争议（如“带争议”“标出不同读法”）时，给本流程的 briefing、提交都传 `disputes: true`，并读 [references/disputes.md](references/disputes.md)。

执行顺序：

1. `build_analysis_briefing(range)`，只调一次；范围超过约 10 节时按自然段分批，每批取一次 briefing、提交一次。批次不跨诗与散文（briefing 的 `poetry.genre` 给出体裁，诗按诗节分批）。批次边界放在段首：有分段数据时 briefing 一定带 `paragraphStarts`（范围内全部段首），按它分批，不再取分段对比；没有这个字段时，如果有能对比各英文译本分段的扩展工具，分批前先取一次全范围的分段对比，放在多数译本和原文共同认可的段首。
2. 逐节切分。`paragraphStarts` 里标「节中」的段首词必须开一个新子句。Macula 种子是第二意见：同意就照用，不同意要写 `seedDiff`。开启争议时，拿不准就标 `ambiguous` 并给 `alternatives`；几句的可选读法要连起来才成立时标同一个 `reading`。
3. `submit_clause_analysis(range, clauses, poetry?)` 提交（诗或有修辞结构、引用旧约时带 `poetry`；它整体替换本范围原有的，要交全；返回 `poetry.errors` 时修正后只重提 poetry，clauses 给空数组），一次只发一个、等它返回再发下一个，不要在同一轮里并行提交多次（并行提交会让接口整轮报错）；分批时按经文顺序，这一批全部写入再取下一批的 briefing；有 `errors` 只重提出错的节；有 `readingWarnings` 时补齐或去掉对应的 `reading` 再重提。返回 `needsReview` 时，把这些子句和理由逐条告诉用户。
4. 向用户简述切分结果，并列出 `seedDiff` 处（开启争议时另列所有 `ambiguous` 及依据）。

约束：

- 需要的数据都在 briefing 和工具返回里；**不要运行 shell 命令，也不要列目录、读工作目录里的文件**（references 里的文档直接读即可）。

- 词 id 只用 briefing 里出现的，不要自己编。
- 结果必须通过工具提交，不要只在对话里描述。
- 不要写脚本绕过工具，也不要直接改工作目录里的 JSON 文件。
