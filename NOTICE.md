# 数据署名

本项目代码以 MIT 许可发布（见 LICENSE）。以下数据另有各自的许可。

本项目的代码不包含圣经数据；`pnpm data:build` 从下列开放数据在本地构建数据库。使用或分发由此产生的数据或译文时，请保留以下署名。

- **STEPBible-Data**，由 Tyndale House Cambridge 创建，现由 [STEP Bible](https://www.STEPBible.org) 维护，CC BY 4.0。
  使用了 TAHOT、TAGNT、TBESH、TBESG、TEHMC、TEGMC，以及专名表 TIPNR（「背景」面板的公开数据：人物、地点、亲属、出处）。TIPNR 的地点坐标来自 [OpenBible.info](https://www.openbible.info/geo/)（CC BY 4.0）。STEPBible 许可要求记录对数据的改动：本项目对原始数据的取舍与改编见 `packages/data-build/src/` 与构建产物中的 `build_report` 表，包括主干文本的选取、合并节的词号续编、语素拆分、与 Macula 的对齐。
- **Macula Hebrew / Macula Greek**，© Clear Bible / Biblica，CC BY 4.0。
- **UXLC**（Unicode/XML Leningrad Codex），Tanach.us Inc.。经文可不受限制地查看与复制；按其要求注明出处：Unicode/XML Leningrad Codex: UXLC, Tanach.us Inc., West Redding, CT, USA。构建时给 `--uxlc` 才使用，旧约词形以它为准，与 TAHOT 辅音不同处的取舍见 `packages/data-build/src/uxlc-reviewed.ts`。
- **UBS Dictionary of Biblical Hebrew / UBS Greek New Testament Dictionary**（简体中文版），© United Bible Societies，CC BY-SA 4.0。
  由 UBS 词典衍生的数据须以相同许可（CC BY-SA 4.0）分发。
- **Natural Earth**（naturalearthdata.com），公有领域。「背景」地图的底图 `apps/studio/web/assets/`（陆地、湖泊、河流与晕渲地形）由 `scripts/build-basemap.mjs` 从其 10m 数据裁切、抽稀生成。
- **SBL BibLit** 字体，© Society of Biblical Literature。仓库里不带字体文件；`pnpm site build` 把用户自己的原始 TTF 原样复制进网站，并从字体文件取出许可全文放在旁边。限非商业使用。

用 `pnpm site` 生成的网站自带「关于」页与 `lexicon/` 下的许可文件，列出上述署名；词典数据单独存放，UBS 部分保持 CC BY-SA 4.0。公开库的新约主干另按 `packages/site/data/nt-readings.json` 收进几个 TAGNT 归为异文的词，记在 `build_report`。
