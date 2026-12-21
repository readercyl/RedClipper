# RedClipper · 开源小红书采集与复制助手

在小红书网页端（`xiaohongshu.com` / `rednote.com`）一键提取精简核心笔记（20 字段）与博主（13 字段）。**默认只复制即可用，不强制安装 Python、数据库或 AI 工具**；需要长期管理时，再按需开启浏览器暂存、本地 JSON / SQLite 数据库或 AI 智能体联动。数据全量留在你自己的设备，不上传任何第三方服务器。

---

## 让你的 AI Agent 帮你一键安装

拿到这个仓库链接后，直接把下面这段话复制发给你的 AI Agent（如 Claude Code、Cursor、Codex、Antigravity、OpenClaw 等）：

> 帮我安装这个开源浏览器扩展仓库：https://github.com/readercyl/RedClipper
> 请先读取仓库的 README.md 和 skill/SKILL.md。
> - 如果我**只需要复制字段**：帮我下载校验最新 Release 并解压（`install-from-release.sh --extension-only`），不用注册本机脚本，把扩展文件夹路径发我即可。
> - 如果我**还需要本地数据库 / AI 联动**：用完整 Release 安装脚本下载安装包、注册 `redclipper` 命令行、本机桥接和 Agent Skill（默认保存目录 `~/RedClipperData`），然后把扩展文件夹路径发我，我在 Chrome 打开开发者模式加载即可。

---

## 四种使用方式（默认最轻量，按需进阶）

| 使用方式 | 适用人群 | 数据存储位置 | 是否需要装 Python / 终端命令 |
| --- | --- | --- | --- |
| **1. 仅复制（默认开箱）** | 只想点一下复制笔记/博主字段，贴到表格、文档或网页 AI | **不留存任何数据**（仅写入剪贴板） | **不需要**（加载扩展即用） |
| **2. 浏览器内暂存与导出** | 想在浏览器里存起来、查重、导出 CSV / JSON | 浏览器本地存储（`chrome.storage.local`） | **不需要**（在设置页切换为「完整入库」） |
| **3. 本地文件 + SQLite 数据库** | 希望持久保存到电脑文件夹、用 SQL/BI 查询 | `<data_dir>/cases.json`、`creators.json`、`redclipper.db` 与 `raw/` | 运行一次 `install.sh` / `install.ps1` |
| **4. 配合 AI 智能体工作流** | 让你的 AI 自动读取分析对标库、导入导出或筛选爆款 | 通过 `redclipper` CLI / `SKILL.md` / `redclipper sql` 只读 SQL 联动 | 同上（设置页 `04` 卡片一键复制提示词） |

> 如果你前期用「1. 仅复制」后面想升级到「2. 浏览器暂存」或「3 / 4. 本地库与 AI」，在扩展设置页 **`02 使用方式`** 随时切换即可；装好本机助手后，之前暂存在浏览器里的记录可在设置页 **`03`** 一键 **「同步到本地数据库」**。

---

## 安装步骤

### 方式一：仅需复制 / 纯浏览器使用（最简单，无需任何脚本）

1. 从 [GitHub Releases](https://github.com/readercyl/RedClipper/releases) 下载最新 `RedClipper-vX.Y.Z.zip` 并解压到固定普通目录。
2. 打开 Chrome / Edge 地址栏 `chrome://extensions` → 开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择解压后的扩展目录。
3. 打开任意小红书笔记或博主主页，右上角直接点 **`复制笔记`** / **`复制博主`**（也可切换键值对、TSV、CSV、JSON 或复制单字段）。

> macOS / Linux 也可用脚本免 Node 自动下载校验并只解压扩展：`curl -fsSL https://raw.githubusercontent.com/readercyl/RedClipper/main/scripts/install-from-release.sh | bash -s -- --extension-only`

### 方式二：完整安装（含本地文件 / SQLite / AI Agent 联动，无需 Node.js）

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/readercyl/RedClipper/main/scripts/install-from-release.sh | bash
```

**Windows / 手动下载解压注册：**

1. 解压最新 `RedClipper-vX.Y.Z.zip` 到固定目录（例如 `D:\Tools\RedClipper`）。
2. 执行一次注册脚本：
   - macOS / Linux：`bash "<解压目录>/host/install.sh"`
   - Windows PowerShell：`powershell -ExecutionPolicy Bypass -File "<解压目录>\host\install.ps1"`
3. 在 `chrome://extensions` 加载该扩展目录。连接本机助手后，扩展会自动切换为完整入库模式（保留「复制」与「入对标库」）。

### 方式三：从源码编译（适合二开或贡献代码）

```bash
git clone https://github.com/readercyl/RedClipper.git
cd RedClipper
npm install
npm test
npm run test:package
bash dist/host/install.sh   # 仅需复制可跳过；Windows 用 scripts\install.ps1
```

---

## 核心功能与字段

- **低风险克制采集**：笔记与博主采集严格解耦（采集笔记默认不连带请求博主主页），自带主动补拉 `3s` 冷却与 `403/406/429/461/471` 触发 `60s` 全局熔断，减少额外请求。
- **自由复制格式与字段勾选**：支持常规键值对文本、表格直贴 TSV、CSV 与 JSON 四种格式，可自定义话题处理、数值格式、视频时长与勾选导出字段。
- **核心字段**：
  - **笔记（20 字段）**：笔记ID、笔记链接、笔记类型、笔记标题、笔记内容、笔记话题、点赞量、收藏量、评论量、分享量、发布时间、采集时间、博主ID、博主链接、博主昵称、图片数量、笔记封面链接、笔记图片链接、笔记视频时长、笔记视频链接。
  - **博主（13 字段）**：博主ID、博主链接、博主蒲公英链接、博主昵称、博主头像链接、小红书号、博主性别、IP地址、博主简介、粉丝数、获赞与收藏、关注、采集时间。
- **按需进阶（可选）**：自定义分库标签（`--scopes`）、本地 SQLite 数据库（`redclipper.db` + 只读 `redclipper sql`）、AI 接入提示词（含「网页 AI 纯粘贴模式」）、GitHub Releases SHA-256 校验在线升级。

---

## 权限与隐私说明

- **`storage` / `activeTab` / `clipboardWrite` / `alarms` / `nativeMessaging`**：分别用于保存扩展设置（与可选的浏览器本地记录）、向当前小红书标签页读取提取数据、一键复制字段、定时检查新版本以及可选连接本机 `redclipper` CLI；无额外冗余权限（不包含 `<all_urls>` 或 `scripting`）。
- **域名白名单**：仅限 `xiaohongshu.com`、`rednote.com` 以及更新源 `api.github.com` / `github.com`。
- **零外部数据上传**：仅复制模式下不留存任何采集记录；开启存库后数据也只保存在你的浏览器或你指定的本机目录（配置目录按 `0700` / `0600` 收敛权限）。

---

## 开源许可

[MIT License](./LICENSE)
