import { BLOGGER_COLUMNS, NOTE_COLUMNS } from "./fields"

export type AgentPromptScenario = "library" | "setup" | "clipboard"

export interface AgentPromptContext {
  connected: boolean
  mode?: "workbench" | "folder"
  dataDir?: string
  rawDir?: string
  dbPath?: string
  installDir?: string
  scopes: string[]
  githubRepo?: string
}

export const AGENT_SKILL_MARKDOWN = `---
name: redclipper
description: "通过 redclipper CLI 与本地 JSON / SQLite 数据库管理小红书对标采集浏览器扩展：安装与配置扩展、切换保存目录（data_dir）与分库标签（scopes）、检索或导入导出笔记与博主数据、执行只读 SQL 查询，以及通过 GitHub Releases 在线升级。"
---

# RedClipper · 小红书对标采集 Agent Skill

当用户把 RedClipper 仓库交给你安装到浏览器，或需要让你读取、检索、SQL 分析本地采集的小红书笔记与博主数据时，按本技能执行。

## 一、帮用户首次安装到浏览器（macOS / Linux / Windows）

### 方式 A：免 Node 直接装 Release 安装包（推荐，仅需 Python 3 + Chrome/Edge）

\`\`\`bash
# 仅复制 / 纯浏览器模式（不注册本机桥接与 CLI，最轻量）：
curl -fsSL https://raw.githubusercontent.com/readercyl/RedClipper/main/scripts/install-from-release.sh | bash -s -- --extension-only

# 完整模式（下载校验最新 Release 并注册 CLI、Native Host 与 Skill）：
curl -fsSL https://raw.githubusercontent.com/readercyl/RedClipper/main/scripts/install-from-release.sh | bash
\`\`\`

或者让用户把最新 \`RedClipper-vX.Y.Z.zip\` 解压到固定普通目录（避免放在受系统权限保护的特殊目录，如默认 \`~/.local/share/RedClipper/extension\`）。如果用户**只需要复制笔记/博主字段**，无需执行下方脚本，直接跳到「最后一步」加载扩展即可；若需本地存库 / SQLite / Agent 联动，再执行：

\`\`\`bash
# macOS / Linux
bash "<解压目录>/host/install.sh"

# Windows PowerShell
powershell -ExecutionPolicy Bypass -File "<解压目录>\\host\\install.ps1"
\`\`\`

### 方式 B：从仓库源码编译安装

\`\`\`bash
npm install && npm run build
bash dist/host/install.sh
\`\`\`

**最后一步（浏览器安全边界，必须由用户在浏览器里点击一次）**：
告知用户打开 Chrome/Edge 地址栏 \`chrome://extensions\`（或 \`edge://extensions\`）→ 开启「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择上述解压后的扩展目录（如 \`~/.local/share/RedClipper/extension\` 或仓库 \`dist/\`）。加载后可用 \`redclipper status --json\` 验证连通状态。

## 二、常用 CLI 与只读 SQL 查询命令

优先使用 \`--json\` 获取结构化结果；接入后先执行 \`redclipper status --json\` 了解当前 \`data_dir\`、\`db_path\`、\`available_scopes\` 与条数：

\`\`\`bash
# 1. 查看状态、保存目录、SQLite 数据库路径与数量
redclipper status --json
redclipper db-info --json

# 2. 修改保存目录与自定义分库标签（如按账号或赛道分类）
redclipper config set --data-dir "/path/to/your/RedClipperData" --json
redclipper config set --scopes "主号, 副号, 精选灵感" --default-scope "auto" --json

# 3. 检索与读取已采集记录
redclipper list --type notes --limit 20 --json
redclipper list --type creators --query "关键词" --limit 20 --json
redclipper get --type note --id <note_id_or_url> --json
redclipper get --type creator --id <user_id_or_url> --json
redclipper delete --type note --id <note_id_or_url> --json

# 4. 在本地 SQLite 数据库执行只读 SQL 查询（自动与 JSON 同步）
redclipper sql "SELECT id, title, author, likes, collects, account_scope FROM notes ORDER BY likes DESC LIMIT 20" --json

# 5. 导入与导出（支持键值对文本、JSON、CSV、SQLite 快照）
redclipper import --type note --scope auto --file note.txt --json
redclipper import --type creator --scope auto --stdin --json
redclipper export --type notes --format csv --out ./notes.csv
redclipper export --format sqlite --out ./backup.db

# 6. 检查并从 GitHub Releases 自动升级扩展
redclipper check-update --json
redclipper update --json
\`\`\`

## 三、本地数据与数据库结构

所有数据仅保存在用户本机 \`data_dir\` 下（若用户仅在浏览器独立模式下使用，则存于浏览器本地存储并可在设置页导出或一键同步到本地目录）：

- \`<data_dir>/redclipper.db\`（兼容工作台目录时为 \`<data_dir>/.ai/redclipper.db\`）：SQLite 本地数据库，包含 \`notes\` 表与 \`creators\` 表（带 \`account_scope\`、\`likes\`、\`fans_count\`、\`captured_at\` 索引及完整 \`raw_json\`）。
- \`<data_dir>/cases.json\`：标准化笔记列表（20 核心字段 + 归属分组）。
- \`<data_dir>/creators.json\`：标准化博主列表（13 核心字段 + 归属分组）。
- \`<data_dir>/raw/\`：单条原始完整 JSON 存档。

## 四、操作原则

- 先跑 \`redclipper status --json\` 核对真实 \`data_dir\` 和 \`db_path\` 再读写，不要猜测路径。
- 分析、总结与筛选优先用 \`redclipper sql\`（只读 \`SELECT\`）或 \`redclipper list --json\`，写入/删除通过 \`redclipper\` CLI 以维持文件锁与 JSON/SQLite 同步。
- Chrome 限制外部脚本静默加载未上架的本地解压扩展，不要尝试绕过浏览器策略；帮用户准备好目录并运行 \`install.sh\` / \`install.ps1\` 后，给出明确目录路径让用户在 \`chrome://extensions\` 一键选中即可。
- 升级后提醒用户在扩展弹窗、设置页或 \`chrome://extensions\` 点一次「重载 / 刷新」即可启用新版。`

