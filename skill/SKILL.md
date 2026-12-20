---
name: redclipper
description: "通过 redclipper CLI 与本地 JSON 目录管理小红书对标采集浏览器扩展：查看或切换保存目录（data_dir）与分库标签（scopes）、检索或导入导出已采集的笔记与博主数据、检查并执行 GitHub Releases 在线升级。"
---

# RedClipper · 小红书对标采集 Agent Skill

当用户需要让你读取、分析、整理小红书对标笔记/博主数据，或修改 RedClipper 浏览器扩展的保存目录、分组标签与在线升级时，按本技能执行。

## 一、快速接入与常用 CLI 命令

优先使用 `--json` 获取结构化结果；如首次接入，先执行 `redclipper status --json` 了解当前保存目录（`data_dir`）、分组标签（`available_scopes`）与已采集条数：

```bash
# 1. 查看状态、本地保存路径与已有条数
redclipper status --json

# 2. 修改保存目录与自定义分库标签（如按账号或赛道分类）
redclipper config set --data-dir "/path/to/your/RedClipperData" --json
redclipper config set --scopes "主号, 副号, 精选灵感" --default-scope "auto" --json

# 3. 检索与读取已采集记录
redclipper list --type notes --limit 20 --json
redclipper list --type creators --query "关键词" --limit 20 --json
redclipper get --type note --id <note_id_or_url> --json
redclipper get --type creator --id <user_id_or_url> --json
redclipper delete --type note --id <note_id_or_url> --json

# 4. 导入与导出（支持键值对文本或 JSON）
redclipper import --type note --scope auto --file note.txt --json
redclipper import --type creator --scope auto --stdin --json
redclipper export --type notes --format csv --out ./notes.csv

# 5. 检查并从 GitHub Releases 自动升级扩展
redclipper check-update --json
redclipper update --json
```

若本机尚未注册 `redclipper` 命令，可在用户解压的扩展目录内执行一次：

```bash
bash "<扩展目录>/host/install.sh"
```

## 二、本地数据结构（也可直接读取 JSON）

所有数据仅保存在用户指定的 `data_dir` 下，可随时用 CLI 或直接读取以下文件：

- `<data_dir>/cases.json`：已入库小红书笔记列表（标准化结构，含 `20` 个核心采集字段：`note_id` / `url` / `type` / `title` / `content` / `hashtags` / `liked_count` / `collected_count` / `comment_count` / `share_count` / `published_at` / `collected_at` / `author` / `image_count` / `cover_url` / `image_urls` / `duration_sec` / `video_url` 与所属分组 `account_scope`）。
- `<data_dir>/creators.json`：已入库博主列表（含 `13` 个核心字段：`platform_uid` / `profile_url` / `pgy_url` / `name` / `cover_url` / `xhs_id` / `gender` / `ip_location` / `bio` / `fans_count` / `likes_saves_count` / `following_count` / `captured_at` 与 `account_scope`）。
- `<data_dir>/raw/`（或工作台下的 `.ai/redclipper_raw/`）：单条原始完整 JSON 存档。

## 三、操作原则

- 先跑 `redclipper status --json` 核对真实 `data_dir` 再读写，不要猜测硬编码路径。
- 如果用户只是询问或分析已有对标笔记，保持只读；需要写入/删除时尽量用 `redclipper` CLI 以复用文件锁与索引更新。
- 升级后提醒用户在扩展弹窗、设置页或 `chrome://extensions` 点一次「重载 / 刷新」即可启用新版。
