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
│  ├─ context.mjs      billion-context 式压缩/检索/恢复
│  ├─ providers.mjs    模型接入、流式解析、按模型调优
│  ├─ plugins.mjs      本地插件加载
│  └─ usage.mjs        用量账本
├─ shell/              React + Vite + Monaco 界面
│  ├─ src/
│  └─ dist/            构建产物（不提交）
├─ scripts/            开发与检查脚本
├─ data/               本机数据（不提交：config/sessions/usage/electron）
├─ launch.bat          开发版启动
└─ package.json        dev/build/package 脚本与 electron-builder 配置
```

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

## 字体

界面优先使用 `shell/public/fonts` 下的 Anthropic 字体，中文按字体栈回退到 Noto Sans SC；`node scripts/check-fonts.mjs` 可检查是否还有硬编码字体。

## 说明

- 这是个人向的本地 Agent，不包含云端账号体系。
- `data/` 与 `release/` 已在 `.gitignore` 中排除，不会把 API Key 或本机会话上传。

## 查看器

- Markdown：默认渲染预览，可切回源码编辑。
- Word：.docx 直接排版预览，.doc 旧格式交给系统程序。
- PDF：使用 Electron 内置 PDF 查看器。
- 图片/视频/音频直接预览；PPTX/XLSX 交给系统程序。
