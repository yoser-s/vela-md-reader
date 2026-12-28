# MD 阅读（Xiaomi Vela 快应用）

一个面向 **Redmi Watch 6**（432×514 方形 AMOLED，Vela 系统）的简易离线 Markdown 阅读器，包含两部分：

作者：**yosers_** · GitHub 仓库：<https://github.com/yoser-s/vela-md-reader>

| 部分 | 位置 | 产物 |
| ---- | ---- | ---- |
| 手表端快应用（rpk） | 仓库根目录 `src/` | `dist/com.mdreader.watch.debug.1.7.0.rpk` |
| 同步器（AstroBox **V2** 插件，WASM） | `syncer-v2/` | `dist/md-reader-syncer-v2.abp`（及 `syncer-v2/dist/`） |
| 旧版 V1 JS 插件（已废弃，AstroBox V2 无法安装） | `syncer/` | 仅作历史参考，**不要**再导入 |

整体架构、握手与分块传输模型参考了成熟的 **弦电子书**（`youshen2/com.bandbbs.ebook` 及其安卓同步器）与 **喵喵电子书** 生态（`BandBBS-Vela-Dev/com.bandbbs.ebook`、`leset0ng/com.bandbbs.ebook-AstroBox`），文档内容与解析、渲染逻辑为本项目独立实现。

## 功能

- 整体背景改为纯黑 `#000000`（manifest `display.backgroundColor` 与各页面底色），卡片保持 Vela 深灰圆角；关于页精简为应用名称、版本、文档格式、作者 `yosers_`、GitHub 仓库 `yoser-s/vela-md-reader`；内置使用说明改写为面向普通用户的简明版本
- 书架页：内置文档 + 通过同步器推送的文档（保存在 `internal://files/books/`），显示每篇的阅读进度
- 应用图标：`src/common/logo.png` 更新为圆形透明角图标（黑底 + 蓝色圆环 + 白色 MD，Vela 官方蓝风格）
- 书架页：右上角「设置」进入精简后的设置主页（字体设置 / 阅读设置 / 主页设置 / 同步文档 / 关于，仅保留图标 + 标题）；**主页设置**二级页只有「排序方式」（最新上传 / 最近阅读 / 名称，默认最新上传）和「排序方向」（正序 / 倒序，默认倒序）两组按钮，无说明文字；书架支持隐藏内置文档
- 字体设置（v1.7.0 独立二级页）：字号（小 / 中 / 大）与字体明暗（白 `#FFFFFF`、亮灰 `#D1D1D6`、中灰 `#AEAEB2`、暗灰 `#7C7C80`、深灰 `#48484A` 共 5 档，默认白，含预览）；正文 / 标题 / 引用 / 代码 / 表格 / 文末「完」/ 顶部时间使用 `textColor`；**彩色文字保留色相并按同档变暗**：链接蓝、行内代码青、列表标记蓝 / 已完成绿由 `BRIGHT_PALETTES` 提供 5 档色板（链接下划线、删除线保留；删除线与图片占位继承 `textColor`）；**阅读页顶部返回箭头、文件名标题、副标题也跟随 `textColor`**；顶部右上角菜单按钮由蓝色胶囊改为与文字同色的 `...`
- 阅读设置（v1.7.0）：新增「息屏时长」（15 秒 / 30 秒 / 1 分钟 / 2 分钟 / 5 分钟 / 跟随系统，默认 15 秒；使用 `brightness.setKeepScreenOn(true)` + JS 空闲定时器，到点释放常亮并 `wakeScreenOn({ screenOn: false })`，滑动/转表冠只重置 JS 定时器）与「显示时间」开关（默认显示）
- 阅读页顶部时间（v1.7.0）：利用页头 28px 状态条在**顶部水平居中**显示当前 `HH:MM`（避开屏幕圆角），每 10 秒刷新，颜色跟随字体明暗，可隐藏
- 阅读性能（v1.7.0 二次修订）：彻底取消预排版/缓存非当前章节（`layoutCache`、`preloadChapter` 全部移除），切章时先断开旧 `layout` 再排版当前章，只保留当前章排版；挂载窗口上限进一步降到 **24 个单元**（后 2 前 4 基础预加载，随阅读方向最多后 6 前 10），接近边缘才平移并立即释放远端切片，在缓冲外离屏挂载新切片；窗口平移后合并到滚动停顿 600ms 调用一次 `global.runGC()`；取消每个 `<span>` 上的内联颜色绑定，普通文字继承所在文本行的 `textColor`，彩色行内文字改为静态亮度色板类（`slinkb0..4` / `scb0..4`）避免动态样式绑定；退出阅读页清空排版/章节/节点引用并 `runGC`；息屏改为 `brightness.setKeepScreenOn(true)` + JS 空闲定时器，到点 `setKeepScreenOn(false)` / `wakeScreenOn(false)`，滚动只重置 JS 定时器，不再反复调用 `wakeScreenOn(true, timeout)`
- 阅读设置二级页：阅读模式（分章阅读 / 平铺阅读）、打开方式（首次打开显示正文/目录、已读再次打开接着阅读/从头开始）、滚动缓存（小 / 中 / 大 / 超大，**默认「小」= 视口上方 220px、下方 400px** 以优先保证加载与滚动流畅）、息屏时长、显示时间、恢复内置文档入口（字号已移至「字体设置」）
- 阅读页（v1.5.0 官方 Vela 风格）：纯黑底 + 深灰圆角卡片 + 蓝色强调；顶部标题左对齐，仅保留返回、书名与右上角 `...` 菜单按钮（不再使用亮蓝胶囊，箭头/书名/`...` 颜色均跟随字体明暗）；**阅读进度与当前目录位置不再显示在正文页，集中放到菜单页顶部的进度卡片里**（百分比、章节位置、进度条）；菜单内含目录 / 设置 / 返回书架 / 删除文档（同步文档删除文件；内置文档从书架隐藏并在阅读设置里可恢复）
  - v1.4.0：目录编号改为层级编号 `1`、`1.1`、`1.1.1`；新增**平铺阅读模式**（整篇连续滑动，不再分章渲染，目录仍可跳转到对应标题位置，并随滚动高亮当前章节）；`layout.js` 返回 `blockPos` 记录每个原始块在扁平排版中的位置供目录锚点定位；滚动缓存四档可调；支持删除同步文档
  - v1.3.0 起**按标题分章 + 目录**：`chapters.js` 把 Markdown 的一到三级标题切成章节并生成目录；打开文档只排版当前章节，章末有「下一章」按钮，触底后继续上拉（累计回弹 ≥100px）或继续转动表冠（累计 ≥42 刻度）也会翻到下一章，进入新章节后 0.9s 冷却防误触；阅读位置按「章节 + 章内比例」精确记录（平铺模式按全文比例记录）
  - v1.2.0 起**预排版 + 虚拟滚动**：`layout.js` 先按字形宽度把正文预折行、算出每个渲染单元的精确高度，滚动时只渲染视口上下缓冲范围内的单元（默认缓存档位下每章通常约 10 个单元、平铺模式约 14 个单元），上下用占位块补齐总高度；进度条刷新按 120ms 节流，快速滑动不再全量重绘、不卡顿不重启
