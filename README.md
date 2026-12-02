# RUN-LITE

RUN-LITE 是一个本地优先的桌面 AI Agent：左边是会话与工作区，中间是对话 / 编辑器，右边是计划、文件、上下文、子智能体和用量。它把模型调用、工具执行和文件读写都放在本机完成，配置与会话默认也保存在本地。

## 目录

```
arca/
├─ desktop/            Electron 主进程、preload、窗口图标
│  ├─ main.mjs         启动 runtime、窗口/托盘/标题栏拖动
│  ├─ preload.cjs      对页面暴露窗口控制
│  └─ icons/           应用图标（ico/png）
├─ runtime/            本地服务
│  ├─ server.mjs       HTTP/SSE、会话、工具编排、目标与用量
│  ├─ tools.mjs        文件、命令、搜索等基础工具
│  ├─ explore.mjs      glob/grep
│  ├─ web.mjs          web_fetch/web_search
│  ├─ context.mjs      billion-context 式压缩/检索/恢复（本地引擎）
│  ├─ memory.mjs       项目记忆：AGENTS.md / ARCA.md 沿目录注入
│  ├─ bili.mjs         billion-context 子进程：启动、隧道、统计
│  ├─ providers.mjs    模型接入、流式解析、按模型调优
│  ├─ plugins.mjs      本地插件加载
│  └─ usage.mjs        用量账本
├─ plugins/            内置插件源码（首次启动铺到 data/plugins）
│  └─ run-lite-ops/    ops_bash / ops_grep / ops_glob / ops_inspect_local_file
├─ vendor/
│  └─ billion-context/ billion-context 引擎（打包时带上）
├─ shell/              React + Vite + Monaco 界面
│  ├─ src/
│  └─ dist/            构建产物（不提交）
├─ scripts/            开发与检查脚本
├─ data/               本机数据（不提交：config/sessions/usage/electron）
├─ launch.bat          开发版启动
└─ package.json        dev/build/package 脚本与 electron-builder 配置
```

## 技术文档

- `docs/技术文档.md`：模块 / 函数 / HTTP 路由 / 配置项 / 按钮级说明与代码行号（2026-11-28 快照）。
- `docs/line-index.md`：自动生成的文件快照、路由、工具、组件、SSE 行号索引。
- `docs/buttons.md`：自动生成的全部按钮清单（176 个，含起止行、组件、文字、onClick、disabled）。
- 源码改动后重新对齐：`node docs/line-index.mjs --out docs/line-index.md`、`node docs/buttons.mjs --out docs/buttons.md`。

## 开发运行

```bash
npm run setup        # 安装 shell 与 desktop 依赖
npm run build        # 构建前端
npm run dev          # 同时起 runtime 与 vite（开发调试）
```

或者构建后直接启动桌面窗口：

```bash
npm run build
launch.bat
```

## 数据位置

- 开发版：`arca/data/`
  - `config.json` 模型地址、模型名、API Key、预设等
  - `sessions.json` 会话
  - `usage.json` 用量账本
  - `plugins/` 本地插件
  - `bili/` billion-context 的配置、会话与日志（切到 bili 引擎后才有）
  - `electron/` Electron 缓存与日志
- 安装版/便携版：可执行文件同级的 `data/` 目录（不写系统 AppData）
- 设置页里也可以改工作区；会话按工作区归类，新建会话会带当前工作区。

## 打包 EXE

```bash
npm install
npm run package
```

产物在 `release/RUN-LITE-Setup-0.1.0.exe`，是带安装向导的安装包：

- 安装向导可以选择安装目录（例如 `D:\RUN-LITE`），数据写在安装目录的 `data/`
- 未做代码签名，Windows 可能提示“未知发布者”，选择“仍要运行”即可
- 目标机器不需要安装 Node.js

只生成解包目录（便于排查）：

```bash
npm run package:dir
```

## 更新与发布

安装版（NSIS 装出来的那个）内置了 `electron-updater`，更新源是 GitHub Release：`run666888/run-lite`。

客户端这边：

- 启动 8 秒后静默查一次有没有新版本，有就只把版本号挂出来，不擅自下载。
- 设置 → 通用 → **版本与更新** 里点「检查更新」：发现新版会立刻开始下载并显示进度，下载完按钮变成「重启并安装」，点一下就地升级。
- 托盘右键菜单里也有「检查更新」，等于同一个入口。
- 网页版没有这段（桥不存在，那一行会说明）；便携版 zip 也不走自动更新，直接下新 zip 覆盖即可。

发布一个新版本：

```bash
npm run release -- patch        # 补丁号 +1 再发布；minor / major / 0.2.0 同理
npm run release                 # 用当前版本发布
npm run release -- --verify     # 只校验线上 Release，不构建不打包
```

