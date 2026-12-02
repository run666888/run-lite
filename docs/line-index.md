# arca 行号索引（自动生成）

生成时间：2026-12-01T12:38:15.283Z

行号按 `split("\n")` 计算，从 1 开始。改动源码后运行 `node docs/line-index.mjs > docs/line-index.md` 重新对齐。

## 文件快照

| 文件 | 行数 | 字节 | SHA256（前 16 位） |
| --- | ---: | ---: | --- |
| `runtime/server.mjs` | 4582 | 184556 | `2ea300d7b539bed3` |
| `runtime/tools.mjs` | 698 | 30749 | `d3bb0f228141d249` |
| `runtime/context.mjs` | 679 | 28223 | `15671ed543f20755` |
| `runtime/explore.mjs` | 198 | 6820 | `c1c6eb46e6713265` |
| `runtime/git.mjs` | 229 | 9273 | `2ead6154d626a103` |
| `runtime/tests.mjs` | 215 | 8941 | `3146c9da47309e98` |
| `runtime/web.mjs` | 251 | 9603 | `6bd2c61b8229ea15` |
| `runtime/providers.mjs` | 835 | 35325 | `4caebf8f723585e6` |
| `runtime/permissions.mjs` | 82 | 3380 | `272dd59276ad547e` |
| `runtime/sandbox.mjs` | 107 | 4811 | `5552c9ee752ea29b` |
| `runtime/plugins.mjs` | 159 | 5737 | `f36aeb8cd34cbe78` |
| `runtime/qq.mjs` | 235 | 9420 | `04a9771f208db2c0` |
| `runtime/bili.mjs` | 379 | 12205 | `0aca74b2387c02a2` |
| `runtime/cli.mjs` | 593 | 20837 | `f57badb868ad6729` |
| `runtime/memory.mjs` | 215 | 8074 | `41028fe597e43e9b` |
| `runtime/usage.mjs` | 329 | 12564 | `b0c34089f8f22106` |
| `shell/src/api.ts` | 610 | 21532 | `4bdd91149d0b097d` |
| `shell/src/App.tsx` | 4227 | 176083 | `bedfa3b8feec764c` |
| `shell/src/panels.tsx` | 1930 | 71372 | `2e95e0f398a57716` |
| `shell/src/settings.tsx` | 1688 | 73245 | `4c6799a26892e986` |
| `shell/src/titlebar.tsx` | 177 | 6020 | `ae003548ad19e78e` |
| `shell/src/workspace.tsx` | 430 | 15161 | `3d84f0cfec723ca0` |
| `shell/src/code.tsx` | 533 | 17546 | `f0406a4a3228eb5c` |
| `shell/src/tree.tsx` | 353 | 11169 | `7b476043417aa9c7` |
| `desktop/main.mjs` | 800 | 28759 | `8290d6315f8387aa` |
| `desktop/preload.cjs` | 24 | 1230 | `e91edf9c78a2fb86` |

## HTTP 路由（runtime/server.mjs）

| 行 | 方法 | 路径 |
| ---: | --- | --- |
| 3128 | POST | `/shutdown` |
| 3155 | POST | `/complete` |
| 3173 | POST | `/memory` |
| 3192 | GET | `/health` |
| 3201 | GET | `/config` |
| 3206 | GET | `/engine` |
| 3221 | POST | `/engine` |
| 3232 | POST | `/qq/event` |
| 3274 | POST | `/qq/test` |
| 3290 | GET | `/napcat/status` |
| 3294 | POST | `/napcat/start` |
| 3298 | POST | `/napcat/stop` |
| 3302 | POST | `/napcat/restart` |
| 3306 | POST | `/napcat/open` |
| 3311 | PUT | `/config` |
| 3528 | POST | `/models` |
| 3558 | POST | `/config/test` |
| 3588 | POST | `/files` |
| 3604 | 动态 | `^/files/([A-Za-z0-9-]{6,64})` |
| 3610 | GET | `/files` |
| 3620 | GET | `/raw` |
| 3671 | GET | `/openers` |
| 3685 | POST | `/open` |
| 3747 | GET | `/files/find` |
| 3820 | GET | `/file` |
| 3859 | PUT | `/file` |
| 3888 | GET | `/dirs` |
| 3915 | POST | `/dirs` |
| 3949 | GET | `/skills` |
| 3960 | GET | `/plugins` |
| 3965 | POST | `/plugins/refresh` |
| 3971 | POST | `/plugins/install` |
| 4016 | 动态 | `^/plugins/([^/]+)` |
| 4057 | GET | `/mcp` |
| 4062 | POST | `/mcp` |
| 4074 | 动态 | `^/mcp/([^/]+)/reload` |
| 4091 | 动态 | `^/mcp/([^/]+)` |
| 4111 | GET | `/usage` |
| 4116 | POST | `/tabs` |
| 4123 | GET | `/sessions` |
| 4136 | POST | `/sessions` |
| 4166 | 动态 | `^/sessions/([^/]+)` |
| 4216 | 动态 | `^/sessions/([^/]+)/goal` |
| 4246 | 动态 | `^/sessions/([^/]+)/watch` |
| 4266 | 动态 | `^/sessions/([^/]+)/compact` |
| 4295 | 动态 | `^/sessions/([^/]+)/context/([^/]+)/restore` |
| 4322 | 动态 | `^/sessions/([^/]+)/handoff` |
| 4384 | 动态 | `^/sessions/([^/]+)/decide` |
| 4406 | 动态 | `^/sessions/([^/]+)/review` |
| 4424 | 动态 | `^/sessions/([^/]+)/answer` |
| 4444 | 动态 | `^/sessions/([^/]+)/stream` |
| 4475 | 动态 | `^/sessions/([^/]+)/stop` |
| 4486 | 动态 | `^/sessions/([^/]+)/messages` |

