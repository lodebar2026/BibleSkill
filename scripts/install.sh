#!/usr/bin/env bash
# 把 BibleSkill 的 skills 与 MCP 配置安装到一个翻译工作目录。
#
#   ./scripts/install.sh /path/to/workdir [--data /path/to/bible.sqlite] [--ext /path/to/ext.json | --no-ext]
#                        [--style /path/to/style.md] [--terms /path/to/terms.yaml]
#                        [--analyze-model <spec>] [--translate-model <spec>] [--no-app]
#
# --ext：私有扩展 MCP 的配置（{"mcpServers": {...}}，格式同 .mcp.json），合并进各 CLI 的配置；
#        不给时若 ~/.config/bibleskill/ext.json 存在则自动使用。每个扩展分到一个隔离目录
#        <workdir>/.ext/<名字>/，配置里的 ${EXT_DIR} 会替换成它（扩展自带写工作文件的工具时，
#        让它写到这里，不会碰本项目的工作文件）；${WORKDIR} 替换成工作目录。
#        可选顶层字段 "criticalText": {"server", "tool", "args", "source"} 声明能取新约 UBS5 / NA28 原文的扩展工具，
#        也可以是按优先级排的数组（UBS5 在前），scripts/fetch-critical-text.mjs 按它取原文供 data:build 用；
#        "hideTools": {"<服务器>": [工具名…]} 列出扩展里用不到的工具，不放进模型上下文。
#        "lxx": {"server", "tool", "args"} 声明能按经文范围取七十士译本的扩展工具（参数补上 range），新约引用旧约时 briefing 点名让模型调用；
#        "comparison": {"server", "calls": [{"tool", "args", "testament"?}…], "order"?: [version…], "chapter"?: {"tool","args"?}} 声明按节取各译本的扩展工具，结构图编辑器（原文读经.app）
#        的「对照」页用；每次调用的参数补上 {bcv}，几次调用并行、先到先显示；testament 为 ot / nt 时只在旧约 / 新约调用。
#        "reference": {"projects"?: [{"name", "root", "label"?}…], "versions"?: [version…]} 声明对照纠错（bible-compare）的参照：
#        projects 是与本项目同格式的另一个翻译工作目录（root 可写 ~ 开头或相对工作目录的路径），versions 是要比较的 comparison 译本代码。
#        "lexicon": {"server", "tool", "args"} 声明按词查学术词典的扩展工具，结构图编辑器的「词典」页用；参数补上
#        {wordId（Macula 词 id）, detail: gloss | definition | full, resource?}，返回格式见 README「词典」。
#        可另写 briefing（翻译 briefing 查哪几部）、briefingBy（[{testament?, lang?, pos?, resources}]，按词类分工，先列的是主力）、
#        full（给本处义项全文的词典）、guide（{代号: 用处}，模型按需自己查时挑词典用）。见 README「扩展 MCP」。
#        "grammar": {"server", "tool", "args"?, "article"?: {"tool", "args"?}} 声明按节反查语法书的扩展工具（参数补上 {bcv}；
#        article 取某篇正文，参数补上 {resource, ref}），分析 briefing、结构图编辑器的「语法」页与对话用，返回格式见 README。
#        "background": {"server", "tool", "args"?, "entity"?: {"tool"}, "commentary"?: {"tool"}} 声明按经文范围取地点、人物、事件、年代的
#        扩展工具（参数补上 {startBcv, endBcv}；entity 参数补上 {id}），结构图编辑器的「背景」页与地图用；没有时退回公开专名数据。
# --style / --terms：个人风格（style.md）与术语偏好（terms.yaml），拷进工作目录（覆盖已有的）。
#        不给时若 ~/.config/bibleskill/ 下有同名文件、且工作目录里还没有，就拷过去。
# --analyze-model / --translate-model：子句分析、翻译用的模型（写进 config.json 的 models，pnpm passage 按它调用），
#        写法 claude:<模型>[@思考级别] 或 agy:<模型>。不给时沿用 config.json 已有的；都没有时用
#        ~/.config/bibleskill/models.json（{"analyze": …, "translate": …}），再没有就用默认（都是 agy:gemini-helium-medium）。
#
# 安装内容：
#   Claude Code   .claude/skills/<skill>/、.mcp.json
#   agy / Gemini  .agents/skills/<skill>/、.agents/agents/bibleskill/（studio 对话）、.agents/mcp_config.json、.gemini/settings.json、.gemini/policies/
#   Codex         .agents/skills/<skill>/（MCP 需写入 ~/.codex/config.toml，脚本打印片段）
#   通用          AGENTS.md、config.json（dataDb、models）、style.md / terms.yaml（有个人设置时）
#   结构图编辑器  ~/Applications/原文读经.app（macOS、装了 Rust 时；外壳没改过不重建，--no-app 跳过）
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
MCP_NAME="bibleskill"
MCP_SERVER="${REPO_ROOT}/packages/mcp-server/dist/server.js"
DATA_DB="${REPO_ROOT}/data/bible.sqlite"
EXT_CONFIG=""
[ -f "${HOME}/.config/bibleskill/ext.json" ] && EXT_CONFIG="${HOME}/.config/bibleskill/ext.json"