- 同步页：同步器发起连接时手表自动跳转；显示等待 / 已连接 / 接收进度 / 完成 / 失败状态，同步期间屏幕常亮
- AstroBox V2 同步器插件（v1.3.0 UI 重构，适配 AstroBox 深色宿主）：去掉与宿主重复的标题/副标题；状态圆点行；深色圆角「已选文档」卡片（`#1C1C1E` 底 + `#2C2C2E` 描边，文件名/大小/字符数）；进度条仅在发送中显示（深色轨 + 蓝填充）；选择/更换文件为深灰白字按钮，发送为蓝色白字主按钮（禁用暗蓝而非半透明），取消发送仅发送中出现；运行日志为深色描边按钮，默认折叠；所有文字与按钮显式指定深色主题配色，修复白底白字问题
- Markdown 支持：一到四级标题（ATX / Setext）、段落、加粗、斜体、删除线、行内代码、链接、图片占位、无序 / 有序 / 嵌套 / 任务列表、引用块、围栏代码块、表格（结构化行：按内容比例分配列宽，表头高亮 + 分隔线 + 逐格折行对齐）、分隔线、HTML 标签忽略、反斜杠转义

## 目录结构

```
├── src/
│   ├── app.ux                  # 启动即注册 interconnect；同步器握手时自动跳到同步页
│   ├── manifest.json           # 包名 com.mdreader.watch，designWidth 480
│   ├── common/
│   │   ├── md.js               # Markdown 解析器（纯 JS，可单独测试；表格输出结构化行）
│   │   ├── layout.js           # 预排版 / 折行 / 表格列宽分配 / 虚拟滚动高度前缀表 / 章末按钮
│   │   ├── chapters.js         # 按标题切分章节、生成目录
│   │   ├── prefs.js            # 共用设置项（字号、字体明暗 5 档、息屏时长预设与存储键）
│   │   ├── logo.png            # 192x192 圆形图标
│   │   └── books/
│   │       ├── index.js        # 内置文档清单
│   │       ├── guide.js        # 由 docs/guide.md 生成
│   │       └── demo.js         # 由 docs/demo.md 生成
│   ├── utils/
│   │   ├── interconn.js        # interconnect 通信封装
│   │   ├── handshake.js        # "__hs__" 握手
│   │   ├── mdReceiver.js       # "file" 模块：分块接收并写入文档
│   │   └── runAsyncFunc.js
│   └── pages/
│       ├── index/index.ux      # 书架
│       ├── reader/reader.ux    # 阅读
│       └── push/push.ux        # 同步
├── docs/                       # 内置文档 Markdown 源文件
├── scripts/build-docs.mjs      # docs/*.md -> src/common/books/*.js
├── syncer-v2/                  # AstroBox V2 同步器插件（Rust → wasm32-wasip2 组件）
│   ├── Cargo.toml
│   ├── manifest.json           # api_level=2 / wasi_version=2 / entry=md-reader-syncer.wasm
│   ├── wit/                    # AstroBox V2 插件 WIT 接口（来自 AstroBox-Plugin-WIT）
│   ├── src/{lib,ui,logger}.rs  # 生命周期/事件入口 + 界面与同步逻辑
│   ├── scripts/build_dist.py   # 构建并打包 .abp
│   └── build.ps1               # Windows 一键构建脚本
├── syncer/                     # 旧版 V1 JS 插件（AstroBox V2 已不支持，仅留档）
└── dist/                       # 构建产物（rpk + abp）
```

