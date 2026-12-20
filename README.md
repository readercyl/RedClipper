# RedClipper · 开源小红书对标采集器

在小红书网页端（`xiaohongshu.com` / `rednote.com`）一键采集精简核心笔记（20 字段）与博主（13 字段），支持 **纯浏览器独立使用**、**配合任意 AI 智能体（Agent）** 与 **本地 JSON / SQLite 数据库持久化**。数据全量留在你自己的设备，不上传任何第三方服务器。

---

## 让你的 AI Agent 帮你一键安装

拿到这个仓库链接后，直接把下面这段话复制发给你的 AI Agent（如 Claude Code、Cursor、Codex、Antigravity、OpenClaw 等）：

> 帮我安装这个开源浏览器扩展仓库：https://github.com/readercyl/RedClipper
> 请先读取仓库的 README.md 和 skill/SKILL.md，推荐用 Release 安装方式帮我下载最新安装包、注册好 `redclipper` 命令行、本机桥接和 Agent Skill（默认保存目录用 `~/RedClipperData` 或我指定的路径），然后把扩展文件夹路径发我，我直接在 Chrome 打开开发者模式加载即可。

---

## 三种使用方式（按需选择，可随时升级切换）

| 使用方式 | 适用人群 | 数据存储位置 | 是否需要装 Python / 终端命令 |
| --- | --- | --- | --- |
| **1. 完全单独使用** | 只想浏览器里点一点采集、查重、复制、导出表格 | 浏览器本地存储（`chrome.storage.local`） | **不需要**（解压/加载扩展即用） |
| **2. 本地文件 + SQLite 数据库** | 希望把数据持久保存到电脑文件夹、用 SQL/BI 查询 | `<data_dir>/cases.json`、`creators.json`、`redclipper.db`（SQLite）与 `raw/` | 运行一次 `install.sh` / `install.ps1` |
| **3. 配合 AI 智能体工作流** | 让你的 AI 自动读取分析对标库、导入导出或筛选爆款 | 通过 `redclipper` CLI / `SKILL.md` / `redclipper sql` 只读 SQL 联动 | 同上（设置页 `03` 卡片一键复制提示词） |

> 如果你前期先用「1. 完全单独使用」存了一批记录，后面配置好本机助手后，可在扩展设置页 **`01`** 点击 **「同步到本地数据库」**，一键将浏览器暂存记录全部导入本地 JSON 与 `redclipper.db` 数据库。

---

## 安装步骤

### 方式一：一键从 GitHub Release 安装（推荐，无需 Node.js）

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/readercyl/RedClipper/main/scripts/install-from-release.sh | bash
```

**Windows / 手动下载解压安装：**

1. 从 [GitHub Releases](https://github.com/readercyl/RedClipper/releases) 下载最新 `RedClipper-vX.Y.Z.zip` 并解压到固定普通目录（例如 `~/.local/share/RedClipper/extension` 或 `D:\Tools\RedClipper`）。
2. 若需本地文件/SQLite/Agent 联动，执行一次注册脚本（仅需纯浏览器独立使用可跳过）：
   - macOS / Linux：`bash "<解压目录>/host/install.sh"`
   - Windows PowerShell：`powershell -ExecutionPolicy Bypass -File "<解压目录>\host\install.ps1"`
3. 打开 Chrome / Edge 地址栏 `chrome://extensions` → 开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择解压后的扩展目录。

### 方式二：从源码编译（适合二开或贡献代码）

```bash
git clone https://github.com/readercyl/RedClipper.git
cd RedClipper
npm install
npm test
npm run test:package
bash dist/host/install.sh   # Windows 用 scripts\install.ps1
```

---

## 核心功能与字段

- **低风险克制采集**：笔记与博主采集严格解耦（采集笔记默认不连带请求博主主页），自带主动补拉 `3s` 冷却与 `403/406/429/461/471` 触发 `60s` 全局熔断，减少额外请求。
- **核心字段**：
  - **笔记（20 字段）**：笔记ID、笔记链接、笔记类型、笔记标题、笔记内容、笔记话题、点赞量、收藏量、评论量、分享量、发布时间、采集时间、博主ID、博主链接、博主昵称、图片数量、笔记封面链接、笔记图片链接、笔记视频时长、笔记视频链接。
  - **博主（13 字段）**：博主ID、博主链接、博主蒲公英链接、博主昵称、博主头像链接、小红书号、博主性别、IP地址、博主简介、粉丝数、获赞与收藏、关注、采集时间。
- **自定义分库标签**：可在设置页或 CLI（`--scopes "主号, 副号, 灵感库"`）自定义多分组；单分组模式下自动隐藏冗余选择按钮；指向兼容数据结构目录时自动识别多账号配置。
- **本地 SQLite 与 CLI 联动**：每次写入同步更新 `redclipper.db`（`notes` / `creators` 索引表），支持 `redclipper sql "SELECT ..."` 只读 SQL 查询、`redclipper export --format csv|json|sqlite`、`redclipper skill`。
- **接入你的 AI 智能体**：设置页 **`03 接入你的 AI / 智能体`** 提供「读写对标库」「首次安装配置」「网页 AI 纯粘贴模式」三种动态提示词、通用 `SKILL.md` 复制与安装命令复制。
- **GitHub 在线升级**：设置页 **`04`** 检查 `readercyl/RedClipper`（可在设置高级项改成你的 Fork 仓库）最新 Release，自动校验 SHA-256 一键覆写并重载扩展。

---

## 权限与隐私说明

- **`storage` / `activeTab` / `clipboardWrite` / `alarms` / `nativeMessaging`**：分别用于保存浏览器本地对标记录与偏好、向当前小红书标签页读取提取数据、一键复制字段、定时检查新版本以及连接本机 `redclipper` CLI；无额外冗余权限（不包含 `<all_urls>` 或 `scripting`）。
- **域名白名单**：仅限 `xiaohongshu.com`、`rednote.com` 以及更新源 `api.github.com` / `github.com`。
- **零外部数据上传**：所有采集数据与个人配置只保存在你自己的浏览器或你指定的本机目录（配置目录按 `0700` / `0600` 收敛权限）。

---

## 开源许可

[MIT License](./LICENSE)