STYLE_FILE=""
TERMS_FILE=""
ANALYZE_MODEL=""
TRANSLATE_MODEL=""
INSTALL_APP=1

usage() {
  sed -n '2,27p' "$0" | sed 's/^# \{0,1\}//'
}

if [ "$#" -lt 1 ]; then
  usage >&2
  exit 1
fi
WORKDIR="$1"
shift
while [ "$#" -gt 0 ]; do
  case "$1" in
    --data) DATA_DB="$2"; shift 2 ;;
    --ext) EXT_CONFIG="$2"; shift 2 ;;
    --no-ext) EXT_CONFIG=""; shift ;;
    --style) STYLE_FILE="$2"; shift 2 ;;
    --terms) TERMS_FILE="$2"; shift 2 ;;
    --analyze-model) ANALYZE_MODEL="$2"; shift 2 ;;
    --translate-model) TRANSLATE_MODEL="$2"; shift 2 ;;
    --no-app) INSTALL_APP=0; shift ;;
    *) usage >&2; exit 1 ;;
  esac
done

[ -f "${MCP_SERVER}" ] || { echo "找不到 ${MCP_SERVER}：先运行 pnpm build" >&2; exit 1; }
[ -f "${DATA_DB}" ] || { echo "找不到数据库 ${DATA_DB}：先运行 pnpm data:build（见 README）" >&2; exit 1; }

mkdir -p "${WORKDIR}"
WORKDIR="$(cd "${WORKDIR}" && pwd)"
DATA_DB="$(cd "$(dirname "${DATA_DB}")" && pwd)/$(basename "${DATA_DB}")"