## 手表端：构建与安装

```bash
npm install
npm run build        # 生成 dist/com.mdreader.watch.debug.1.7.0.rpk
```

> `npm run release` 需要小米签名证书（`sign/certificate.pem`、`sign/private.pem`），仓库未内置证书，因此默认产出的是 debug rpk，可用于 AstroBox / 表盘自定义工具等安装方式。

安装：用 **AstroBox** 等工具把 rpk 安装到手表（第三方应用），装好后桌面出现「MD阅读」圆形图标（黑底蓝环 + 白色 MD）。

## 同步器（AstroBox V2 插件）：安装与使用

> **为什么之前提示「插件安装失败」**：AstroBox 手机端 2.x（你截图中的 2.2.6）只支持 V2 插件——WASM 组件（`.abp` 包，manifest 要求 `entry: *.wasm`、`wasi_version: 2`、`api_level >= 2`）。旧版 `syncer/` 是 AstroBox V1 的 JS 插件，V2 已不再兼容，所以会被拒绝安装。现在改用 `syncer-v2/` 构建的 V2 插件。

安装包：`dist/md-reader-syncer-v2.abp`（与 `syncer-v2/dist/md-reader-syncer-v2.abp` 相同，zip 根目录含 `manifest.json`、`md-reader-syncer.wasm`、`icon.png`）。

使用步骤：

1. 用 AstroBox 连接手表，确认手表已安装「MD阅读」（`com.mdreader.watch`，即 `dist/com.mdreader.watch.debug.1.7.0.rpk`）
2. 手机 AstroBox → 底部「插件」→ 右上角「＋」→ 选择 `md-reader-syncer-v2.abp` 安装并打开 **「MD 阅读同步器」**
3. 点击「选择 Markdown 文件」挑选 Markdown / 纯文本文件（UTF-8，单篇上限 196608 字符，约 500KB）
4. 点击「发送到手表」：插件会先通过 `thirdpartyapp` 拉起手表端「MD阅读」，然后进行 `__hs__` 握手并分块发送；手表端会自动进入「文档同步」页显示进度
5. 看到「发送成功」后，在手表上返回书架即可看到新文档（带橙色「同步」标记，排在最前）