脚本（`scripts/release.mjs`）按顺序做四件事：bump `package.json` 与 `desktop/package.json` → 构建前端 → electron-builder 打 NSIS 包并上传 → 用 `gh` 校验 Release 资产（缺 `latest.yml` / `.blockmap` / exe 就补传，同名草稿 Release 清掉，还是草稿就放出去并设为 Latest）。凭据方面 `gh auth status` 登录过就行，脚本会把 `gh auth token` 喂给 electron-builder；也可以在环境里放 `GH_TOKEN`。

已经装了 0.1.3 及以后版本的人，下次检查就能一键更新；**0.1.2 及更早的版本里没有更新模块**，那批用户需要手动装一次 0.1.3，之后才会自动收到后面的版本。

更新源是公开仓库，客户端不携带任何 token；想换私有源或自己的服务器，把 `package.json` 里 `build.publish` 换成 `generic`（例如 `{"provider":"generic","url":"https://your.host/runlite/"}`）即可，注意 `latest.yml`、`RUN-LITE-Setup-x.y.z.exe`、`.exe.blockmap` 三个文件都要传，而且旧版本的这三个文件别删——见下一节。

### 差量下载的边界

`electron-updater` 在 NSIS 上的差量规则是这样的：新版 blockmap 从本次 Release 下；旧版 blockmap 先找本地缓存（`%LOCALAPPDATA%\run-lite-updater\pending\current.blockmap`），找不到就按「把 URL 里的版本号替换成旧版」的规则去**上一个 Release** 取（`providers/Provider.js:24`），再拿本地缓存的旧安装包做 rsync 式补丁。所以：

- **老 Release 的 `.exe.blockmap` 不要删**，删掉那批老用户只能全量下载（129 MB 变几个 MB 的差别）。
- 只有「上一次也是应用内下载更新过来的」用户能吃到差量：手动下安装包重装过的，本地没有 `current.exe` / `current.blockmap` 对齐，第一次仍走全量，之后才有。
- 差量校验不过（sha512 对不上）会自动回退全量下载，不会卡死——日志里是 `Cannot download differentially, fallback to full download`。

### 代码签名

目前没有证书：`electron-builder` 打包时打印 `no code signing certificate configured`，安装包和更新包都是「未知发布者」，SmartScreen 会拦一次。要签的话把 PFX 交给 electron-builder：环境变量 `CSC_LINK`（.pfx 路径或 base64）+ `CSC_KEY_PASSWORD`，或者改用 Azure Trusted Signing（`win.azureSignOptions`）。签完 `app-update.yml` 里会带 `publisherName`，客户端 `verifySignature` 才会真正校验发布者；现在这步是跳过的。

## 字体

界面优先使用 `shell/public/fonts` 下的 Anthropic 字体，中文按字体栈回退到 Noto Sans SC；`node scripts/check-fonts.mjs` 可检查是否还有硬编码字体。

## 说明

- 这是个人向的本地 Agent，不包含云端账号体系。
- `data/` 与 `release/` 已在 `.gitignore` 中排除，不会把 API Key 或本机会话上传。

## 上下文引擎

设置 → 模型 → 推理与窗口里可以切换「上下文引擎」：

- **本地**（默认）：`runtime/context.mjs`，压缩块、检索、恢复都在进程内完成。
- **bili**：启动 `vendor/billion-context`（或本机已装的 billion-context）子进程，模型请求经它转发，压缩、检索、交接与提示缓存由 billion-context 负责。它自己会注入 `compress / decompress / search_context / acp_status` 等工具，所以这时 RUN-LITE 不再重复提供这几个工具。

bili 的配置、会话与日志放在 `data/bili/`；运行状态与当前会话的 token / 块数 / 缓存命中可以在右侧「上下文」面板底部看到，也在 `GET /api/engine?session=<id>` 返回。bili 没起来或返回 5xx 时请求会自动退回直连，不会让整个会话不可用。

## 项目记忆

和 Claude Code / Codex 一样，`runtime/memory.mjs` 会沿工作区往上找约定文件，注入到系统提示（子智能体也会拿到精简版）：

- 全局：`~/.arca/AGENTS.md`
- 每级目录：`AGENTS.md`、`ARCA.md`、`.arca/AGENTS.md`

越靠近工作区的文件排在越后面，权重越高；单文件截 12k 字符、总量 24k，文件改动后按 mtime 重新读取。不需要额外开关，写文件即可生效。

## 权限、沙箱与工程工具