## 工具定义

| 文件 | 行 | 工具 id | risk |
| --- | ---: | --- | --- |
| `runtime/tools.mjs` | 41 | `list_dir` | read |
| `runtime/tools.mjs` | 75 | `read_file` | read |
| `runtime/tools.mjs` | 118 | `search_symbol` | read |
| `runtime/tools.mjs` | 146 | `search_text` | read |
| `runtime/tools.mjs` | 200 | `write_file` | write |
| `runtime/tools.mjs` | 241 | `replace_text` | write |
| `runtime/tools.mjs` | 288 | `remember` | write |
| `runtime/tools.mjs` | 317 | `run_command` | write |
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
| `shell/src/api.ts` | 178 | `rawUrl` |
| `shell/src/api.ts` | 558 | `sessionStream` |
| `shell/src/App.tsx` | 464 | `App` |
| `shell/src/panels.tsx` | 64 | `PlanPane` |
| `shell/src/panels.tsx` | 107 | `FilePane` |
| `shell/src/panels.tsx` | 189 | `GoalPane` |
| `shell/src/panels.tsx` | 312 | `ContextPane` |
| `shell/src/panels.tsx` | 565 | `SkillsPane` |
| `shell/src/panels.tsx` | 609 | `ModelPane` |
| `shell/src/panels.tsx` | 665 | `GaugeBadge` |
| `shell/src/panels.tsx` | 675 | `ToolView` |
| `shell/src/panels.tsx` | 801 | `ProcessGroup` |
| `shell/src/panels.tsx` | 859 | `AgentsPane` |
| `shell/src/panels.tsx` | 965 | `UsagePane` |
| `shell/src/panels.tsx` | 1086 | `Mosaic` |
| `shell/src/panels.tsx` | 1116 | `Think` |
| `shell/src/panels.tsx` | 1135 | `QuestionCard` |
| `shell/src/panels.tsx` | 1225 | `QuickIcons` |
| `shell/src/panels.tsx` | 1280 | `ModePane` |
| `shell/src/panels.tsx` | 1557 | `SkillsManager` |
| `shell/src/panels.tsx` | 1664 | `PluginsPane` |
| `shell/src/panels.tsx` | 1793 | `McpPane` |
| `shell/src/settings.tsx` | 44 | `UpdateBanner` |
| `shell/src/settings.tsx` | 236 | `Settings` |
| `shell/src/titlebar.tsx` | 16 | `TitleBar` |
| `shell/src/workspace.tsx` | 8 | `recentWorkspaces` |
| `shell/src/workspace.tsx` | 18 | `rememberWorkspace` |
| `shell/src/workspace.tsx` | 24 | `shortPath` |
| `shell/src/workspace.tsx` | 41 | `WorkspacePicker` |
| `shell/src/code.tsx` | 29 | `kindOf` |
| `shell/src/code.tsx` | 39 | `isText` |
| `shell/src/code.tsx` | 64 | `Viewer` |
| `shell/src/tree.tsx` | 23 | `WorkspaceTree` |
| `shell/src/tree.tsx` | 310 | `formatSize` |
| `shell/src/tree.tsx` | 316 | `shortName` |

## API 客户端（shell/src/api.ts）

| 行 | 函数 |
| ---: | --- |
| 27 | `announceTab` |
| 37 | `listSessions` |
| 43 | `createSession` |
| 56 | `updateSession` |
| 69 | `renameSession` |
| 79 | `deleteSession` |
| 84 | `getUsage` |
| 90 | `patchGoal` |
| 103 | `restoreContext` |
| 111 | `uploadFile` |
| 128 | `getHandoff` |
| 134 | `handoffSession` |
| 144 | `listFiles` |
| 152 | `findFiles` |
| 161 | `readFile` |
| 167 | `writeFile` |
| 178 | `rawUrl` |
| 183 | `openExternal` |
| 193 | `listOpeners` |
| 199 | `listDirs` |
| 205 | `createDir` |
| 215 | `listPlugins` |
| 221 | `installPlugin` |
| 231 | `togglePlugin` |
| 242 | `removePlugin` |
| 248 | `listMcp` |
| 254 | `addMcp` |
| 270 | `updateMcp` |
| 280 | `reloadMcp` |
| 286 | `removeMcp` |
| 304 | `getEngine` |
| 310 | `setEngine` |
| 320 | `getConfig` |
| 335 | `saveConfig` |
| 385 | `testModel` |
| 403 | `answerQuestion` |
| 412 | `testQq` |
| 423 | `napcatStatus` |
| 429 | `napcatAction` |
| 435 | `shareWatch` |
| 441 | `stopWatch` |
| 446 | `stopSession` |
| 451 | `settleReview` |
| 461 | `rememberNote` |
| 470 | `decide` |
| 479 | `streamMessage` |
| 558 | `sessionStream` |
| 601 | `listModels` |

## 服务端 SSE 事件（emit 调用）

| 行 | 事件 |
| ---: | --- |
| 164 | `todos` |
| 208 | `question` |
| 1627 | `subagent` |
| 2043 | `plan` |
| 2044 | `tool` |
| 2060 | `status` |
| 2169 | `review` |
| 2350 | `context` |
| 2382 | `think` |
| 2430 | `usage` |
| 2508 | `goal` |
| 2756 | `started` |
| 2761 | `token` |
| 2787 | `warning` |
| 2842 | `done` |
| 4533 | `error` |