插件界面（v1.3.0 重构）：页头 + 状态圆点行 + 「已选文档」卡片（文件名、大小与字符数、进度条、「选择/更换文件」按钮）+ 全宽蓝色「发送到手表」主按钮；发送中才出现「取消发送」按钮。取消文件选择、传输中更换文件、超时（握手 15 秒、单次响应 12 秒）都有对应提示。

v1.3.0 将运行日志改为默认折叠，点击底部「查看运行日志」再展开（最新在最后，同时写入 AstroBox 日志 `[MD同步器]`），会显示选文件、设备/应用查找、注册互联、启动手表端、握手收发、`send_begin` 定时器、`begin`/`chunk`/`next`/`done` 等步骤，遇到问题展开截图即可定位。v1.2.1 修复了握手完成后卡在「已连接，准备发送文档...」的问题（`send_begin` 定时器回调里误判 `pending_start` 导致 `begin` 从未发出）。

### 自行构建（Rust → wasm32-wasip2）

本机工具链装在 D 盘（不占 C 盘）：`D:\devtools\rust`（`RUSTUP_HOME=D:\devtools\rust\rustup`，`CARGO_HOME=D:\devtools\rust\cargo`，宿主为 `x86_64-pc-windows-gnu`）。**构建插件必须使用 Rust 1.93.1**（`rust-toolchain.toml` 已固定，且安装了 `wasm32-wasip2` 目标）：更新的 rustc（如 1.101）编译出的 `wasm32-wasip2` 标准库会导入 `wasi:*@0.2.12`，而 AstroBox 宿主（wasmtime 38）只提供 `wasi:*@0.2.6`，安装时会报 `component imports instance wasi:cli/exit@0.2.12, but a matching implementation was not found in the linker`。

```powershell
# 已配置好环境变量时
cd syncer-v2
cargo build --release
python scripts\build_dist.py      # 生成 syncer-v2/dist/ 并打包 .abp，同时复制到根目录 dist/

# 或直接一键（脚本会自动使用 D:\devtools\rust）
.\syncer-v2\build.ps1
```

如需在别的机器重建：安装 Rust 1.93.1（`rustup toolchain install 1.93.1 --profile minimal --target wasm32-wasip2`）+ Python 3，然后执行同样两条命令。
构建后可用 `wasm-tools component wit syncer-v2\dist\md-reader-syncer.wasm` 检查组件导入：WASI 接口应全部是 `@0.2.6`。

## 同步协议（`__hs__` + `file`）

参考弦电子书 / 喵喵电子书的协议形态，按纯文本分块做了简化：

| 方向 | 消息 | 说明 |
| ---- | ---- | ---- |
| 双向 | `{ tag: '__hs__', count, version }` | 计数握手：收到 `count > 0` 视为已连接并回发 `count + 1`（`count >= 2` 后不再回复）；插件拉起应用后延时 0.9 秒发 `count: 0`，未连接前每 2 秒重试，15 秒超时；手表侧 15 秒无消息视为断开（下次发送消息时会重新握手） |
| 同步器 → 手表 | `{ tag: 'file', stat: 'begin', name, total, chars }` | 开始传输，`total` 为块数（每块 3072 字符，最多 64 块） |
| 手表 → 同步器 | `{ tag: 'file', type: 'ready', name }` | 允许开始发块 |
| 同步器 → 手表 | `{ tag: 'file', stat: 'chunk', index, text }` | 第 `index` 块（从 0 递增） |
| 手表 → 同步器 | `{ tag: 'file', type: 'next', index }` | 已收下 `index` 之前的块，请发 `index` |
| 手表 → 同步器 | `{ tag: 'file', type: 'done', name, chars }` | 全部接收并写入 `internal://files/books/<name>` 成功 |
| 任意方向 | `{ stat: 'cancel' }` / `{ type: 'cancelled' }` | 取消 |
| 同步器 → 手表 | `{ tag: 'file', stat: 'list' }` → `{ type: 'list', files }` | 查询已同步文档（预留） |
| 手表 → 同步器 | `{ tag: 'file', type: 'error', message }` | 出错 |

实现要点（沿用参考项目的经验）：

