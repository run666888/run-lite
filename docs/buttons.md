# arca 按钮级清单（自动生成）

生成时间：2026-11-28T11:14:11.925Z

共 183 个 `<button>`，行号按 `split("\n")` 计算。onClick 里的表达式即真实处理函数，可据此定位状态与接口。

| 文件:行 | 组件 | 文字 / aria / title | onClick | disabled |
| --- | --- | --- | --- | --- |
| `shell/src/App.tsx:1489-1491` | App | × | `() => removeUpload(file.id)` |  |
| `shell/src/App.tsx:1531-1540` | App | 添加文件或图片 / aria=添加文件或图片 / title=添加文件或图片（也可以拖进来，或直接粘贴） | `() => fileInputRef.current?.click()` | 是 |
| `shell/src/App.tsx:1542-1556` | App | 运行模式 / title=运行模式 | `—` |  |
| `shell/src/App.tsx:1566-1576` | App | (仅图标) | `—` |  |
| `shell/src/App.tsx:1582-1597` | App | 工作模式：决定这一轮说完之后要不要自己接着做 / title=工作模式：决定这一轮说完之后要不要自己接着做 | `—` |  |
| `shell/src/App.tsx:1601-1612` | App | (仅图标) | `—` |  |
| `shell/src/App.tsx:1618-1631` | App | (仅图标) | `—` |  |
| `shell/src/App.tsx:1636-1646` | App | 管理 | `—` |  |
| `shell/src/App.tsx:1660-1669` | App | (仅图标) | `() => void chooseModel(id, provider.id)` |  |
| `shell/src/App.tsx:1676-1685` | App | (仅图标) | `() => void chooseModel(id)` |  |
| `shell/src/App.tsx:1692-1707` | App | 选择思考深度 / title=选择思考深度 | `—` |  |
| `shell/src/App.tsx:1774-1777` | App | (仅图标) | `() => setPicker(true)` |  |
| `shell/src/App.tsx:1780-1788` | App | busy ? "停止" : "发送" / aria=busy ? "停止" : "发送" | `busy ? stop : undefined` | 是 |
| `shell/src/App.tsx:1827-1837` | App | 去设置 | `—` |  |
| `shell/src/App.tsx:1840-1849` | App | 继续 | `—` |  |
| `shell/src/App.tsx:1852-1863` | App | 重试 | `—` |  |
| `shell/src/App.tsx:1865-1867` | App | × / aria=关闭提醒 | `() => setDismissedWarning(warning.id)` |  |
| `shell/src/App.tsx:1879-1887` | App | 展开侧栏 / aria=展开侧栏 / title=展开侧栏 | `() => setSideOpen(true)` |  |
| `shell/src/App.tsx:1909-1917` | App | 收起侧栏 / aria=收起侧栏 / title=收起侧栏 | `() => setSideOpen(false)` |  |
| `shell/src/App.tsx:1965-1968` | App | ＋ 新对话 | `() => void create()` |  |
| `shell/src/App.tsx:1969-1984` | App | 新建工作区 / aria=新建工作区 / title=新建工作区 | `() => setPicker(true)` |  |
| `shell/src/App.tsx:1986-1994` | App | 收起侧栏 / aria=收起侧栏 / title=收起侧栏 | `() => setSideOpen(false)` |  |
| `shell/src/App.tsx:2012-2026` | App | group.workspace \|\| "未关联工作区" / title=group.workspace \|\| "未关联工作区" | `() => toggleFold(group.workspace)` |  |
| `shell/src/App.tsx:2027-2038` | App | ＋ | `—` |  |
| `shell/src/App.tsx:2073-2085` | App | (仅图标) | `() => select(session)` |  |
| `shell/src/App.tsx:2089-2094` | App | 重命名会话 / aria=重命名会话 / title=重命名 | `() => startRename(session)` |  |
| `shell/src/App.tsx:2095-2110` | App | armedDelete === session.id ? "确认删除" : "删除会话" / aria=armedDelete === session.id ? "确认删除" : "删除会话" | `() => void remove(session)` | 是 |
| `shell/src/App.tsx:2123-2125` | App | 设置 | `() => setPage(page === "settings" ? "chat" : "settings")` |  |
| `shell/src/App.tsx:2136-2138` | App | 工作区与会话 / aria=工作区与会话 | `() => setSideOpen(true)` |  |
| `shell/src/App.tsx:2177-2186` | App | dock ? "收起工作台" : "展开工作台" / aria=dock ? "收起工作台" : "展开工作台" / title=dock ? "收起工作台" : "展开工作台" | `() => setDock(dock ? null : "plan")` |  |
| `shell/src/App.tsx:2243-2245` | App | (仅图标) | `() => void copyText(message.id, message.content)` |  |
| `shell/src/App.tsx:2288-2295` | App | 搜索文件 Ctrl P / aria=搜索文件 / title=搜索文件（Ctrl+P） | `openSearch` |  |
| `shell/src/App.tsx:2315-2317` | App | 收起工作台 / aria=收起工作台 | `() => setDock(null)` |  |
| `shell/src/App.tsx:2322-2324` | App | (仅图标) | `() => setDock(id)` |  |
| `shell/src/App.tsx:2427-2429` | App | 转到编辑器 | `() => void transferToEditor(ctxMenu.session)` |  |
| `shell/src/App.tsx:2470-2472` | TemperatureControl | 恢复默认 | `() => onCommit(null)` |  |
| `shell/src/App.tsx:2576-2598` | StatsMeter | % / aria=用量明细 / title=点开看用量明细 | `() => setOpen((value) => !value)` |  |
| `shell/src/App.tsx:2663-2671` | StatsMeter | 用量热力图 | `—` |  |
| `shell/src/App.tsx:2814-2828` | TouchedFiles | (仅图标) | `primary` |  |
| `shell/src/App.tsx:2829-2845` | TouchedFiles | (仅图标) | `—` |  |
| `shell/src/App.tsx:2848-2850` | TouchedFiles | 在编辑器中打开 | `—` |  |
| `shell/src/App.tsx:2851-2853` | TouchedFiles | 用系统默认程序打开 | `—` |  |
| `shell/src/App.tsx:2854-2856` | TouchedFiles | (仅图标) | `() => void copyPath(path)` |  |
| `shell/src/App.tsx:2872-2874` | TouchedFiles | {showAll ? "收起来" : `展开全部 $ 个`} | `() => setShowAll((value) => !value)` |  |
| `shell/src/code.tsx:173-182` | Viewer | (仅图标) | `() => openQuick(hit.path)` |  |
| `shell/src/code.tsx:208-211` | Viewer | file.path / title=file.path | `() => onSelect(file.path)` |  |
| `shell/src/code.tsx:212-222` | Viewer | × / aria=关闭文件 | `—` |  |
| `shell/src/code.tsx:239-241` | Viewer | (仅图标) | `() => setPreview((value) => !value)` |  |
| `shell/src/code.tsx:246-248` | Viewer | 保存 | `() => onSave(current.path)` |  |
| `shell/src/code.tsx:251-253` | Viewer | 用系统程序打开 | `() => onOpenExternal(current)` |  |
| `shell/src/code.tsx:256-263` | Viewer | focus ? "还原窗口（Esc）" : "占满窗口，不进入系统全屏" / title=focus ? "还原窗口（Esc）" : "占满窗口，不进入系统全屏" | `onToggleFocus` |  |
| `shell/src/code.tsx:327-329` | PreviewBody | 用系统程序打开 | `() => onOpenExternal(file)` |  |
| `shell/src/panels.tsx:115-117` | FilePane | 工作区 | `() => onOpen("")` |  |
| `shell/src/panels.tsx:119-121` | FilePane | (仅图标) | `() => onOpen(parts.slice(0, index + 1).join("/"))` |  |
| `shell/src/panels.tsx:127-130` | FilePane | 上一级 | `() => onOpen(listing.parent ?? "")` |  |
| `shell/src/panels.tsx:136-139` | FilePane | (仅图标) | `() => onOpen(rel)` |  |
| `shell/src/panels.tsx:143-153` | FilePane | (仅图标) | `() => onInsert(rel)` |  |
| `shell/src/panels.tsx:220-222` | GoalPane | 取消 | `() => setEditing(false)` |  |
| `shell/src/panels.tsx:223-233` | GoalPane | 保存目标 | `—` |  |
| `shell/src/panels.tsx:243-252` | GoalPane | 编辑 | `—` |  |
| `shell/src/panels.tsx:254-256` | GoalPane | 标记完成 | `—` |  |
| `shell/src/panels.tsx:258-260` | GoalPane | 重新开始 | `—` |  |
| `shell/src/panels.tsx:263-265` | GoalPane | 恢复自动跟上 | `—` |  |
| `shell/src/panels.tsx:419-421` | ContextPane | (仅图标) | `() => void copyHandoff()` | 是 |
| `shell/src/panels.tsx:422-424` | ContextPane | (仅图标) | `() => void saveHandoff()` | 是 |
| `shell/src/panels.tsx:425-427` | ContextPane | (仅图标) | `() => void startHandoff()` | 是 |
| `shell/src/panels.tsx:472-485` | ContextPane | · 第 层 - · token | `() => setOpenId(open ? null : block.id)` |  |
| `shell/src/panels.tsx:504-506` | ContextPane | 放回上下文 | `() => onRestore(block.id)` |  |
| `shell/src/panels.tsx:577-585` | SkillsPane | skill.name / aria=skill.name | `() => void toggle(skill.id)` |  |
| `shell/src/panels.tsx:636-638` | ModelPane | (仅图标) | `() => void probe()` | 是 |
| `shell/src/panels.tsx:639-641` | ModelPane | 详细设置 | `onOpenSettings` |  |
| `shell/src/panels.tsx:681-683` | ToolView | 拒绝 | `() => onDecide?.(false)` | 是 |
| `shell/src/panels.tsx:684-692` | ToolView | 总是允许 / title=以后同类的操作直接放行，不再询问 | `() => onDecide?.(true, true)` | 是 |
| `shell/src/panels.tsx:693-695` | ToolView | (仅图标) | `() => onDecide?.(true)` | 是 |
| `shell/src/panels.tsx:712-718` | ToolView | {tool.detail && } | `() => setOpen((value) => !value)` | 是 |
| `shell/src/panels.tsx:720-732` | ToolView | 打开 | `() => onOpenFile(tool.file as string)` |  |
| `shell/src/panels.tsx:763-768` | ProcessGroup | 过程 {running ? `进行中 $ /$ ` : `$ 步`} | `() => setOpen((value) => !value)` |  |
| `shell/src/panels.tsx:820-822` | AgentsPane | 编队 | `() => setMode("fleet")` |  |
| `shell/src/panels.tsx:823-825` | AgentsPane | 列表 | `() => setMode("list")` |  |
| `shell/src/panels.tsx:845-848` | AgentsPane | (仅图标) | `() => setOpenId(openId === agent.id ? null : agent.id)` |  |
| `shell/src/panels.tsx:883-897` | FleetColumn | · {agent.tokens ? ` · $ token` : ""} {agent.summary && } | `() => onToggle(openId === agent.id ? null : agent.id)` |  |
| `shell/src/panels.tsx:991-993` | UsagePane | 每日 | `() => setMode("day")` |  |
| `shell/src/panels.tsx:994-996` | UsagePane | 每周 | `() => setMode("week")` |  |
| `shell/src/panels.tsx:997-999` | UsagePane | 累计 | `() => setMode("cumulative")` |  |
| `shell/src/panels.tsx:1095-1101` | Think | 思考过程 {!open && clean ? : null} | `() => setOpen((value) => !value)` |  |
| `shell/src/panels.tsx:1134-1140` | QuestionCard | (仅图标) | `() => onAnswer(option)` |  |
| `shell/src/panels.tsx:1156-1158` | QuestionCard | 发送 | `submit` | 是 |
| `shell/src/panels.tsx:1162-1164` | QuestionCard | 自己写 | `() => setCustom(true)` |  |
| `shell/src/panels.tsx:1165-1167` | QuestionCard | 先跳过 | `() => onAnswer("")` |  |
| `shell/src/panels.tsx:1234-1249` | QuickIcons | icon.label / aria=icon.label | `() => onRun(icon)` |  |
| `shell/src/panels.tsx:1251-1254` | QuickIcons | ＋ 自定义 / aria=自定义快捷图标 / title=自定义快捷图标 | `onEdit` |  |
| `shell/src/panels.tsx:1320-1322` | IconsEditor | × / aria=关闭 | `onClose` |  |
| `shell/src/panels.tsx:1327-1340` | IconsEditor | (仅图标) | `—` |  |
| `shell/src/panels.tsx:1343-1347` | IconsEditor | ＋ 添加一个 最多 12 个 | `add` |  |
| `shell/src/panels.tsx:1356-1358` | IconsEditor | (仅图标) | `() => setEmojiOpen((value) => !value)` |  |
| `shell/src/panels.tsx:1364-1374` | IconsEditor | emoji / aria=emoji | `—` |  |
| `shell/src/panels.tsx:1421-1423` | IconsEditor | 上移 | `() => move(-1)` | 是 |
| `shell/src/panels.tsx:1424-1426` | IconsEditor | 下移 | `() => move(1)` | 是 |
| `shell/src/panels.tsx:1427-1429` | IconsEditor | 删除 | `remove` | 是 |
| `shell/src/panels.tsx:1430-1432` | IconsEditor | 恢复默认 | `reset` |  |
| `shell/src/panels.tsx:1439-1441` | IconsEditor | 取消 | `onClose` |  |
| `shell/src/panels.tsx:1442-1444` | IconsEditor | 保存 | `save` |  |
| `shell/src/panels.tsx:1583-1585` | ModePane | 应用 | `() => onApply(preset)` |  |
| `shell/src/panels.tsx:1586-1593` | ModePane | (仅图标) | `() => void makeDefault(preset)` | 是 |
| `shell/src/panels.tsx:1594-1596` | ModePane | 编辑 | `—` |  |
| `shell/src/panels.tsx:1598-1600` | ModePane | 删除 | `() => void removePreset(preset)` |  |
| `shell/src/panels.tsx:1605-1608` | ModePane | ＋ 新建预设 | `startNew` |  |
| `shell/src/panels.tsx:1615-1617` | ModePane | 收起 | `() => setEditing(null)` |  |
| `shell/src/panels.tsx:1723-1725` | ModePane | 取消 | `() => setEditing(null)` |  |
| `shell/src/panels.tsx:1726-1728` | ModePane | (仅图标) | `() => void saveDraft()` | 是 |
| `shell/src/panels.tsx:1795-1797` | SkillsManager | 全部开启 | `() => void setAll(true)` | 是 |
| `shell/src/panels.tsx:1798-1800` | SkillsManager | 全部关闭 | `() => void setAll(false)` | 是 |
| `shell/src/panels.tsx:1832-1840` | SkillsManager | skill.name / aria=skill.name | `() => void toggle(skill.id)` |  |
| `shell/src/panels.tsx:1895-1897` | PluginsPane | 刷新 | `() => void refresh()` | 是 |
| `shell/src/panels.tsx:1899-1901` | PluginsPane | 打开目录 | `—` |  |
| `shell/src/panels.tsx:1911-1924` | PluginsPane | (仅图标) | `—` | 是 |
| `shell/src/panels.tsx:1944-1955` | PluginsPane | plugin.name / aria=plugin.name | `() => void run(plugin.id, () => togglePlugin(plugin.id, !plugin.enabled))` | 是 |
| `shell/src/panels.tsx:1956-1971` | PluginsPane | (仅图标) | `—` |  |
| `shell/src/settings.tsx:371-373` | Settings | 返回 | `onClose` |  |
| `shell/src/settings.tsx:388-399` | Settings | (仅图标) | `() => onSection(item.id)` |  |
| `shell/src/settings.tsx:409-411` | Settings | (仅图标) | `() => void probe()` | 是 |
| `shell/src/settings.tsx:413-415` | Settings | 清除密钥 | `() => void clearProviderKey(config.activeProvider)` |  |
| `shell/src/settings.tsx:417-419` | Settings | 保存改动 | `() => void save()` |  |
| `shell/src/settings.tsx:436-438` | Settings | 深色 | `() => onTheme("runlite")` |  |
| `shell/src/settings.tsx:439-441` | Settings | 浅色 | `() => onTheme("light")` |  |
| `shell/src/settings.tsx:456-458` | Settings | (仅图标) | `() => onUiScale(scale as number)` |  |
| `shell/src/settings.tsx:467-469` | Settings | 去技能 | `() => onSection("skills")` |  |
| `shell/src/settings.tsx:488-490` | Settings | 添加供应商 | `() => openProvider(null)` |  |
| `shell/src/settings.tsx:507-509` | Settings | 切换 | `() => void switchProvider(provider.id)` | 是 |
| `shell/src/settings.tsx:510-512` | Settings | 编辑 | `() => openProvider(provider)` |  |
| `shell/src/settings.tsx:513-515` | Settings | 删除 | `() => void deleteProvider(provider.id)` | 是 |
| `shell/src/settings.tsx:540-542` | Settings | (仅图标) | `() => void pull()` | 是 |
| `shell/src/settings.tsx:547-557` | Settings | (仅图标) | `—` |  |
| `shell/src/settings.tsx:572-574` | Settings | (仅图标) | `() => setEditModel(id)` |  |
| `shell/src/settings.tsx:575-582` | Settings | × | `() => setEditChoices((current) => current.filter((item) => item !== id))` |  |
| `shell/src/settings.tsx:599-601` | Settings | 保存 | `—` |  |
| `shell/src/settings.tsx:602-612` | Settings | (仅图标) | `—` | 是 |
| `shell/src/settings.tsx:614-616` | Settings | 清除密钥 | `() => void clearProviderKey(editingId)` |  |
| `shell/src/settings.tsx:665-667` | Settings | (仅图标) | `() => setEffort(value)` |  |
| `shell/src/settings.tsx:684-686` | Settings | 思考 / aria=思考 | `() => setThinking((value) => !value)` |  |
| `shell/src/settings.tsx:717-719` | Settings | bili | `() => setEngine("bili")` |  |
| `shell/src/settings.tsx:720-722` | Settings | 本地 | `() => setEngine("local")` |  |
| `shell/src/settings.tsx:729-731` | Settings | 保存 | `() => void save()` |  |
| `shell/src/settings.tsx:764-766` | Settings | 用内置提示 | `() => setPPrompt((config.modelNotes ?? []).join("\n"))` |  |
| `shell/src/settings.tsx:861-863` | Settings | 保存这个模型的档位 | `() => void saveProfile()` |  |
| `shell/src/settings.tsx:864-866` | Settings | 清掉档位 | `() => void clearProfile()` |  |
| `shell/src/settings.tsx:918-920` | Settings | 刷新 | `onRefreshUsage` |  |
| `shell/src/settings.tsx:936-938` | Settings | 换一个文件夹 | `onPickWorkspace` |  |
| `shell/src/settings.tsx:962-968` | Settings | 编辑器 | `() => void chooseFileOpen("builtin")` |  |
| `shell/src/settings.tsx:969-975` | Settings | 系统程序 | `() => void chooseFileOpen("system")` |  |
| `shell/src/settings.tsx:976-978` | Settings | 每次询问 | `() => void chooseFileOpen("ask")` |  |
| `shell/src/settings.tsx:1008-1010` | Settings | 去调 | `() => onSection("generation")` |  |
| `shell/src/settings.tsx:1020-1022` | Settings | 去调 | `() => onSection("generation")` |  |
| `shell/src/settings.tsx:1116-1126` | QqPane | 打开 | `—` | 是 |
| `shell/src/settings.tsx:1127-1137` | QqPane | 关闭 | `—` | 是 |
| `shell/src/settings.tsx:1186-1188` | QqPane | 回推 | `() => setNotify(true)` | 是 |
| `shell/src/settings.tsx:1189-1191` | QqPane | 只拍板不回复 | `() => setNotify(false)` | 是 |
| `shell/src/settings.tsx:1201-1203` | QqPane | (仅图标) | `() => void persist()` | 是 |
| `shell/src/settings.tsx:1204-1206` | QqPane | 发一条测试 | `() => void sendTest()` | 是 |
| `shell/src/titlebar.tsx:74-85` | TitleBar | 窗口控制 / aria=窗口控制 / title=窗口控制 | `() => setTrafficOpen((value) => !value)` |  |
| `shell/src/titlebar.tsx:87-101` | TitleBar | 关闭 / aria=关闭 / title=关闭 | `—` |  |
| `shell/src/titlebar.tsx:102-116` | TitleBar | 最小化 / aria=最小化 / title=最小化 | `—` |  |
| `shell/src/titlebar.tsx:117-132` | TitleBar | 最大化 / aria=最大化 / title=最大化 / 还原 | `—` |  |
| `shell/src/titlebar.tsx:137-139` | TitleBar | 展开侧栏 / aria=展开侧栏 / title=展开侧栏 | `onToggleSide` |  |
| `shell/src/titlebar.tsx:146-165` | TitleBar | layout === "chat" ? "切到编辑器" : "切回 Agent" / aria=layout === "chat" ? "切到编辑器" : "切回 Agent" / title=layout === "chat" ? "切到编辑器" : "切回 Agent" | `onToggleLayout` |  |
| `shell/src/tree.tsx:49-51` | WorkspaceTree | ＋ 添加文件夹 / title=再挂一个文件夹（同时看多个） | `onAdd` |  |
| `shell/src/tree.tsx:111-115` | RootSection | {dotColor ? : } 切换 / title=root.path | `() => onSwitch(root.path)` |  |
| `shell/src/tree.tsx:116-118` | RootSection | 刷新目录 / aria=刷新目录 | `onRefresh` |  |
| `shell/src/tree.tsx:120-122` | RootSection | × / aria=从列表里拿掉 / title=从列表里拿掉（不删文件） | `() => onRemove(root.path)` |  |
| `shell/src/tree.tsx:182-186` | TreeDir | (仅图标) | `() => setOpen((value) => !value)` |  |
| `shell/src/tree.tsx:220-231` | TreeFile | (仅图标) | `() => onOpen(abs)` |  |
| `shell/src/workspace.tsx:150-152` | WorkspacePicker | 新建文件夹 | `() => setCreating((value) => !value)` |  |
| `shell/src/workspace.tsx:153-155` | WorkspacePicker | 关闭 / aria=关闭 | `onClose` |  |
| `shell/src/workspace.tsx:162-164` | WorkspacePicker | item / title=item | `() => setTarget(item)` |  |
| `shell/src/workspace.tsx:170-172` | WorkspacePicker | 上一级 / aria=上一级 | `() => listing?.parent && setTarget(listing.parent)` | 是 |
| `shell/src/workspace.tsx:204-206` | WorkspacePicker | (仅图标) | `() => void createFolder()` | 是 |
| `shell/src/workspace.tsx:207-209` | WorkspacePicker | 取消 | `() => setCreating(false)` |  |
| `shell/src/workspace.tsx:215-217` | WorkspacePicker | (仅图标) | `() => setTarget(part.target)` |  |
| `shell/src/workspace.tsx:224-226` | WorkspacePicker | (仅图标) | `() => setTarget(root)` |  |
| `shell/src/workspace.tsx:228-230` | WorkspacePicker | 主目录 | `() => setTarget(listing.home)` |  |
| `shell/src/workspace.tsx:237-246` | WorkspacePicker | (仅图标) | `—` |  |
| `shell/src/workspace.tsx:255-257` | WorkspacePicker | 取消 | `onClose` |  |
| `shell/src/workspace.tsx:258-273` | WorkspacePicker | (仅图标) | `() => void choose(target)` | 是 |