- **权限分级**：只读工具（读文件、搜索、`list_dir`、`glob` 等）在「批准」模式下不再逐步确认；写文件和命令仍会弹批准卡。想整类放行就点「总是允许」，`runtime/permissions.mjs` 会把它折算成一条规则写进配置：命令只记前两段（`npm test`、`git status`），写文件只记目录，最多 200 条，随时可以在 `data/config.json` 的 `permissions.always` 里删掉。`permissions.autoRead: false` 可以退回「每个工具都要点」。
- **命令沙箱**：`runtime/sandbox.mjs` 拦明显破坏性的命令（`rm -rf /`、`format`、`diskpart`、`shutdown`、`reg delete`、`curl | sh`、`iex`、fork 炸弹等），并限制超时与输出（默认 120 秒 / 4 MB）；子进程只拿到系统级环境变量，`OPENAI_API_KEY`、`ARCA_*` 这类不会跟着命令跑出去。工作区路径限制仍由原来的 PowerShell 垫片负责。可在 `data/config.json` 的 `sandbox` 里调 `enabled / timeoutMs / outputBytes / denyExtra`。注意这是进程级约束，不是容器级隔离。
- **Git 感知**：工具 `git`（`status / diff / log / branch / show / commit`）直接用 `spawn("git", args)`，不经过 shell；`commit` 会先 `add -A` 再提交，需要一句 `message`。
- **测试闭环**：工具 `run_tests` 自动认出 `npm test` / vitest / jest / pytest / cargo / go，也可以直接给 `command`；返回通过和失败的数量、失败用例名和输出末尾，模型不用自己猜测试命令。
- **无头模式**：`npm run headless -- "要做的事"`（等价 `node runtime/cli.mjs`）。常用参数：`--mode ask|approve|auto`、`--drive once|task|create|plan`、`--workspace`、`--yes`（自动批准工具）、`--json`、`--quiet`、`--think`、`--session`、`--port`、`--no-start`。退出码 0 完成 / 1 出错 / 2 需要人拍板；运行时没起时会自动拉起一个，和界面共用同一份会话与用量账本。

## QQ 通知（NapCat / OneBot 11）

`runtime/qq.mjs` 把运行时装在 NapCat 上，走的是 OneBot 11 的 HTTP 接口，不额外装依赖。设置页「QQ 通知」里填三项：

- **地址**：NapCat 里新建的「HTTP 服务端」，默认 `http://127.0.0.1:3000`。
- **token**：那边设的 token，会以 `Authorization: Bearer …` 发出。
- **白名单**：允许说话的 QQ 号，空格或逗号分开。名单为空等于谁都不处理。
- **管理员号（owner）**：白名单里的号默认只是 member（独立目录、QQ 沙箱、按 QQ 通道的审批策略走）；列进这一栏的号才是 owner：免审批，还能用管理员命令。
- **反向上报校验串**（可选）：想让 QQ 里发一句话就开一个回合，把 NapCat 的「HTTP 客户端」上报地址指向 `http://127.0.0.1:3871/qq/event`，这里的值要和那边填的一致；配置了就会比对 `Authorization`。
- **QQ 通道的工作区**：每个 QQ 号在这里各占一个子文件夹（`<目录>\<QQ 号>`），QQ 对话默认就落在自己的号目录里，不需要主工作区也能读写。留空时落到 `data\qq` 下。想让某个 QQ 对话用别处的文件夹（例如主工作区），在对话右下角点「QQ-Lite → 这个对话的文件放在哪」换过去，换过之后重启不会被弹回。侧栏里这些会话统一归在「QQ-Lite」一栏。
- **完全允许**：默认开。手机上弹不出审批卡，等确认等于卡死；关掉后退回「推一条消息、QQ 里回 1 / 2」的审批方式。owner 号不受这个开关限制，始终免审批。
- **QQ 通道沙箱**：只作用在 QQ 这条通道上（危险命令拦截、子进程环境清洗、超时与输出上限），桌面那边仍用自己的 `sandbox` 配置。

行为：

- 「批准」模式下需要拍板的步骤会推一条 QQ（工具名 + 摘要）。在那个号里回 `1` 允许、`2` 拒绝，等于在界面上点按钮；开着「完全允许」时不会等，直接执行。
- 从 QQ 发起的回合做完，会把回复原样推回；关掉「回推」只保留拍板。
- **两端实时同步**：一个会话的事件只有一条总线（`runtime/hub.mjs`）。QQ 回合开始后，桌面端会实时看到同一份思考、工具、正文，侧栏也会自己冒出这个会话；桌面发消息时，QQ 那边先收到一条 `【桌面】` 前缀的简报，回合过程和结果照旧回推。桌面端挂的是 `GET /api/sessions/:id/stream`（SSE，`hello` 先给整份会话，之后是 `started / token / think / tool / … / done`，15 秒一个心跳），当前会话、正在跑或等拍板的会话都会挂着，所以刷新页面不会漏状态。
- 每个 QQ 号对应一个会话（标题形如 `QQ · 10001`，列表里带 QQ 标记），在界面里也能直接打开看历史、接着聊。
- 用量面板按入口分开算：「桌面入口」与「QQ 通道」各一张卡片，总量仍是两者之和。
- 模型可以用 `qq_send` 工具主动指定收件人发消息（`userId` + `text`），不局限于回给刚发消息的人。
- 设置页「NapCat 服务」可以直接启动 / 重启 / 停止 NapCat、打开它的 WebUI：起停等于提权跑一次注入，会弹 UAC，点「是」之后自动带上配置里的快速登录号；状态靠端口和 `/get_login_info` 探测，每 15 秒刷一次。
- NapCat 没开、地址写错、token 不对时只在设置页报错，不影响本地对话。`POST /api/qq/test`（设置页「发一条测试」）用当前配置发一条消息，验证地址 + token + 白名单三件事。