- 同步器每发一块都要等手表确认再发下一块（BLE 通道流控）
- 手表端把各块先保存在内存，最后一块到达后一次性 `file.writeText` 写入 UTF-8 文本，同名校验覆盖
- 手表端每收 10 块调用一次 `global.runGC()` 主动回收内存
- 文件名做路径穿越与非法字符清理，统一 `.md` 后缀，最长 64 字符

## 内置文档怎么改

内置文档随 rpk 打包（Vela 打包器不会把 `.md` 当静态资源原样放进 rpk，所以需要转成 JS 模块）：

```bash
# 编辑 docs/guide.md 或 docs/demo.md 后执行
npm run docs         # 重新生成 src/common/books/guide.js、demo.js
npm run build
```

## 参考项目

- 弦电子书（手表端）：<https://github.com/youshen2/com.bandbbs.ebook>
- 弦电子书（安卓同步器，后闭源，早期代码仍可参考）：<https://github.com/youshen2/com.bandbbs.ebook-android>
- 喵喵电子书：<https://github.com/BandBBS-Vela-Dev/com.bandbbs.ebook>
- 喵喵电子书 AstroBox 插件端：<https://github.com/leset0ng/com.bandbbs.ebook-AstroBox>

## 已知限制

- 图片不加载，只显示 `[图片: 说明]`；表格按列宽比例对齐折行（列很多时每列会较窄）；代码块无高亮
- 一屏能显示完的短章节没有滑动余量，触底上滑不会触发翻章，请用章末按钮或转动表冠翻章；平铺模式没有章末翻章手势，请用目录跳转
- 内置文档删除后只是从书架隐藏（记录在 `md_hidden_builtin`），可在「阅读设置」底部恢复；同步文档删除后无法恢复
- v1.7.0（独立字体设置页：字号 + 字体明暗 5 档且统一作用于全部正文/行内字体；阅读设置新增息屏时长 6 档含跟随系统、阅读页顶部时间显示开关；顶部时间居中显示且颜色随字体明暗；同步器插件 v1.3.0 UI 重构、日志可折叠；修订：取消整章渐进预挂载，改为上限 40 单元的有界滑动窗口，只预加载相邻切片并及时释放远端切片/上一章缓存）已通过 `aiot build` 与 Rust wasm 构建，但**尚未在 Redmi Watch 6 真机上实测**：长时阅读是否仍会重启（内存问题是否根除）、`brightness.wakeScreenOn` 的 `timeout` 行为与跟随系统切换、顶部时间居中观感、深灰字体在 AMOLED 上的可读性、同步器新界面在 AstroBox 手机端的实际渲染效果
- v1.6.0（圆形图标；后台渐进预挂载 + 相邻章节预排版缓存；主页设置精简为排序方式/方向按钮；清理各设置页与菜单说明文字）已通过 `aiot build` 构建，但**尚未在 Redmi Watch 6 真机上实测**后台预加载时段的界面流畅度、切章速度、圆形图标读取与表冠/回弹翻章手感；若触底上滑不触发，可从日志 `[阅读] 触底继续上滑翻章` 与 `[阅读] 触底继续转动表冠翻章` 判断（同时新增 `[阅读] 预排版相邻章节…`、`[阅读] 复用预排版…` 日志）
- 不支持在手表上新建 / 编辑文档（只能通过同步器覆盖同名文档；删除文档请在阅读页菜单操作）
- `aiot release` 需自备小米签名证书；当前提供 debug rpk
- 本项目已通过 `aiot build`（rpk）与 Rust 1.93.1 `wasm32-wasip2` 构建验证；V2 插件已在**电脑版 AstroBox** 上完成安装并成功加载（日志出现 `Calling on_load...` 与 `[MD同步器] 插件已加载 v1.3.0`，组件导入的 WASI 版本 `@0.2.6` 与宿主一致），但**尚未在手机 AstroBox + Redmi Watch 6 真机上验证完整同步链路**；如遇问题可结合 AstroBox 日志 `[MD同步器]` 与手表日志 `[握手]`、`[接收]`、`[同步页]` 排查
- 同步器界面里的「选择 Markdown 文件」不限制扩展名（任意 UTF-8 文本均可，非文本会提示错误）；手表端会自动清洗文件名并补 `.md` 后缀
- 旧版 `syncer/` 目录（V1 JS 插件）在 AstroBox V2 上不可安装，请使用 `dist/md-reader-syncer-v2.abp`
