# arca 按钮级清单（自动生成）

生成时间：2026-12-01T12:38:15.474Z

共 216 个 `<button>`，行号按 `split("\n")` 计算。onClick 里的表达式即真实处理函数，可据此定位状态与接口。

| 文件:行 | 组件 | 文字 / aria / title | onClick | disabled |
| --- | --- | --- | --- | --- |
| `shell/src/App.tsx:2299-2301` | App | × | `() => removeUpload(file.id)` |  |
| `shell/src/App.tsx:2309-2321` | App | (仅图标) | `—` |  |
| `shell/src/App.tsx:2328-2340` | App | / | `—` |  |
| `shell/src/App.tsx:2420-2429` | App | 添加文件或图片 / aria=添加文件或图片 / title=添加文件或图片（也可以拖进来，或直接粘贴） | `() => fileInputRef.current?.click()` | 是 |
| `shell/src/App.tsx:2430-2440` | App | listening ? "停止语音输入" : "语音输入" / aria=listening ? "停止语音输入" : "语音输入" / title=listenable ? "语音输入" : "这个窗口没有语音服务，浏览器里可以用" | `toggleListen` | 是 |
| `shell/src/App.tsx:2442-2452` | App | 给别的设备看 / aria=给别的设备看 / title=给同一局域网里的另一台设备看这一轮 | `() => void toggleWatch()` | 是 |
| `shell/src/App.tsx:2460-2462` | App | (仅图标) | `() => void copyText("watch", watchCard.urls[0] ?? "")` |  |
| `shell/src/App.tsx:2463-2472` | App | 停止 | `—` |  |
| `shell/src/App.tsx:2478-2492` | App | 运行模式 / title=运行模式 | `—` |  |
| `shell/src/App.tsx:2502-2512` | App | (仅图标) | `—` |  |
| `shell/src/App.tsx:2518-2534` | App | 工作模式：决定这一轮说完之后要不要自己接着做 / title=工作模式：决定这一轮说完之后要不要自己接着做 | `—` |  |
| `shell/src/App.tsx:2538-2549` | App | (仅图标) | `—` |  |
| `shell/src/App.tsx:2555-2569` | App | (仅图标) | `—` |  |
| `shell/src/App.tsx:2574-2584` | App | 管理 | `—` |  |
| `shell/src/App.tsx:2598-2607` | App | (仅图标) | `() => void chooseModel(id, provider.id)` |  |
| `shell/src/App.tsx:2614-2623` | App | (仅图标) | `() => void chooseModel(id)` |  |
| `shell/src/App.tsx:2630-2645` | App | 选择思考深度 / title=选择思考深度 | `—` |  |
| `shell/src/App.tsx:2713-2733` | App | {active.workspaceMissing ? `$ · 不在了` : active.channel === "q | `() => setPickerMove(active)` |  |
| `shell/src/App.tsx:2735-2743` | App | (仅图标) | `() => setPickerDefault(true)` |  |
| `shell/src/App.tsx:2747-2755` | App | busy ? "停止" : "发送" / aria=busy ? "停止" : "发送" | `busy ? stop : undefined` | 是 |
| `shell/src/App.tsx:2801-2811` | App | 去设置 | `—` |  |
| `shell/src/App.tsx:2814-2823` | App | 继续 | `—` |  |
| `shell/src/App.tsx:2826-2837` | App | 重试 | `—` |  |
| `shell/src/App.tsx:2839-2843` | App | 关闭提醒 / aria=关闭提醒 | `() => setDismissedWarning(warning.id)` |  |
| `shell/src/App.tsx:2855-2863` | App | 展开侧栏 / aria=展开侧栏 / title=展开侧栏 | `() => setSideOpen(true)` |  |
| `shell/src/App.tsx:2866-2875` | App | 展开文件夹 / aria=展开文件夹 / title=展开文件夹（Ctrl+B） | `() => setTreeOpen(true)` |  |
| `shell/src/App.tsx:2878-2887` | App | 展开对话 / aria=展开对话 / title=展开对话（Ctrl+\\） | `() => setAgentOpen(true)` |  |
| `shell/src/App.tsx:2923-2931` | App | 收起文件夹 / aria=收起文件夹 / title=收起文件夹（Ctrl+B） | `() => setTreeOpen(false)` |  |
| `shell/src/App.tsx:2979-2982` | App | ＋ 新对话 | `() => void create()` |  |
| `shell/src/App.tsx:2983-3001` | App | 挂载一个文件夹 / aria=挂载一个文件夹 / title=挂载一个文件夹 | `—` |  |
| `shell/src/App.tsx:3003-3011` | App | 收起侧栏 / aria=收起侧栏 / title=收起侧栏 | `() => setSideOpen(false)` |  |
| `shell/src/App.tsx:3031-3049` | App | {group.qq ? ( ) : ( )} {group.missing ? `$ · 不在了` : group.la | `() => toggleFold(group.key)` |  |
| `shell/src/App.tsx:3051-3062` | App | ＋ | `—` |  |
| `shell/src/App.tsx:3101-3120` | App | (仅图标) | `() => select(session)` |  |
| `shell/src/App.tsx:3124-3129` | App | 重命名会话 / aria=重命名会话 / title=重命名 | `() => startRename(session)` |  |
| `shell/src/App.tsx:3130-3145` | App | armedDelete === session.id ? "确认删除" : "删除会话" / aria=armedDelete === session.id ? "确认删除" : "删除会话" | `() => void remove(session)` | 是 |
| `shell/src/App.tsx:3158-3160` | App | 设置 | `() => setPage(page === "settings" ? "chat" : "settings")` |  |
| `shell/src/App.tsx:3168-3176` | App | 收起对话 / aria=收起对话 / title=收起对话（Ctrl+\\） | `() => setAgentOpen(false)` |  |
| `shell/src/App.tsx:3182-3190` | App | 收起对话 / aria=收起对话 / title=收起对话（Ctrl+\\） | `() => setAgentOpen(false)` |  |
| `shell/src/App.tsx:3193-3195` | App | 工作区与会话 / aria=工作区与会话 | `() => setSideOpen(true)` |  |
| `shell/src/App.tsx:3234-3243` | App | dock ? "收起工作台" : "展开工作台" / aria=dock ? "收起工作台" : "展开工作台" / title=dock ? "收起工作台" : "展开工作台" | `() => setDock(dock ? null : "plan")` |  |
| `shell/src/App.tsx:3270-3274` | App | 关掉这条提示 / aria=关掉这条提示 | `() => setSendError("")` |  |
| `shell/src/App.tsx:3319-3321` | App | (仅图标) | `() => toggleSpeak(message.id, reply)` |  |
| `shell/src/App.tsx:3322-3324` | App | (仅图标) | `() => void copyText(message.id, reply)` |  |
| `shell/src/App.tsx:3361-3363` | App | (仅图标) | `() => void openFile(file.path, layout === "editor" ? "editor" : "agent")` |  |
| `shell/src/App.tsx:3366-3368` | App | 回溯这个 | `() => void settleTurn("discard", [file.path])` |  |
| `shell/src/App.tsx:3375-3377` | App | 保留 | `() => void settleTurn("keep")` |  |
| `shell/src/App.tsx:3378-3380` | App | 回溯 | `() => void settleTurn("discard")` |  |
| `shell/src/App.tsx:3387-3391` | App | 关掉这条提示 / aria=关掉这条提示 | `() => setSendError("")` |  |
| `shell/src/App.tsx:3410-3417` | App | 搜索文件 Ctrl P / aria=搜索文件 / title=搜索文件（Ctrl+P） | `openSearch` |  |
| `shell/src/App.tsx:3438-3440` | App | 收起工作台 / aria=收起工作台 | `() => setDock(null)` |  |
| `shell/src/App.tsx:3445-3447` | App | (仅图标) | `() => setDock(id)` |  |
| `shell/src/App.tsx:3555-3557` | App | 转到编辑器 | `() => void transferToEditor(shownCtx.session)` |  |
| `shell/src/App.tsx:3564-3571` | App | root / title=root | `() => void moveSession(shownCtx.session, root)` |  |
| `shell/src/App.tsx:3643-3645` | TemperatureControl | 恢复默认 | `() => onCommit(null)` |  |
| `shell/src/App.tsx:3761-3784` | StatsMeter | {engineBacked && } / aria=用量明细 / title=点开看用量明细 | `() => setOpen((value) => !value)` |  |
| `shell/src/App.tsx:3855-3863` | StatsMeter | 用量热力图 | `—` |  |
| `shell/src/App.tsx:4073-4087` | TouchedFiles | (仅图标) | `primary` |  |
| `shell/src/App.tsx:4088-4105` | TouchedFiles | (仅图标) | `—` |  |
| `shell/src/App.tsx:4119-4121` | TouchedFiles | {showAll ? "收起来" : `展开全部 $ 个`} | `() => setShowAll((value) => !value)` |  |
| `shell/src/App.tsx:4133-4135` | TouchedFiles | 在编辑器中打开 | `—` |  |
| `shell/src/App.tsx:4141-4148` | TouchedFiles | (仅图标) | `—` |  |
| `shell/src/App.tsx:4153-4155` | TouchedFiles | 用系统默认程序打开 | `—` |  |
| `shell/src/App.tsx:4156-4158` | TouchedFiles | 在文件管理器里打开 | `—` |  |
| `shell/src/App.tsx:4159-4161` | TouchedFiles | (仅图标) | `() => void copyPath(menuFor)` |  |
| `shell/src/code.tsx:192-201` | Viewer | (仅图标) | `() => openQuick(hit.path)` |  |
| `shell/src/code.tsx:227-230` | Viewer | file.path / title=file.path | `() => onSelect(file.path)` |  |
| `shell/src/code.tsx:231-241` | Viewer | × / aria=关闭文件 | `—` |  |
| `shell/src/code.tsx:260-262` | Viewer | (仅图标) | `() => setPreview((value) => !value)` |  |
| `shell/src/code.tsx:267-269` | Viewer | 保存 | `() => onSave(current.path)` |  |
| `shell/src/code.tsx:271-273` | Viewer | 改选中 / title=把选中的这段交给模型改 | `onAskSelection` |  |
| `shell/src/code.tsx:277-279` | Viewer | 用系统程序打开 | `() => onOpenExternal(current)` |  |
| `shell/src/code.tsx:282-289` | Viewer | focus ? "还原窗口（Esc）" : "占满窗口，不进入系统全屏" / title=focus ? "还原窗口（Esc）" : "占满窗口，不进入系统全屏" | `onToggleFocus` |  |
| `shell/src/code.tsx:353-355` | PreviewBody | 用系统程序打开 | `() => onOpenExternal(file)` |  |
| `shell/src/markdown.tsx:66-66` |  | ${COPY_LABEL}这段代码 / aria=${COPY_LABEL}这段代码 / title=${COPY_LABEL} | `—` |  |
| `shell/src/panels.tsx:126-128` | FilePane | 工作区 | `() => onOpen("")` |  |
| `shell/src/panels.tsx:130-132` | FilePane | (仅图标) | `() => onOpen(parts.slice(0, index + 1).join("/"))` |  |
| `shell/src/panels.tsx:138-141` | FilePane | 上一级 | `() => onOpen(listing.parent ?? "")` |  |
| `shell/src/panels.tsx:147-150` | FilePane | (仅图标) | `() => onOpen(rel)` |  |
| `shell/src/panels.tsx:154-164` | FilePane | (仅图标) | `() => onInsert(rel)` |  |
| `shell/src/panels.tsx:231-233` | GoalPane | 取消 | `() => setEditing(false)` |  |
| `shell/src/panels.tsx:234-244` | GoalPane | 保存目标 | `—` |  |
| `shell/src/panels.tsx:254-263` | GoalPane | 编辑 | `—` |  |
| `shell/src/panels.tsx:265-267` | GoalPane | 标记完成 | `—` |  |
| `shell/src/panels.tsx:269-271` | GoalPane | 重新开始 | `—` |  |
| `shell/src/panels.tsx:274-276` | GoalPane | 恢复自动跟上 | `—` |  |
| `shell/src/panels.tsx:431-433` | ContextPane | (仅图标) | `() => void copyHandoff()` | 是 |
| `shell/src/panels.tsx:434-436` | ContextPane | (仅图标) | `() => void saveHandoff()` | 是 |
| `shell/src/panels.tsx:437-439` | ContextPane | (仅图标) | `() => void startHandoff()` | 是 |
| `shell/src/panels.tsx:489-502` | ContextPane | · 第 层 - · token | `() => setOpenId(open ? null : block.id)` |  |
| `shell/src/panels.tsx:521-523` | ContextPane | 放回上下文 | `() => onRestore(block.id)` |  |
| `shell/src/panels.tsx:594-602` | SkillsPane | skill.name / aria=skill.name | `() => void toggle(skill.id)` |  |
| `shell/src/panels.tsx:653-655` | ModelPane | (仅图标) | `() => void probe()` | 是 |
| `shell/src/panels.tsx:656-658` | ModelPane | 详细设置 | `onOpenSettings` |  |
| `shell/src/panels.tsx:698-700` | ToolView | 拒绝 | `() => onDecide?.(false)` | 是 |
| `shell/src/panels.tsx:701-709` | ToolView | 总是允许 / title=以后同类的操作直接放行，不再询问 | `() => onDecide?.(true, true)` | 是 |
| `shell/src/panels.tsx:710-712` | ToolView | (仅图标) | `() => onDecide?.(true)` | 是 |
| `shell/src/panels.tsx:729-735` | ToolView | {tool.detail && } | `() => setOpen((value) => !value)` | 是 |
| `shell/src/panels.tsx:737-749` | ToolView | 打开 | `() => onOpenFile(tool.file as string)` |  |
| `shell/src/panels.tsx:785-787` | VerifyStrip | (仅图标) | `() => onOpenFile(item.file)` |  |
| `shell/src/panels.tsx:824-831` | ProcessGroup | 过程 {running ? `进行中 $ /$ ` : verifyFail ? "验收没过" : `$ 步`} | `() => setOpen((value) => !value)` |  |
| `shell/src/panels.tsx:892-902` | AgentsPane | {agent.tokens ? ` · $ ` : ""} | `() => setOpenId(openId === agent.id ? null : agent.id)` |  |
| `shell/src/panels.tsx:1019-1021` | UsagePane | 每日 | `() => setMode("day")` |  |
| `shell/src/panels.tsx:1022-1024` | UsagePane | 每周 | `() => setMode("week")` |  |
| `shell/src/panels.tsx:1025-1027` | UsagePane | 累计 | `() => setMode("cumulative")` |  |
| `shell/src/panels.tsx:1123-1129` | Think | 思考过程 {!open && clean ? : null} | `() => setOpen((value) => !value)` |  |
| `shell/src/panels.tsx:1165-1171` | QuestionCard | (仅图标) | `() => onAnswer(option)` |  |
| `shell/src/panels.tsx:1187-1189` | QuestionCard | 发送 | `submit` | 是 |
| `shell/src/panels.tsx:1193-1195` | QuestionCard | 自己写 | `() => setCustom(true)` |  |
| `shell/src/panels.tsx:1196-1198` | QuestionCard | 先跳过 | `() => onAnswer("")` |  |
| `shell/src/panels.tsx:1239-1254` | QuickIcons | icon.label / aria=icon.label | `() => onRun(icon)` |  |
| `shell/src/panels.tsx:1256-1259` | QuickIcons | ＋ 自定义 / aria=自定义快捷图标 / title=自定义快捷图标 | `onEdit` |  |
| `shell/src/panels.tsx:1396-1398` | ModePane | 应用 | `() => onApply(preset)` |  |
| `shell/src/panels.tsx:1399-1406` | ModePane | (仅图标) | `() => void makeDefault(preset)` | 是 |
| `shell/src/panels.tsx:1407-1409` | ModePane | 编辑 | `—` |  |
| `shell/src/panels.tsx:1411-1413` | ModePane | 删除 | `() => void removePreset(preset)` |  |
| `shell/src/panels.tsx:1418-1421` | ModePane | ＋ 新建预设 | `startNew` |  |
| `shell/src/panels.tsx:1428-1430` | ModePane | 收起 | `() => setEditing(null)` |  |
| `shell/src/panels.tsx:1537-1539` | ModePane | 取消 | `() => setEditing(null)` |  |
| `shell/src/panels.tsx:1540-1542` | ModePane | (仅图标) | `() => void saveDraft()` | 是 |
| `shell/src/panels.tsx:1609-1611` | SkillsManager | 全部开启 | `() => void setAll(true)` | 是 |
| `shell/src/panels.tsx:1612-1614` | SkillsManager | 全部关闭 | `() => void setAll(false)` | 是 |
| `shell/src/panels.tsx:1646-1654` | SkillsManager | skill.name / aria=skill.name | `() => void toggle(skill.id)` |  |
| `shell/src/panels.tsx:1709-1711` | PluginsPane | 刷新 | `() => void refresh()` | 是 |
| `shell/src/panels.tsx:1713-1715` | PluginsPane | 打开目录 | `—` |  |
| `shell/src/panels.tsx:1725-1738` | PluginsPane | (仅图标) | `—` | 是 |
| `shell/src/panels.tsx:1758-1769` | PluginsPane | plugin.name / aria=plugin.name | `() => void run(plugin.id, () => togglePlugin(plugin.id, !plugin.enabled))` | 是 |
| `shell/src/panels.tsx:1770-1785` | PluginsPane | (仅图标) | `—` |  |
| `shell/src/panels.tsx:1840-1842` | McpPane | 刷新 | `() => void refresh()` | 是 |
| `shell/src/panels.tsx:1850-1866` | McpPane | (仅图标) | `—` | 是 |
| `shell/src/panels.tsx:1889-1896` | McpPane | 重连 | `() => void run(server.id, () => reloadMcp(server.id))` | 是 |
| `shell/src/panels.tsx:1898-1907` | McpPane | server.name / aria=server.name | `—` | 是 |
| `shell/src/panels.tsx:1908-1923` | McpPane | (仅图标) | `—` |  |
| `shell/src/settings.tsx:80-82` | UpdateBanner | 重启并安装 | `() => void bridge.install()` |  |
| `shell/src/settings.tsx:84-91` | UpdateBanner | (仅图标) | `() => void bridge.check()` | 是 |
| `shell/src/settings.tsx:164-166` | UpdatesRow | 重启并安装 | `() => void install()` |  |
| `shell/src/settings.tsx:168-170` | UpdatesRow | (仅图标) | `() => void check()` | 是 |
| `shell/src/settings.tsx:579-581` | Settings | 返回 | `onClose` |  |
| `shell/src/settings.tsx:603-614` | Settings | (仅图标) | `() => onSection(item.id)` |  |
| `shell/src/settings.tsx:624-626` | Settings | (仅图标) | `() => void probe()` | 是 |
| `shell/src/settings.tsx:628-630` | Settings | 清除密钥 | `() => void clearProviderKey(config.activeProvider)` |  |
| `shell/src/settings.tsx:632-634` | Settings | 保存改动 | `() => void save()` |  |
| `shell/src/settings.tsx:651-653` | Settings | 深色 | `() => onTheme("runlite")` |  |
| `shell/src/settings.tsx:654-656` | Settings | 浅色 | `() => onTheme("light")` |  |
| `shell/src/settings.tsx:671-673` | Settings | (仅图标) | `() => onUiScale(scale as number)` |  |
| `shell/src/settings.tsx:682-684` | Settings | 去技能 | `() => onSection("skills")` |  |
| `shell/src/settings.tsx:704-706` | Settings | 添加供应商 | `() => openProvider(null)` |  |
| `shell/src/settings.tsx:723-725` | Settings | 切换 | `() => void switchProvider(provider.id)` | 是 |
| `shell/src/settings.tsx:726-728` | Settings | 编辑 | `() => openProvider(provider)` |  |
| `shell/src/settings.tsx:729-731` | Settings | 删除 | `() => void deleteProvider(provider.id)` | 是 |
| `shell/src/settings.tsx:756-758` | Settings | (仅图标) | `() => void pull()` | 是 |
| `shell/src/settings.tsx:763-773` | Settings | (仅图标) | `—` |  |
| `shell/src/settings.tsx:788-790` | Settings | (仅图标) | `() => setEditModel(id)` |  |
| `shell/src/settings.tsx:791-798` | Settings | × | `() => setEditChoices((current) => current.filter((item) => item !== id))` |  |
| `shell/src/settings.tsx:815-817` | Settings | 保存 | `—` |  |
| `shell/src/settings.tsx:818-828` | Settings | (仅图标) | `—` | 是 |
| `shell/src/settings.tsx:830-832` | Settings | 清除密钥 | `() => void clearProviderKey(editingId)` |  |
| `shell/src/settings.tsx:881-883` | Settings | (仅图标) | `() => setEffort(value)` |  |
| `shell/src/settings.tsx:900-902` | Settings | 思考 / aria=思考 | `() => setThinking((value) => !value)` |  |
| `shell/src/settings.tsx:933-935` | Settings | bili | `() => setEngine("bili")` |  |
| `shell/src/settings.tsx:936-938` | Settings | 本地 | `() => setEngine("local")` |  |
| `shell/src/settings.tsx:945-947` | Settings | 保存 | `() => void save()` |  |
| `shell/src/settings.tsx:980-982` | Settings | 用内置提示 | `() => setPPrompt((config.modelNotes ?? []).join("\n"))` |  |
| `shell/src/settings.tsx:1077-1079` | Settings | 保存这个模型的档位 | `() => void saveProfile()` |  |
| `shell/src/settings.tsx:1080-1082` | Settings | 清掉档位 | `() => void clearProfile()` |  |
| `shell/src/settings.tsx:1120-1122` | Settings | 关闭 | `() => void saveVerify("off")` |  |
| `shell/src/settings.tsx:1123-1125` | Settings | 自动 | `() => void saveVerify("auto")` |  |
| `shell/src/settings.tsx:1126-1128` | Settings | 指定 | `() => void saveVerify("command")` |  |
| `shell/src/settings.tsx:1191-1193` | Settings | 刷新 | `onRefreshUsage` |  |
| `shell/src/settings.tsx:1209-1211` | Settings | 换一个文件夹 | `onPickWorkspace` |  |
| `shell/src/settings.tsx:1235-1241` | Settings | 编辑器 | `() => void chooseFileOpen("builtin")` |  |
| `shell/src/settings.tsx:1242-1248` | Settings | 系统程序 | `() => void chooseFileOpen("system")` |  |
| `shell/src/settings.tsx:1249-1251` | Settings | 每次询问 | `() => void chooseFileOpen("ask")` |  |
| `shell/src/settings.tsx:1281-1283` | Settings | 去调 | `() => onSection("generation")` |  |
| `shell/src/settings.tsx:1293-1295` | Settings | 去调 | `() => onSection("generation")` |  |
| `shell/src/settings.tsx:1485-1487` | QqPane | (仅图标) | `() => void runNapcat("start")` | 是 |
| `shell/src/settings.tsx:1488-1490` | QqPane | (仅图标) | `() => void runNapcat("restart")` | 是 |
| `shell/src/settings.tsx:1491-1493` | QqPane | (仅图标) | `() => void runNapcat("stop")` | 是 |
| `shell/src/settings.tsx:1494-1496` | QqPane | 设置页 | `() => void runNapcat("open")` | 是 |
| `shell/src/settings.tsx:1528-1530` | QqPane | (仅图标) | `() => void saveNapcat()` | 是 |
| `shell/src/settings.tsx:1542-1552` | QqPane | 打开 | `—` | 是 |
| `shell/src/settings.tsx:1553-1563` | QqPane | 关闭 | `—` | 是 |
| `shell/src/settings.tsx:1629-1631` | QqPane | 完全允许 | `() => setAutoApprove(true)` | 是 |
| `shell/src/settings.tsx:1632-1634` | QqPane | 逐条问 | `() => setAutoApprove(false)` | 是 |
| `shell/src/settings.tsx:1644-1646` | QqPane | 开着 | `() => setSandboxOn(true)` | 是 |
| `shell/src/settings.tsx:1647-1649` | QqPane | 关掉 | `() => setSandboxOn(false)` | 是 |
| `shell/src/settings.tsx:1659-1661` | QqPane | 回推 | `() => setNotify(true)` | 是 |
| `shell/src/settings.tsx:1662-1664` | QqPane | 只拍板不回复 | `() => setNotify(false)` | 是 |
| `shell/src/settings.tsx:1674-1676` | QqPane | (仅图标) | `() => void persist()` | 是 |
| `shell/src/settings.tsx:1677-1679` | QqPane | 发一条测试 | `() => void sendTest()` | 是 |
| `shell/src/titlebar.tsx:74-85` | TitleBar | 窗口控制 / aria=窗口控制 / title=窗口控制 | `() => setTrafficOpen((value) => !value)` |  |
| `shell/src/titlebar.tsx:87-101` | TitleBar | 关闭 / aria=关闭 / title=关闭 | `—` |  |
| `shell/src/titlebar.tsx:102-116` | TitleBar | 最小化 / aria=最小化 / title=最小化 | `—` |  |
| `shell/src/titlebar.tsx:117-132` | TitleBar | 最大化 / aria=最大化 / title=最大化 / 还原 | `—` |  |
| `shell/src/titlebar.tsx:137-139` | TitleBar | 展开侧栏 / aria=展开侧栏 / title=展开侧栏 | `onToggleSide` |  |
| `shell/src/titlebar.tsx:146-165` | TitleBar | layout === "chat" ? "切到编辑器" : "切回 Agent" / aria=layout === "chat" ? "切到编辑器" : "切回 Agent" / title=layout === "chat" ? "切到编辑器" : "切回 Agent" | `onToggleLayout` |  |
| `shell/src/tree.tsx:79-81` | WorkspaceTree | allFolded ? "把每个根文件夹都展开" : "把每个根文件夹都收起来，连同里面展开的子目录" / title=allFolded ? "把每个根文件夹都展开" : "把每个根文件夹都收起来，连同里面展开的子目录" | `toggleAll` |  |
| `shell/src/tree.tsx:101-103` | WorkspaceTree | ＋ 添加文件夹 / title=再挂一个文件夹（同时看多个） | `onAdd` |  |
| `shell/src/tree.tsx:167-176` | RootSection | folded ? "展开这个文件夹" : "收起这个文件夹" / title=folded ? "展开这个文件夹" : "收起这个文件夹" | `onFold` |  |
| `shell/src/tree.tsx:182-184` | RootSection | 刷新目录 / aria=刷新目录 | `onRefresh` |  |
| `shell/src/tree.tsx:186-188` | RootSection | × / aria=从列表里拿掉 / title=从列表里拿掉（不删文件） | `() => onRemove(root.path)` |  |
| `shell/src/tree.tsx:257-261` | TreeDir | (仅图标) | `() => setOpen((value) => !value)` |  |
| `shell/src/tree.tsx:295-306` | TreeFile | (仅图标) | `() => onOpen(abs)` |  |
| `shell/src/workspace.tsx:228-230` | WorkspacePicker | 新建文件夹 | `() => setCreating((value) => !value)` |  |
| `shell/src/workspace.tsx:231-233` | WorkspacePicker | 关闭 / aria=关闭 | `requestClose` |  |
| `shell/src/workspace.tsx:262-272` | WorkspacePicker | item / title=item | `—` |  |
| `shell/src/workspace.tsx:273-281` | WorkspacePicker | × / title=从这一排里去掉 | `() => forget(item)` |  |
| `shell/src/workspace.tsx:289-291` | WorkspacePicker | 上一级 / aria=上一级 | `() => listing?.parent && setTarget(listing.parent)` | 是 |
| `shell/src/workspace.tsx:323-325` | WorkspacePicker | (仅图标) | `() => void createFolder()` | 是 |
| `shell/src/workspace.tsx:326-328` | WorkspacePicker | 取消 | `() => setCreating(false)` |  |
| `shell/src/workspace.tsx:334-336` | WorkspacePicker | (仅图标) | `() => setTarget(part.target)` |  |
| `shell/src/workspace.tsx:343-345` | WorkspacePicker | (仅图标) | `() => setTarget(root)` |  |
| `shell/src/workspace.tsx:347-349` | WorkspacePicker | 主目录 | `() => setTarget(listing.home)` |  |
| `shell/src/workspace.tsx:356-365` | WorkspacePicker | (仅图标) | `—` |  |
| `shell/src/workspace.tsx:374-376` | WorkspacePicker | 取消 | `requestClose` |  |
| `shell/src/workspace.tsx:377-400` | WorkspacePicker | (仅图标) | `() => void choose(target)` | 是 |

