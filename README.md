# MD 阅读 · Vela 手表 Markdown 阅读器

面向 **Redmi Watch 6**（480 设计宽度，Vela 系统）的离线 Markdown 阅读器，配一个 **AstroBox V2 同步器** 插件把文档从手机/电脑推到手表。已适配圆形手表、矩形手表、矩形手环与胶囊手环。

- 作者：**yosers_**
- 仓库：<https://github.com/yoser-s/vela-md-reader>
- 版本：**1.0**
- 安装包：`io.github.yoser_s.md_reader.1.0.rpk`（手表） + `md-reader-syncer-v2.abp`（同步器，导入 AstroBox 即可）

> 正式发布包使用 `sign/` 下的个人证书签名；私钥仅保存在本地，已加入 `.gitignore`，请自行做好备份。

---

## 功能

### 阅读

- 纯黑背景 + Vela 深灰卡片风格；顶部居中时间、返回箭头 `‹` 与右上角 `...` 菜单，均跟随字体明暗。
- **分章阅读**：按 `h1`～`h3` 自动分章，目录带 `1 / 1.1 / 1.1.1` 层级编号；章末有「下一章」按钮，触底继续上滑或转表冠也能翻章。
- **平铺阅读**：整篇连续滚动，目录仍然有效。
- 自动记录阅读位置，按章节 + 章内比例恢复；目录高亮当前章，阅读进度显示在菜单页。
- 虚拟滚动 + 有界切片窗口（最多 24 个单元），只保留视口与相邻切片，滚动离开即释放。
- 支持标题、段落、引用、代码块、表格、列表、任务清单、链接、加粗/斜体/删除线、分割线与文末「完」标记；图片显示占位说明。
- **多屏适配**：设计宽度 480 等比缩放，运行时读取屏幕宽高与形状动态计算页面高度与正文可视区，圆屏/胶囊屏自动内缩安全区。已覆盖 Redmi Watch 5/6（432×514）、466×466 / 480×480 圆屏手表、336×480 矩形手环、192×490 胶囊手环。

### 设置

| 页面 | 选项 |
| --- | --- |
| 字体设置 | 字号：小 / 中 / 大；字体明暗：白、亮灰、中灰、暗灰、深灰（含预览；彩色文字按档位一起变暗） |
| 阅读设置 | 分章/平铺模式、首次打开正文/目录、再次打开续读/从头、滚动缓存（小/中/大/超大，默认小）、息屏时长（15s/30s/1m/2m/5m/跟随系统，默认 15s）、显示时间开关 |
| 主页设置 | 排序方式：最新上传（默认）/ 最近阅读 / 名称；排序方向：正序 / 倒序（默认倒序） |
| 关于 | 应用名称、版本、文档格式、作者与 GitHub 仓库 |

内置使用说明与语法示例在 [`docs/`](docs/) 中，改完执行 `npm run docs` 会重新生成到 `src/common/books/`。

### 书架与删除

- 内置文档（使用说明、语法示例）与同步文档分区标识。
- 阅读页菜单可删除任意文档；同步文档删除后不可恢复，内置文档可在「设置 → 阅读设置」底部恢复。

### 同步器

- Rust WASM 插件，适配 AstroBox V2（`api_level: 2`、`wasi_version: 2`）。
- 选择 `.md` / `.txt` 后分片发送（每片 3072 字符，最多约 20 万字符），手表自动打开同步页显示进度。
- 深色卡片界面，带进度条、取消发送、可折叠运行日志；底部有小号灰色「支持作者」下划线按钮，点击可展开/收起赞赏码。
- 赞赏码已裁切压缩为 **240×240、16 色 PNG（约 9KB）**，按需解码为 data URI 显示，避免占用大量内存。

---

## 安装

### 1. 手表端

1. 用 AstroBox 连接手表。
2. 安装构建产物 `dist/io.github.yoser_s.md_reader.1.0.rpk`（或发布页附件）。
3. 安装后在手表应用列表打开「MD阅读」。

### 2. 同步器

1. 在 AstroBox 中导入插件包 `md-reader-syncer-v2.abp`。
2. 打开插件，选择 Markdown 文件并点击「发送到手表」。
3. 保持手表靠近，等待手表端同步页完成即可。

---

## 仓库结构

```text
src/                 手表端快应用（Vela .ux）
  common/            文档解析、排版、分章、屏幕适配、预置文档与图标
  pages/             书架、阅读、同步、设置及其二级页面
docs/                内置使用说明与语法示例源文件
scripts/             生成内置文档、整理调试/正式 rpk 文件名
syncer-v2/           AstroBox V2 同步器（Rust WASM）
  src/ui.rs          深色界面与赞赏码展示
  assets/            压缩后的赞赏码图片
syncer/              旧版 Node 同步器源码（留档）
```

---

## 构建

环境：Node.js、Rust 1.93.1（安装 `wasm32-wasip2` 目标）。

```bash
# 手表端
npm install
npm run docs          # 生成内置 guide / demo
npm run build         # 调试构建：dist/io.github.yoser_s.md_reader.1.0.rpk（自动去掉 .debug）
npm run release       # 正式签名构建：同步产出 dist 与 downloads 下的正式包

# 正式签名证书（首次构建前）
# 使用官方文档命令生成 sign/private.pem 与 sign/certificate.pem，例如：
# openssl req -newkey rsa:2048 -nodes -keyout sign/private.pem -x509 -days 3650 -out sign/certificate.pem

# 同步器
cd syncer-v2
powershell -ExecutionPolicy Bypass -File .\build.ps1
# 产出 syncer-v2/dist/md-reader-syncer-v2.abp
```

---

## 说明

- 主要目标设备为 Redmi Watch 6 / Vela，设计宽度 480，包名 `io.github.yoser_s.md_reader`；同时适配圆屏/矩形手表与矩形/胶囊手环。
- 多尺寸界面可用官方 Vela 模拟器（`aiot start` / AIoT-IDE）的 466×466、自定义 432×514、336×480、192×490 模拟器验证。
- 图片不加载网络资源；HTML 标签会被忽略，只保留文字；代码块无语法高亮。
- 真机日志可通过「小米运动健康 → 我的 → 关于 → Debug → 拉取固件日志」获取，再在日志中搜索 `io.github.yoser_s.md_reader` 或 `[阅读]`。
