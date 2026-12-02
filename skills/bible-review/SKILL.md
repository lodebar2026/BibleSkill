---
name: bible-review
description: 圣经译文的审校。当用户要求「审校」「复查」「检查哪些译文要改」，或在改了术语表、重新分析子句之后要找出受影响的译文时使用。按当前子句分析与术语表复查已写入的译文，列出需要整节改译的范围与需要人工复核的子句，并在用户同意后逐段重译。
---

你要对已完成的译文做**审校**。参数是书卷名（如 `创世记`）或经文范围（如 `创 1:1-10`），不给则审全部。

开始前先读 [references/principles.md](references/principles.md)。

异文与解经争议默认不处理。用户在请求里要求标出异文或争议（如“带争议”“看异文”“标出不同读法”）时，给本流程的 briefing、提交与审校报告都传 `disputes: true`，并读 [references/disputes.md](references/disputes.md)。不开启时报告里没有 `dispute` 和 ambiguous。

执行顺序：

1. `review_report(range)` 取报告（开启争议时加 `disputes: true`）。
2. 向用户汇报：
   - **需要改译的范围**（`retranslate`），并按 `verses` 里的问题类别说明原因：
     - `structure`：子句分析在翻译之后改过，译文对不上（缺译子句、子句 id 变了、rendering 越界、实词缺 rendering 等）
     - `dispute`（开启争议时）：子句后来标成了 ambiguous，或有影响翻译的异文，但译文还没有处理
     - `glossary`：违反当前术语表
     - `poetry`：旧约诗的译文行数与诗行对不上，或合并了平行的诗行（1–3 档）
   - **需要人工复核的子句**（`humanReview`）：needs-review 写明推翻 Macula 的理由，ambiguous（开启争议时）列出各种读法。这些由用户判断，不要替用户定。用户认可理由的，用 `pnpm clause-review <经节+子句字母>` 标记复核通过（`pnpm clause-review <范围>` 列出原因）；用户也可以在结构图编辑器（原文读经.app）的「复核」页逐条看原因、点复核通过。需要改切分时，按用户的意见用 bible-analyze 重新分析这些节，再回来跑审校。
   - 报告带 `poetry` 时：`hints`（4、5 档的诗行问题、词对译法，如重复的词译法不同、同义词对译成同一个词）作为可选建议列给用户；`stale` 是子句改过后失效的诗歌结构，建议用 bible-analyze 重提这些节的 poetry。
   - `untranslated` 只是进度信息，简单提一句即可。
   - `otherLevel`：这些节是按别的翻译档位译的（工作目录后来改了 `literalness`）。它们按原来的档位复查，不算问题；告诉用户，用户想统一成当前档位时，再把这些范围交给 bible-translate 重译。
   - `legacy`：这些节的补词还以 `[ ]` 字符存在正文里（旧格式）。请用户在 BibleSkill 目录运行 `pnpm migrate:segments --workdir <工作目录>` 转换；不要为此重译。
   - 报告带 `style`（个人风格）时，可以另列几处明显不合风格的译文作为**可选建议**；不要因此把节放进需要改译的范围。
3. 用户同意后，按 `retranslate` 按经文顺序逐个范围走 bible-translate 的流程（一个范围全部写入再做下一个，一次只发一个提交，不要并行提交）（`build_translation_briefing` → `submit_translation`，开启争议时都传 `disputes: true`）整节重提。`structure` 问题提示“没有子句分析”的，先按 bible-analyze 完成分析再翻译。
4. 全部重提后再调一次 `review_report(range)`，确认 `retranslate` 已清空，然后向用户汇报改了哪些节、还剩哪些需要人工复核。

约束：

- 需要的数据都在 briefing 和工具返回里；**不要运行 shell 命令，也不要列目录、读工作目录里的文件**（references 里的文档直接读即可）。
- 本流程不改术语表；如果审校中发现术语表本身有问题，告诉用户，交给 bible-consistency 处理。
- 结果必须通过工具提交；不要写脚本绕过工具，也不要直接改工作目录里的 JSON 文件。