### 管理员命令（只有 owner 号能用）

在 QQ 里给机器人发这些命令，回复会私聊发回：

| 命令 | 作用 |
| --- | --- |
| `/help` | 列出全部命令 |
| `/model [名字]` | 看 / 换模型（从设置里的模型清单里选） |
| `/drive [once\|task\|create\|plan]` | 看 / 换驱动 |
| `/engine [on\|off]` | 看 / 切 billion-context 引擎 |
| `/approve [on\|off]` | 免审批开关 |
| `/allow add\|remove <号>` | 改白名单 |
| `/role <号> owner\|member` | 调某个号的角色（已经存在的会话工作区也跟着改） |
| `/qq [on\|off]` | QQ 桥开关 |

member 号发斜杠命令会收到「这个号没有管理员权限。要改设置，让主人发 /help。」；白名单外的号仍然连回合都不会开。

提醒：NapCat 属于第三方协议端，腾讯的条款不允许，建议用小号、低频使用，别把 3000 / 6099 端口暴露到公网。

## 上下文计量与自动压缩

- 「上下文」面板的百分比 = 可见 token / 窗口。可见 token 里现在包含系统提示、工具定义、摘要块和工具结果（以前只算消息正文，所以长期显示 0%）。
- 切到 bili 引擎后，面板改用 bili 自己统计的 `contextTokens / contextWindow`，百分比和引擎的压缩时机一致。
- 本地引擎在压力到 92% 时自动把最老的一段收成摘要块（保留最近 4 条和当前问题），原文仍可 `decompress` / `restore` 找回。
- 子智能体最多跑 24 轮；轮次多了会先把较早的工具结果收短，最近的保持原样，避免长任务把窗口撑满。

## 插件

`plugins/` 下的目录在第一次启动时复制到 `data/plugins/`，之后以数据目录为准（升级不会覆盖你改过的插件）。内置的 `run-lite-ops` 提供四件套：

- `ops_bash`：在工作区里跑 Bash，超时与输出都有上限
- `ops_grep`：正则搜索，支持 `!` 排除、`count` / `files_with_matches` 模式
- `ops_glob`：按 `*` / `**` 找文件
- `ops_inspect_local_file`：按行号或 hex 分段读文件

## 查看器

- Markdown：默认渲染预览，可切回源码编辑。渲染走 `marked`（GFM 全开：表格、标题、链接、引用、分隔线、任务列表）+ DOMPurify 净化；代码块右上角有「复制」按钮。
- 公式：`$...$` 行内、`$$...$$` 块级，KaTeX 排版（`shell/src/markdown.tsx`）。先渲染成占位符、净化后再回填，避免 MathML 被净化器改写；出错时显示红色源码而不是整段失败。正文里成对的美元符号（如价格）可能被误判成公式，需要时用反斜杠转义。
- Word：.docx 直接排版预览，.doc 旧格式交给系统程序。
- PDF：使用 Electron 内置 PDF 查看器。
- 图片/视频/音频直接预览；PPTX/XLSX 交给系统程序。
- 「打开方式」下拉：在编辑器、系统默认程序之外，还列出这台机器上真装了的、能开该类型的程序（VS Code、Cursor、Notepad++、Typora、Word/Excel/PowerPoint、Edge/Chrome、画图、照片、VLC、7-Zip），以及「在文件管理器里打开」。程序探测在 `runtime/openers.mjs`：先查常见安装路径（含各盘符根目录），Office 走注册表 App Paths；菜单挂在 body 上（portal + fixed 定位），不再被消息列表的 `overflow` 裁掉。

## 许可

本项目以 **Apache License 2.0** 开源，版权归 run666888 所有（见 `LICENSE` 与 `NOTICE`）。
Apache-2.0 意味着你可以自由使用、修改、分发（含商用），但需要保留版权与许可声明、
标注你改过的文件；同时本项目向你授予一份专利许可，并附带专利报复条款——
如果你用专利起诉本项目，这份许可会自动终止。

第三方组件与字体的许可见 `NOTICE`。其中 `shell/public/fonts` 里的 Anthropic 字体
只用于本地渲染，不属于 Apache-2.0 授权范围。

