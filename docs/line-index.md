# arca 行号索引（自动生成）

生成时间：2026-11-28T11:14:11.852Z

行号按 `split("\n")` 计算，从 1 开始。改动源码后运行 `node docs/line-index.mjs > docs/line-index.md` 重新对齐。

## 文件快照

| 文件 | 行数 | 字节 | SHA256（前 16 位） |
| --- | ---: | ---: | --- |
| `runtime/server.mjs` | 3299 | 130662 | `00f56def48734c4f` |
| `runtime/tools.mjs` | 557 | 24865 | `39381e967f9bc08c` |
| `runtime/context.mjs` | 664 | 27330 | `60b7ae2046c99107` |
| `runtime/explore.mjs` | 198 | 6820 | `c1c6eb46e6713265` |
| `runtime/git.mjs` | 229 | 9273 | `2ead6154d626a103` |
| `runtime/tests.mjs` | 215 | 8941 | `3146c9da47309e98` |
| `runtime/web.mjs` | 251 | 9603 | `6bd2c61b8229ea15` |
| `runtime/providers.mjs` | 787 | 32890 | `b841739860b2c054` |
| `runtime/permissions.mjs` | 82 | 3380 | `272dd59276ad547e` |
| `runtime/sandbox.mjs` | 78 | 3689 | `1432942ca86e252e` |
| `runtime/plugins.mjs` | 138 | 4752 | `a0ac5e91a190dd84` |
| `runtime/qq.mjs` | 157 | 5655 | `d3ca122ee468902d` |
| `runtime/bili.mjs` | 348 | 10411 | `5897312b76b321d4` |
| `runtime/cli.mjs` | 332 | 11624 | `4127622283d693e1` |
| `runtime/memory.mjs` | 78 | 2901 | `a5f7aebe7d911fd1` |
| `runtime/usage.mjs` | 306 | 11433 | `27b1b60ee6a39934` |
| `shell/src/api.ts` | 389 | 13003 | `175dbe4d65a23f5d` |
| `shell/src/App.tsx` | 2934 | 115506 | `4a418215866964d9` |
| `shell/src/panels.tsx` | 1978 | 72978 | `63f310144f2db50d` |
| `shell/src/settings.tsx` | 1215 | 53994 | `8bff1bf13913713b` |
| `shell/src/titlebar.tsx` | 177 | 6020 | `ae003548ad19e78e` |
| `shell/src/workspace.tsx` | 303 | 9834 | `c164c34d5919facf` |
| `shell/src/code.tsx` | 472 | 15323 | `4e8e67a09d3dde25` |
| `shell/src/tree.tsx` | 278 | 7935 | `36a7b84928964521` |
| `desktop/main.mjs` | 532 | 17910 | `7a6d0913e3c75930` |
| `desktop/preload.cjs` | 15 | 763 | `2d77f11f644434c6` |

## HTTP 路由（runtime/server.mjs）

| 行 | 方法 | 路径 |
| ---: | --- | --- |
| 2265 | POST | `/shutdown` |
| 2292 | GET | `/health` |
| 2297 | GET | `/config` |
| 2302 | GET | `/engine` |
| 2313 | POST | `/engine` |
| 2324 | POST | `/qq/event` |
| 2359 | POST | `/qq/test` |
| 2369 | PUT | `/config` |
| 2559 | POST | `/models` |
| 2585 | POST | `/config/test` |
| 2615 | POST | `/files` |
| 2631 | 动态 | `^/files/([A-Za-z0-9-]{6,64})` |
| 2637 | GET | `/files` |
| 2647 | GET | `/raw` |
| 2698 | POST | `/open` |
| 2733 | GET | `/files/find` |
| 2795 | GET | `/file` |
| 2834 | PUT | `/file` |
| 2863 | GET | `/dirs` |
| 2890 | POST | `/dirs` |
| 2924 | GET | `/plugins` |
| 2929 | POST | `/plugins/refresh` |
| 2935 | POST | `/plugins/install` |
| 2971 | 动态 | `^/plugins/([^/]+)` |
| 3006 | GET | `/usage` |
| 3011 | GET | `/sessions` |
| 3017 | POST | `/sessions` |
| 3038 | 动态 | `^/sessions/([^/]+)` |
| 3072 | 动态 | `^/sessions/([^/]+)/goal` |
| 3102 | 动态 | `^/sessions/([^/]+)/context/([^/]+)/restore` |
| 3126 | 动态 | `^/sessions/([^/]+)/handoff` |
| 3188 | 动态 | `^/sessions/([^/]+)/decide` |
| 3210 | 动态 | `^/sessions/([^/]+)/answer` |
| 3229 | 动态 | `^/sessions/([^/]+)/messages` |

## 工具定义

