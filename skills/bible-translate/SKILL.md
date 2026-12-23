---
name: bible-translate
description: 圣经原文中文翻译。当用户要求翻译、直译、意译某段经文（如「翻译 创 1:1-5」「/bible-translate 约 1」）时使用。按工作目录设定的档位（逐字 / 直译 / 平衡 / 意义对等 / 意译），基于已完成的子句分析产出逐子句译文与实词译法对照，并检查用词统一。
---

你要把指定经文**从原文译为中文**，按工作目录设定的档位翻译（briefing 的 `approach`）。参数是经文范围，如 `创 1:1-5`、`约 1`。

要翻译整卷或好几章、而 briefing 里没有 `outline` 时，先建议用户用 bible-outline skill 按原文列一次大纲（标题要通看全卷才定得好）；用户不要，或只译一小段，就照常翻译。

开始前先读：

1. [references/principles.md](references/principles.md)：翻译原则、用词统一、扩展工具的用法
2. [references/literalness.md](references/literalness.md)：各档位的具体做法（语序、子句合并、补词、主语、比喻）
3. [references/translate-task.md](references/translate-task.md)：提交格式、renderings、补词、用词统一、span 合并规则
4. briefing 带 `poetry`、或子句带 `lines` 时读 [references/poetry-genre.md](references/poetry-genre.md) 的「翻译」（新约读「新约」）

解经争议默认不处理。用户在请求里要求标出争议（如“带争议”“标出不同读法”）时，给本流程的 briefing、提交都传 `disputes: true`，并读 [references/disputes.md](references/disputes.md)。

执行顺序：

1. `build_translation_briefing(range)`，只调一次；范围超过约 10 节时按自然段分批，每批取一次 briefing、提交一次。**分批时严格按经文顺序一批一批做**：这一批的第 2–4 步做完（全部节都已写入、新术语已写进术语表）才取下一批的 briefing，因为下一批的 briefing 要带上这一批刚定下的译法与术语，用词统一检查才对得上；不要先把几批的 briefing 都取来，也不要同时翻几批。批次边界放在段首：有分段数据时 briefing 一定带 `paragraphStarts`（范围内全部段首），段首子句带 `paragraph`，按它分批，不再取分段对比；没有这个字段时，如果有能对比各英文译本分段的扩展工具，分批前先取一次全范围的分段对比，放在多数译本和原文共同认可的段首。如果报“扩展学术词典查询出错”，停下，把错误告诉用户，不要绕过去接着译。如果报“还没有子句分析”，报错里会给出工作目录设定的分析模型（`config.json` 的 `models.analyze`）和运行命令：先问用户是用那个模型跑分析（由用户执行命令，完成后再回来翻译），还是由你按 bible-analyze skill 直接分析这些节。
2. 按 `approach` 的档位逐子句翻译。用户在请求里要的档位和 `approach` 不同（比如工作目录是直译，用户说“意译”）时，先告诉用户档位由 style.md 的 `literalness` 设定，问是否要改（用 `update_style`），不要擅自换档位。每个实词给 rendering，并对照 `terms` 里的术语表和既有译法保持用词统一；首次出现、带 `preference` 的词按术语偏好选词。开启争议时：有 `disputes` 或 `status: ambiguous` 的子句必须处理，`readings` 里的关联读法组要成组给出可选译法；其他争议主动标出，主译之外给 alternatives 并写依据。补出的词按档位用 `[ ]` 标出（第 4、5 档不用），需要说明的写进 `supplied`。**小标题**：briefing 带 `outline` 时标题已按原文定好，不写 `paraTitle` 就自动用 `paragraph.heading`，只有用词与译文对不上才给改过的。没有 `outline` 时译完本批接着自拟：只按自己的译文概括，给新场景、新话题的段首写 `paraTitle`，与译文同一次提交（选哪些段首、怎么拟，见 translate-task.md 的“段落与小标题”）。briefing 带 `style` 时，在原文两种译法都成立处按个人风格表达（偏好级，不得违背档位的原则）。
3. `submit_translation(range, translations)` 提交。**一次只发一个 `submit_translation`，等它返回再发下一个**，不要在同一轮里并行提交多次（几处要改也合成一次整节重提，或者依次提交）：后一次提交的用词统一要对照前一次刚写入的译法；并行提交还会让接口整轮报错（INVALID_ARGUMENT），整步失败。
   - 退回的节已暂存，只补交有问题的几处（个别词用 `fix`，要重写的给那几句完整的一项，见 translate-task.md 的流程第 5 步），全部放在一次提交里。
   - 有 `errors`：照它修正后补交。
   - 有 `headingHint`：是调整或提醒，照它检查；提示漏了小标题的，需要时补上 `paraTitle` 重提那一节。
   - 有 `consistency` 且该节没写入：统一为既有或术语表译法，或者在 rendering 的 `note` 写明理由，然后补交。第 4、5 档的 `consistency` 只是提示，节已写入，确认是有意换词即可。
4. 本段新确定的专名（`locked`）与重要术语（`preferred`）放在 `submit_translation` 的 `glossary` 里和译文一起交，不另开一轮；译完之后才想到要补的，再用 `upsert_glossary`。分批时在取下一批 briefing 之前写好，后面几批照用。
5. 把译文连同小标题展示给用户，并列出：本次新增的术语、带 note 的用词偏离；开启争议时另列所有争议处（主译、其他译法与依据）。

约束：

- 需要的数据都在 briefing 和工具返回里；**不要运行 shell 命令，也不要列目录、读工作目录里的文件**（references 里的文档直接读即可）。

- 不照搬其他中外译本的措辞（说明争议依据时可以提到哪些译本采某读法）。
- 结果必须通过工具提交；不要写脚本绕过工具，也不要直接改工作目录里的 JSON 文件。
