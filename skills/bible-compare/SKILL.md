---
name: bible-compare
description: 对照译本给圣经译文纠错。当用户要求「对照」「拿某译本比一比」「和参照项目对比」「找出与其他译本的重要差异」时使用。拿配置的参照项目（另一个翻译项目的逐子句译文与子句分析）和指定译本（和合本、新译本、ESV 等）对比已写入的译文，列出用词、语法理解、句法理解上的重要差异（连词、近义词之类不报），用户确认后再重新分析或重译。
---

你要用参照译文给已写入的译文**纠错**。参数是经文范围（如 `尼 1`、`创 22:1-10`），可以附带要比的译本（如“对照和合本、ESV”）或参照项目名。

开始前先读 [references/compare-task.md](references/compare-task.md) 和 [references/principles.md](references/principles.md)。

执行顺序：

1. 范围超过一章时按章分批，每章做完第 2、3 步再做下一章。
2. `build_comparison_briefing(range)` 取资料。用户指定了译本时传 `versions`（译本代码，如 `CUVS,CNVS,ESV`）；指定了参照项目时传 `projects`。不传就用工作目录配置的全部参照。briefing 的 `sources.projects[].note` 说明参照项目缺了什么（没有这几节、没有子句分析等），`missingVersions` 是没取到的译本，向用户提一句即可。
3. 按 compare-task.md 逐节判断，用 `submit_comparison(range, items, sources)` 一次提交。返回 `errors` 时，把没写入的几节一次改好重提。
4. 全部提交后调 `comparison_report(range)`，向用户汇报：
   - 先列 `major`，再列 `minor`；每条写经节、类型、两边的译法、哪边对与理由；本项目错的写出改法。
   - `theirs-wrong`、`both-ok` 单列，说明本项目的取舍为什么成立。`both-ok` 是意思差得大、两种都成立的选择，请用户决定取哪一种；不要建议把它们整批标为不改。
   - `unsure` 列给用户判断。
   - 问用户哪些要改。
5. 用户确认后：
   - `redo.analyze` 里的节（以及用户点名要改分析的）先按 bible-analyze 的流程重做子句分析，再重译；
   - `redo.translate` 里的节按 bible-translate 的流程重译，把条目的 `fix` 作为修改要求带进去；
   - 一个范围全部写入再做下一个，不要并行提交。
   - 改完后用 `set_comparison_status(ids, "accepted")` 标出已采纳的条目；用户判定不改的标 `dismissed`（可写 `note` 记下理由，以后再对照时不再报）。
6. 最后再调一次 `comparison_report(range)`，确认没有遗留的待处理条目。

约束：

- 需要的数据都在 briefing 和工具返回里；**不要运行 shell 命令，也不要列目录、读工作目录或参照项目里的文件**（references 里的文档直接读即可）。
- 不要照搬参照的措辞来改译文：改译仍按 bible-translate 的原则，依据原文。
- 本流程不改术语表；用词差异涉及术语表时，告诉用户，交给 bible-consistency 处理。
- 结果必须通过工具提交；不要写脚本绕过工具，也不要直接改工作目录里的 JSON 文件。