| 文件 | 行 | 工具 id | risk |
| --- | ---: | --- | --- |
| `runtime/tools.mjs` | 16 | `list_dir` | read |
| `runtime/tools.mjs` | 50 | `read_file` | read |
| `runtime/tools.mjs` | 93 | `search_text` | read |
| `runtime/tools.mjs` | 147 | `write_file` | write |
| `runtime/tools.mjs` | 188 | `replace_text` | write |
| `runtime/tools.mjs` | 235 | `run_command` | write |
| `runtime/explore.mjs` | 72 | `glob` | read |
| `runtime/explore.mjs` | 119 | `grep` | read |
| `runtime/web.mjs` | 158 | `web_fetch` | read |
| `runtime/web.mjs` | 202 | `web_search` | read |
| `runtime/context.mjs` | 16 | `compress` | write |
| `runtime/context.mjs` | 43 | `decompress` | read |
| `runtime/context.mjs` | 65 | `search_context` | read |
| `runtime/context.mjs` | 85 | `acp_status` | read |
| `runtime/context.mjs` | 106 | `compress` |  |
| `runtime/git.mjs` | 99 | `git` | write |
| `runtime/tests.mjs` | 168 | `run_tests` | write |

## 前端组件（shell/src）

| 文件 | 行 | 导出 |
| --- | ---: | --- |
| `shell/src/api.ts` | 162 | `rawUrl` |
| `shell/src/App.tsx` | 177 | `App` |
| `shell/src/panels.tsx` | 53 | `PlanPane` |
| `shell/src/panels.tsx` | 96 | `FilePane` |
| `shell/src/panels.tsx` | 178 | `GoalPane` |
| `shell/src/panels.tsx` | 301 | `ContextPane` |
| `shell/src/panels.tsx` | 548 | `SkillsPane` |
| `shell/src/panels.tsx` | 592 | `ModelPane` |
| `shell/src/panels.tsx` | 648 | `GaugeBadge` |
| `shell/src/panels.tsx` | 658 | `ToolView` |
| `shell/src/panels.tsx` | 741 | `ProcessGroup` |
| `shell/src/panels.tsx` | 796 | `AgentsPane` |
| `shell/src/panels.tsx` | 955 | `UsagePane` |
| `shell/src/panels.tsx` | 1058 | `Mosaic` |
| `shell/src/panels.tsx` | 1088 | `Think` |
| `shell/src/panels.tsx` | 1107 | `QuestionCard` |
| `shell/src/panels.tsx` | 1220 | `QuickIcons` |
| `shell/src/panels.tsx` | 1259 | `IconsEditor` |
| `shell/src/panels.tsx` | 1467 | `ModePane` |
| `shell/src/panels.tsx` | 1743 | `SkillsManager` |
| `shell/src/panels.tsx` | 1850 | `PluginsPane` |
| `shell/src/settings.tsx` | 64 | `Settings` |
| `shell/src/titlebar.tsx` | 16 | `TitleBar` |
| `shell/src/workspace.tsx` | 7 | `recentWorkspaces` |
| `shell/src/workspace.tsx` | 17 | `rememberWorkspace` |
| `shell/src/workspace.tsx` | 23 | `shortPath` |
| `shell/src/workspace.tsx` | 40 | `WorkspacePicker` |
| `shell/src/code.tsx` | 27 | `kindOf` |
| `shell/src/code.tsx` | 37 | `isText` |
| `shell/src/code.tsx` | 62 | `Viewer` |
| `shell/src/tree.tsx` | 11 | `WorkspaceTree` |
| `shell/src/tree.tsx` | 235 | `formatSize` |
| `shell/src/tree.tsx` | 241 | `shortName` |

## API 客户端（shell/src/api.ts）

| 行 | 函数 |
| ---: | --- |
| 25 | `listSessions` |
| 31 | `createSession` |
| 44 | `updateSession` |
| 54 | `renameSession` |
| 64 | `deleteSession` |
| 69 | `getUsage` |
| 75 | `patchGoal` |
| 88 | `restoreContext` |
| 96 | `uploadFile` |
| 113 | `getHandoff` |
| 119 | `handoffSession` |
| 129 | `listFiles` |
| 137 | `findFiles` |
| 145 | `readFile` |
| 151 | `writeFile` |
| 162 | `rawUrl` |
| 167 | `openExternal` |
| 176 | `listDirs` |
| 182 | `createDir` |
| 192 | `listPlugins` |
| 198 | `installPlugin` |
| 208 | `togglePlugin` |
| 218 | `removePlugin` |
| 224 | `getEngine` |
| 230 | `setEngine` |
| 240 | `getConfig` |
| 255 | `saveConfig` |
| 294 | `testModel` |
| 312 | `answerQuestion` |
| 321 | `testQq` |
| 331 | `decide` |
| 340 | `streamMessage` |
| 380 | `listModels` |

## 服务端 SSE 事件（emit 调用）

| 行 | 事件 |
| ---: | --- |
| 136 | `todos` |
| 180 | `question` |
| 1211 | `subagent` |
| 1560 | `plan` |
| 1561 | `tool` |
| 1577 | `status` |
| 1748 | `context` |
| 1777 | `think` |
| 1818 | `usage` |
| 1911 | `goal` |
| 2109 | `started` |
| 2114 | `token` |
| 2136 | `warning` |
| 2179 | `done` |
| 3275 | `error` |

