# RedClipper · 小红书对标采集器

在小红书网页端（`xiaohongshu.com` / `rednote.com`）一键采集核心笔记信息（20 字段）与博主信息（13 字段），写入本地可配置目录并支持快速复制，配合通用 CLI 与 AI 智能体接入闭环工作。

## 安装与启用

1. 从 [GitHub Releases](https://github.com/readercyl/RedClipper/releases) 下载最新 `RedClipper-vX.Y.Z.zip` 并解压到固定目录（或使用构建产物 `dist/`）。
2. 打开 Chrome 地址栏 `chrome://extensions` → 开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择解压后的目录。
3. （可选）注册本机桥接与 `redclipper` CLI，开启本地直写与智能体联动（macOS 仅需执行一次）：

```bash
bash "<解压目录>/host/install.sh"
```

也可直接指定保存目录：

```bash
bash "<解压目录>/host/install.sh" "/path/to/your/RedClipperData"
```

## 核心功能

- **小红书页内一键入库与复制**：
  - 笔记详情页（20 字段）：笔记ID、笔记链接、笔记类型、笔记标题、笔记内容、笔记话题、点赞量、收藏量、评论量、分享量、发布时间、采集时间、博主ID、博主链接、博主昵称、图片数量、笔记封面链接、笔记图片链接、笔记视频时长、笔记视频链接。
  - 博主主页（13 字段）：博主ID、博主链接、博主蒲公英链接、博主昵称、博主头像链接、小红书号、博主性别、IP地址、博主简介、粉丝数、获赞与收藏、关注、采集时间。
  - 支持键值对文本（`字段名：值`）、JSON、CSV、TSV、单字段快捷复制及自定义字段开关。
  - 默认极简低频风控：采集笔记不自动连带抓取博主主页，主动兜底自带冷却与异常熔断保护。
- **可自定义保存目录与分库标签**：
  - 默认保存在 `~/RedClipperData`（可随时在设置页或 `redclipper config set --data-dir <目录>` 修改）；
  - 支持在设置页或 CLI 自定义分库标签（`--scopes "主号, 副号"`）；指向兼容的数据工作台目录时自动无感适配 `account_scopes`。
- **一键接入你的 AI 智能体（Agent）**：
  - 设置页内置 **`03 接入你的 AI / 智能体`** 卡片，按需生成包含真实本机路径与数据结构的可复制提示词，并支持一键复制通用 `SKILL.md` 与 `redclipper` CLI 安装命令；
  - 配套命令行 `redclipper status / config / list / get / import / export / skill / check-update / update`。
- **GitHub 在线升级**：
  - 后台与设置页检查 `readercyl/RedClipper`（可在设置高级项改为自己的 Fork 仓库）最新 Release；支持自动校验 SHA-256 一键升级并重载扩展。

## 本地开发与测试

```bash
npm install
npm test
npm run test:package
```

打包输出位于 `dist/` 与 `artifacts/RedClipper-vX.Y.Z.zip`（含 `.sha256`）。发布新版时同步更新版本号、`release-notes/vX.Y.Z.md`，运行 `scripts/release.sh vX.Y.Z`。