install_skills() {
  local target_root="$1"
  for skill_dir in "${REPO_ROOT}"/skills/*/; do
    local name
    name="$(basename "${skill_dir}")"
    rm -rf "${target_root:?}/${name}"
    mkdir -p "${target_root}/${name}/references"
    cp "${skill_dir}SKILL.md" "${target_root}/${name}/SKILL.md"
    cp "${REPO_ROOT}"/prompts/*.md "${target_root}/${name}/references/"
    echo "installed skill ${target_root}/${name}"
  done
}

# 合并写入 JSON 配置里的 mcpServers.<name>，保留文件中其他服务器
write_mcp_json() {
  local target_file="$1"
  local extra="$2"
  mkdir -p "$(dirname "${target_file}")"
  node - "${target_file}" "${MCP_NAME}" "${MCP_SERVER}" "${WORKDIR}" "${DATA_DB}" "${extra}" <<'NODE'
const fs = require('fs');
const [file, name, server, workdir, dataDb, extra] = process.argv.slice(2);
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
config.mcpServers = config.mcpServers || {};
config.mcpServers[name] = {
  command: 'node',
  args: [server],
  env: { BS_WORKDIR: workdir, BS_DATA_DB: dataDb },
  ...(extra === 'cwd' ? { cwd: workdir } : {}),
  ...(extra === 'trust' ? { trust: true } : {}),
};
fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
NODE
  echo "installed MCP ${MCP_NAME} in ${target_file}"
}

install_skills "${WORKDIR}/.claude/skills"
install_skills "${WORKDIR}/.agents/skills"

# studio 用的 agy 精简 agent（不带 agy 自带的系统提示与内置工具，见 packages/core/src/acp-agents.ts）
mkdir -p "${WORKDIR}/.agents/agents/bibleskill"
cp "${REPO_ROOT}/apps/studio/server/src/prompts/agy-agent.md" "${WORKDIR}/.agents/agents/bibleskill/agent.md"
echo "installed agy agent ${WORKDIR}/.agents/agents/bibleskill/agent.md"

write_mcp_json "${WORKDIR}/.mcp.json" ""
write_mcp_json "${WORKDIR}/.agents/mcp_config.json" "cwd"
write_mcp_json "${WORKDIR}/.gemini/settings.json" "trust"

if [ -n "${EXT_CONFIG}" ]; then
  [ -f "${EXT_CONFIG}" ] || { echo "找不到扩展配置 ${EXT_CONFIG}" >&2; exit 1; }
  node - "${EXT_CONFIG}" "${WORKDIR}" <<'NODE'
const fs = require('fs');
const path = require('path');
const [extFile, workdir] = process.argv.slice(2);
const extConfig = JSON.parse(fs.readFileSync(extFile, 'utf8'));
const ext = extConfig.mcpServers || {};
// 可选：声明哪个扩展工具能取新约校勘本原文，briefing 会点名让模型调用
if (extConfig.criticalText) {
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  config.criticalText = extConfig.criticalText;
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`configured criticalText: ${[extConfig.criticalText].flat().map((item) => `${item.source ?? 'NA28'} ${item.server}/${item.tool}`).join(', ')}`);
}
// 可选：声明能取七十士译本（LXX）的扩展工具，新约引用旧约时 briefing 点名让模型调用
{
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  if (extConfig.lxx) {
    config.lxx = extConfig.lxx;
    console.log(`configured lxx: ${extConfig.lxx.server}/${extConfig.lxx.tool}`);
  } else {
    delete config.lxx;
  }
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
}
// 可选：声明按节取各译本的扩展工具，结构图编辑器的「对照」页调用
{
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  if (extConfig.comparison) {
    config.comparison = extConfig.comparison;
    console.log(`configured comparison: ${extConfig.comparison.server}（${(extConfig.comparison.calls || []).length} 次调用）`);
  } else {
    delete config.comparison;
  }
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
}
// 可选：对照纠错的参照（参照项目目录、要比较的译本代码），bible-compare 与结构图编辑器的「对照」页用
{
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  if (extConfig.reference) {
    config.reference = extConfig.reference;
    console.log(`configured reference: ${(extConfig.reference.projects || []).map((item) => item.name).join('、') || '（无参照项目）'}；译本 ${(extConfig.reference.versions || []).join('、') || '（无）'}`);
  } else {
    delete config.reference;
  }
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
}
// 可选：声明按词查学术词典的扩展工具，结构图编辑器的「词典」页调用
{
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  if (extConfig.lexicon) {
    config.lexicon = extConfig.lexicon;
    console.log(`configured lexicon: ${extConfig.lexicon.server}/${extConfig.lexicon.tool}`);
  } else {
    delete config.lexicon;
  }
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
}
// 可选：声明按节反查语法书的扩展工具，分析 briefing、结构图编辑器的「语法」页与对话用
{
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  if (extConfig.grammar) {
    config.grammar = extConfig.grammar;
    console.log(`configured grammar: ${extConfig.grammar.server}/${extConfig.grammar.tool}${extConfig.grammar.article ? ` + ${extConfig.grammar.article.tool}` : ''}`);
  } else {
    delete config.grammar;
  }
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
}
// 可选：声明按经文范围取地点、人物、事件的扩展工具，结构图编辑器的「背景」页与地图用
{
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  if (extConfig.background) {
    config.background = extConfig.background;
    console.log(`configured background: ${extConfig.background.server}/${extConfig.background.tool}`);
  } else {
    delete config.background;
  }
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
}
// 可选：hideTools {"<服务器>": [工具名…]} 把扩展里用不到的工具（写入、校验、自有工作流）从模型上下文里拿掉：
// agy 写成 disabledTools、Gemini 写成 excludeTools；Claude Code 的 .mcp.json 没有这个字段，记进 config.json 由 pnpm passage 转成 --disallowedTools
const hideTools = extConfig.hideTools || {};
{
  const configFile = path.join(workdir, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  if (Object.keys(hideTools).length > 0) {
    config.hideTools = hideTools;
  } else {
    delete config.hideTools;
  }
  fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
}
const targets = [
  ['.mcp.json', {}],
  ['.agents/mcp_config.json', { cwd: true, hideAs: 'disabledTools' }],
  ['.gemini/settings.json', { trust: true, hideAs: 'excludeTools' }],
];
for (const [name, server] of Object.entries(ext)) {
  const extDir = path.join(workdir, '.ext', name);
  fs.mkdirSync(extDir, { recursive: true });
  const resolved = JSON.parse(JSON.stringify(server).replaceAll('${EXT_DIR}', extDir).replaceAll('${WORKDIR}', workdir));
  for (const [file, opts] of targets) {
    const target = path.join(workdir, file);
    const config = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) : {};
    config.mcpServers = config.mcpServers || {};
    config.mcpServers[name] = {
      ...resolved,
      ...(opts.cwd ? { cwd: extDir } : {}),
      ...(opts.trust ? { trust: true } : {}),
      ...(opts.hideAs && hideTools[name]?.length ? { [opts.hideAs]: hideTools[name] } : {}),
    };
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`);
  }
  console.log(`installed extension MCP ${name}（隔离目录 ${extDir}${hideTools[name]?.length ? `，隐藏 ${hideTools[name].length} 个工具` : ''}）`);
}
NODE
fi

mkdir -p "${WORKDIR}/.gemini/policies"
cp "${REPO_ROOT}/settings/gemini-policy.toml" "${WORKDIR}/.gemini/policies/bibleskill.toml"
echo "installed ${WORKDIR}/.gemini/policies/bibleskill.toml"

cp "${REPO_ROOT}/settings/workdir-AGENTS.md" "${WORKDIR}/AGENTS.md"
echo "installed ${WORKDIR}/AGENTS.md"

node - "${WORKDIR}/config.json" "${DATA_DB}" "${ANALYZE_MODEL}" "${TRANSLATE_MODEL}" "${HOME}/.config/bibleskill/models.json" <<'NODE'
const fs = require('fs');
const [file, dataDb, analyze, translate, fallback] = process.argv.slice(2);
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
config.dataDb = dataDb;
// 模型：命令行给的覆盖；工作目录已有的不动；都没有时取用户级默认
if (!config.models && fs.existsSync(fallback)) {
  config.models = JSON.parse(fs.readFileSync(fallback, 'utf8'));
}
if (analyze || translate) {
  config.models = { ...(config.models ?? {}), ...(analyze ? { analyze } : {}), ...(translate ? { translate } : {}) };
}
fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
NODE
echo "installed ${WORKDIR}/config.json"

# 个人设置：显式给出的覆盖；默认的只在工作目录里还没有时拷入（工作目录里改过的不动）
install_personal() {
  local given="$1" name="$2"
  local target="${WORKDIR}/${name}" fallback="${HOME}/.config/bibleskill/${name}"
  if [ -n "${given}" ]; then
    [ -f "${given}" ] || { echo "找不到 ${given}" >&2; exit 1; }
    cp "${given}" "${target}"
    echo "installed ${target}"
  elif [ -f "${fallback}" ] && [ ! -f "${target}" ]; then
    cp "${fallback}" "${target}"
    echo "installed ${target}（来自 ${fallback}）"
  fi
}
install_personal "${STYLE_FILE}" style.md
install_personal "${TERMS_FILE}" terms.yaml

# 结构图编辑器（原文读经.app）：Tauri 外壳只负责启动仓库里的 Node 服务（apps/studio/server），界面、逻辑改了不用重建；
# 外壳（apps/studio/src-tauri 与打包进去的启动页 apps/studio/shell）比已装的应用新、或还没装时才重建
install_app() {
  local app_dir="${HOME}/Applications" name="原文读经.app"
  local studio="${REPO_ROOT}/apps/studio"
  [ "$(uname)" = "Darwin" ] || return 0
  [ -f "${studio}/server/dist/main.js" ] || { echo "跳过结构图编辑器：先运行 pnpm build"; return 0; }
  if ! command -v cargo >/dev/null 2>&1; then
    echo "跳过结构图编辑器：没有 Rust（cargo）。装好 Rust 后重跑本脚本，或在浏览器里用：node ${studio}/server/dist/main.js"
    return 0
  fi
  if [ -d "${app_dir}/${name}" ] && [ -z "$(find "${studio}/src-tauri" "${studio}/shell" -path '*/target' -prune -o -path '*/gen' -prune -o -type f -newer "${app_dir}/${name}/Contents/Info.plist" -print -quit)" ]; then
    echo "结构图编辑器已是最新：${app_dir}/${name}"
    return 0
  fi
  echo "构建结构图编辑器（首次需几分钟）…"
  (cd "${studio}" && npx tauri build >/dev/null 2>&1) || { echo "构建结构图编辑器失败：cd ${studio} && npx tauri build 查看原因" >&2; return 0; }
  mkdir -p "${app_dir}"
  rm -rf "${app_dir:?}/${name}"
  cp -R "${studio}/src-tauri/target/release/bundle/macos/${name}" "${app_dir}/"
  echo "installed ${app_dir}/${name}"
}
[ "${INSTALL_APP}" = "1" ] && install_app

cat <<EOF

Codex：把下面片段加到 ~/.codex/config.toml
[mcp_servers.${MCP_NAME}]
command = "node"
args = ["${MCP_SERVER}"]
env = { BS_WORKDIR = "${WORKDIR}", BS_DATA_DB = "${DATA_DB}" }
EOF
