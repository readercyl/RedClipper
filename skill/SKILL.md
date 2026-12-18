---
name: redclipper
description: "通过 redclipper CLI 管理小红书对标采集浏览器扩展：查看或修改本地对标库保存目录（data_dir）、检索或导入导出已采集的笔记与博主数据、检查并执行 GitHub Release 在线升级。"
---

# RedClipper · 小红书对标采集 CLI 技能

当需要操作或检查 RedClipper 浏览器插件的本地落盘路径、已采集的小红书笔记/博主记录，或触发 GitHub 在线更新时使用本技能。

## 常用 CLI 指令

优先使用 `--json` 获取结构化输出，便于 Agent 准确读取：

1. **查看状态与当前保存路径**：
   ```bash
   redclipper status --json
   ```
2. **修改本地保存目录（data_dir）或归档目录（raw_dir）**：
   ```bash
   redclipper config set --data-dir "/path/to/target/data" --json
   ```
   支持选项：`--default-scope <scope>`（`auto` 或工作台可用账号名）、`--save-raw true|false`、`--raw-dir <dir>`、`--install-dir <dir>`、`--sync-browser-dir`（自动对齐 Chrome 已加载目录）、`--copy-format default|json|csv|tsv`、`--auto-fetch-blogger true|false`、`--number-mode raw|wan|wanSuffix`、`--duration-mode human|seconds|clock`、`--topic-mode keep|normalizeTopics|removeTopics`。
3. **查询、读取、删除对标库记录**：
   ```bash
   redclipper list --type notes --limit 10 --json
   redclipper list --type creators --query "关键词" --json
   redclipper get --type note --id <note_id> --json
   redclipper delete --type note --id <note_id> --json
   ```
4. **通过文本（社媒助手/插件复制格式）或 JSON 导入对标库**：
   ```bash
   redclipper import --type note --scope auto --file note.txt --json
   redclipper import --type creator --scope auto --stdin --json
   ```
5. **导出对标库数据**：
   ```bash
   redclipper export --type notes --format csv --out ./notes.csv
   ```
6. **检查并自动升级扩展（基于 GitHub Releases）**：
   ```bash
   redclipper check-update --json
   redclipper update --json
   ```
   升级完成后在扩展 Popup 或设置页点「立即重载」（或从浏览器的扩展管理页重载）即可生效；扩展设置页内的「一键升级」会自动调用同一升级通道并触发重载。