export function buildInstallCommand(installDir?: string): string {
  const clean = String(installDir || "").trim()
  const base = clean || "<解压后的插件文件夹>"
  return `bash "${base}/host/install.sh"`
}

export function buildAgentPrompt(scenario: AgentPromptScenario, ctx: AgentPromptContext): string {
  const dataDir = String(ctx.dataDir || "").trim() || "~/RedClipperData"
  const rawDir =
    String(ctx.rawDir || "").trim() ||
    (ctx.mode === "workbench" ? `${dataDir}/.ai/redclipper_raw` : `${dataDir}/raw`)
  const dbPath =
    String(ctx.dbPath || "").trim() ||
    (ctx.mode === "workbench" ? `${dataDir}/.ai/redclipper.db` : `${dataDir}/redclipper.db`)
  const scopes = ctx.scopes.length ? ctx.scopes.join(" / ") : "默认分组"
  const installCmd = buildInstallCommand(ctx.installDir)
  const repo = String(ctx.githubRepo || "").trim() || "readercyl/RedClipper"
  const skillHint = ctx.installDir
    ? `${ctx.installDir}/host/SKILL.md`
    : "<扩展目录>/host/SKILL.md"

  if (scenario === "setup") {
    return [
      "我正在使用开源小红书对标采集扩展「RedClipper」（仓库 https://github.com/" + repo + " ），请帮我完成本机配置并接入你的工作流：",
      "",
      "1. 如果我还没解压扩展，可直接从最新 Release 一键下载（只用复制功能可加 --extension-only，跳过本机助手）：",
      `   - 仅复制（最轻量）：curl -fsSL https://raw.githubusercontent.com/${repo}/main/scripts/install-from-release.sh | bash -s -- --extension-only`,
      `   - 完整安装（含本地库与 CLI）：curl -fsSL https://raw.githubusercontent.com/${repo}/main/scripts/install-from-release.sh | bash`,
      `   - 若我已解压并需本地库，直接运行：${installCmd}`,
      "2. 按我指定的目录与分库方式写入配置（可同步 JSON 与本地 SQLite 数据库）：",
      `   redclipper config set --data-dir "${dataDir}" --scopes "${ctx.scopes.length ? ctx.scopes.join(", ") : "默认分组"}" --json`,
      `3. 读取技能文件（位于 ${skillHint}，或直接执行 \`redclipper skill\`），然后运行 \`redclipper status --json\` 与 \`redclipper db-info --json\` 验证保存路径、数据库状态与当前数量。`,
      "",
      "如果 Chrome 还没加载扩展，请告诉我需要选中哪一个扩展文件夹路径，我去 chrome://extensions 点「加载已解压的扩展程序」。"
    ].join("\n")
  }

  if (scenario === "clipboard") {
    const noteFields = NOTE_COLUMNS.map((c) => c.name).join("、")
    const bloggerFields = BLOGGER_COLUMNS.map((c) => c.name).join("、")
    return [
      "我已安装小红书采集扩展「RedClipper」，接下来会直接从网页复制笔记或博主的结构化字段（或导出 CSV / JSON）发给你分析：",
      "",
      `- 笔记共 ${NOTE_COLUMNS.length} 项字段：${noteFields}`,
      `- 博主共 ${BLOGGER_COLUMNS.length} 项字段：${bloggerFields}`,
      "",
      "当你收到我粘贴的数据时，请直接按内容提取核心选题、开头钩子、互动率（赞藏评转/粉丝参考）、可复用结构与建议；不要编造未提供的数据。回复「收到，请粘贴笔记或博主信息」即可开始。"
    ].join("\n")
  }

  const statusLine = ctx.connected
    ? `当前本机已连接，保存目录为：${dataDir}`
    : `如已安装本机助手可用 \`redclipper status --json\` 获取路径；若当前只用浏览器独立模式，可在设置页直接导出 JSON / CSV，或运行一次安装脚本后启用本地库（默认目录参考：${dataDir}）`

  return [
    "我正在使用小红书对标采集浏览器扩展「RedClipper」管理本地对标库，请作为我的智能体协助读取、检索与分析这些数据：",
    "",
    `1. 对接位置（${statusLine}）：`,
    `   - 本地 SQLite 数据库：${dbPath}（含 notes / creators 表，支持只读 SQL 查询）`,
    `   - 笔记 / 博主 JSON：${dataDir}/cases.json 与 ${dataDir}/creators.json`,
    `   - 单条原始备份：${rawDir}/`,
    `   - 当前分库标签：${scopes}`,
    "2. 推荐通过 CLI 工具直接操作（支持 `--json` 输出）：",
    "   - 看状态与库统计：`redclipper status --json` / `redclipper db-info --json`",
    "   - 只读 SQL 查询：`redclipper sql \"SELECT id, title, author, likes, collects FROM notes ORDER BY likes DESC LIMIT 20\" --json`",
    "   - 查笔记/博主：`redclipper list --type notes --limit 20 --json` / `redclipper get --type note --id <note_id>`",
    "   - 改目录或分库：`redclipper config set --data-dir \"<新目录>\" --scopes \"分组1, 分组2\" --json`",
    "   - 读取完整技能说明：`redclipper skill`",
    "",
    "请先运行 `redclipper status --json` 与 `redclipper sql \"SELECT id, title, author, likes FROM notes ORDER BY likes DESC LIMIT 5\" --json`，确认数据连接正常并向我汇报当前库里的记录数和概览。"
  ].join("\n")
}
