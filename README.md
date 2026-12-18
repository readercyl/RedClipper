# RedClipper · 小红书对标采集器

在小红书网页端（`xiaohongshu.com` / `rednote.com`）一键采集完整笔记信息（29 字段）与博主信息（19 字段），直接写入本地可配置的对标库目录，配合 `redclipper` CLI 与 GitHub Releases 在线升级闭环工作。

## 安装与启用

1. 下载最新 `RedClipper-vX.Y.Z.zip` 并解压到固定目录（或使用构建产物 `dist/`）。
2. 打开 Chrome 地址栏 `chrome://extensions` → 开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择解压后的目录。
3. 注册本机桥接与 `redclipper` CLI（macOS 仅需执行一次）：

```bash
bash "<解压目录>/host/install.sh"
```

可选直接指定保存目录：

```bash
bash "<解压目录>/host/install.sh" "/path/to/your/data"
```

## 核心功能

- **小红书页内一键入库与复制**：
  - 笔记详情页（29 字段）：笔记ID、笔记链接、笔记类型、笔记标题、笔记内容、笔记话题、点赞量、收藏量、评论量、分享量、发布日期、发布时间、更新时间、IP地址、博主ID、博主链接、博主昵称、小红书号、粉丝数、获赞与收藏、博主简介、图片数量、笔记封面链接、笔记图片链接、笔记视频时长、笔记视频链接、来源关键词、采集时间、视频文稿（含原生字幕）。
  - 博主主页（19 字段）：博主ID、博主链接、博主蒲公英链接、博主昵称、博主头像链接、小红书号、粉丝数、博主性别、博主简介、获赞与收藏、关注、IP地址、职业标签、地区标签、生日标签、学校标签、笔记数、来源关键词、采集时间。
  - 支持键值对文本（`字段名：值`）、JSON、CSV、TSV、单字段快捷复制及自定义字段开关。
- **可修改本地路径与工作台直连**：
  - 支持通过插件设置页或 `redclipper config set --data-dir <目录>` 随时切换保存目录；
  - 指向兼容工作台数据目录时，使用原子文件锁安全写入 `cases.json` / `creators.json` 并保留全字段。
- **CLI 与 Agent Skill**：
  - 提供 `redclipper status / config / list / import / export / check-update / update`，配套技能见 `skill/SKILL.md`。
- **GitHub 在线升级**：
  - 后台与设置页检查 `readercyl/RedClipper` 最新 Release；连接本机桥接后支持在设置页「一键升级」，自动校验 SHA-256 并覆写安装目录后重载扩展。

## 本地开发与发布

```bash
npm install
npm test
npm run test:package
```

打包输出位于 `dist/` 与 `artifacts/RedClipper-vX.Y.Z.zip`（含 `.sha256`）。发布新版时更新 `package.json`、`static/manifest.json`、写好 `release-notes/vX.Y.Z.md`，运行 `scripts/release.sh vX.Y.Z`。
