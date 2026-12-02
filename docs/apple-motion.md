# RUN-LITE 苹果式动效（Apple HIG — Motion）

依据技能包 `.arca/skills/apple-ui-design/`（SKILL.md 与 apple-ui-animation-design.md）
把前端动效统一到一套令牌上。改动集中在新增的 `arca/shell/src/motion.css`，
另外把三份旧 CSS 里硬编码的贝塞尔曲线换成了令牌。

## 1. 一句话原则

快速响应 + 适度减速 + 很小的位移或缩放 + 必要时轻微弹簧 + 稳定结束。
每个动效都要能补全这句话：“用户做了 X，动效表现 Y，帮助理解 Z。”

- 进入用 Ease Out，转场用 Ease In Out，退出比进入快。
- 位移只给 4–8px，缩放只给 97%–99%，不抢内容。
- 一次转场只有一个视觉主角；列表错峰 40ms。

## 2. 令牌（`arca/shell/src/motion.css` 顶部 `:root`）

### 曲线

| 令牌 | 值 | 用途 |
|---|---|---|
| `--ease-enter` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | 弹层、卡片、行进入 |
| `--ease-standard` | `cubic-bezier(0.4, 0, 0.2, 1)` | 页面/工作台整体转场、颜色过渡 |
| `--ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | 退出、收起（预留） |
| `--ease-spring` | `cubic-bezier(0.34, 1.42, 0.64, 1)` | 按下反馈、指示块滑动，轻微回弹 |

### 时长

| 令牌 | 值 | 用途 |
|---|---|---|
| `--dur-tap` | 120ms | 按钮按下 |
| `--dur-fast` | 160ms | 小控件、行入场、遮罩 |
| `--dur-panel` | 220ms | 弹层、菜单、抽屉、指示块 |
| `--dur-page` | 320ms | 页面/视图转场 |
| `--dur-exit` | 200ms | 退场（预留） |
| `--dur-layout` | 280ms | 工作台、侧栏布局转场（HIG 大容器） |
| `--delay-sidebar` | 70ms | 侧栏淡入晚于栅格收放 |
| `--stagger` | 40ms | 列表错峰 |

280ms 的工作台/舞台布局转场归到 `--dur-layout`；仪表环 300ms 归到 `--dur-page`。三份旧 CSS 的 `transition` 已不再出现裸 ms。

### 圆角分级（已定义，暂未批量替换）

`--radius-sm` 8px / `--radius-md` 12px / `--radius-lg` 20px / `--radius-xl` 28px。
现有界面混用了 6–16px，统一会改变视觉，留作后续按页面逐步替换。

## 3. 已落地的动效

| 目标 | 改动 | 位置 |
|---|---|---|
| 弹层内容 | 淡入 + 上移 8px + 98%→100%，220ms Ease Out | `.quick-open` `.model-pop` `.stats-pop` `.question-card` `.mode-pop` `.drive-pop` `.ws-pop` `.session-menu` |
| 遮罩 | 只淡入 160ms，不再整屏缩放 | `.modal-backdrop` |
| 弹层选项 | 逐条上浮 4px，错峰 40ms，最多 5 档 | `.question-option:nth-child()` |
| 列表/卡片 | 新行 160ms 淡入上浮 4px | `.todos > li` `.agent-card` `.usage-card` `.message:last-child` |
| 工具卡、批准卡 | 由 240ms rise 改为 160ms 行入场 | `.message:not(.settled) .tool/.approval` |
| 按钮按下 | 100%→97%→100%，120ms 轻微弹簧，用独立 `scale` 属性 | `.primary` `.ghost` `.send` `.chip` `.dock-tabs button` `.modes button` `.seg button` `.quick-icon` `.question-option` `.editor-row` `.session` 等 |
| 发送键 / 主次按钮 | 旧 `transform: scale()` 与统一配方会相乘，改成只由 `scale` 属性负责 | `.send` `.primary` `.ghost` 显式 `transform: none`；`.question-option` 只留 `translateX(2px)` |
| 页签指示块 | 滑动 220ms 弹簧 + 透明度 160ms；模式切换已改成 `.mode-pop` 菜单，`.mode-glider` 是旧实现死代码，不再挂过渡 | `.tab-glider` |
| 工作台开合 | 280ms Ease In Out | `.work` |
| 通用入场 | `rise` 改为 8px + 99%→100% | `styles.css` 的 `@keyframes rise` |
| 减少动态效果 | 全局把时长压到 0.01ms、去掉延迟 | `prefers-reduced-motion: reduce` |

## 4. 令牌替换记录

### 曲线（23 处）

脚本 `.tmp/apple-curves.mjs` 做了机械替换：

- `cubic-bezier(0.22, 1, 0.36, 1)` → `var(--ease-enter)`：styles.css 9 处、v2.css 3 处、runlite.css 8 处；
- `cubic-bezier(.22,1,.36,1)` → `var(--ease-enter)`：runlite.css 2 处；
- `cubic-bezier(0.34, 1.36, 0.64, 1)` → `var(--ease-spring)`：styles.css 1 处。

旧的 `0.22, 1, 0.36, 1` 是 Ease Out Quint，前段太急、末段太钝；
换成 HIG 的 `0.2, 0.8, 0.2, 1` 后起手更稳，停下更柔。

### 时长（36 条规则，覆盖 39 处）

脚本 `.tmp/tokenize-durations.mjs`，逐条断言旧串出现次数后才替换，全部命中：

| 原值 | 归到 | 典型场景 |
|---|---|---|
| 100 / 120 / 140 | `--dur-tap`（120ms） | 颜色、透明度、小图标反馈 |
| 150 / 160 / 180 / 200 | `--dur-fast`（160ms） | 背景、阴影、边框、行入场 |
| 220 / 240 / 260 | `--dur-panel`（220ms） | 浮层、弹出菜单、展开 |
| 300 | `--dur-page`（320ms） | 仪表环进度 |
| 280 | `--dur-layout`（280ms） | 工作台、舞台布局 |
| 70ms 延迟 | `--delay-sidebar` | 侧栏淡入晚于栅格收放 |

## 5. 怎么继续加动效

1. 先写句子：用户做了 X，动效表现 Y，帮助理解 Z。写不出来就不加。
2. 从令牌里选曲线和时长，不要写裸数值。
3. 位移 ≤ 8px，缩放 97%–99%，时长不超过 320ms。
4. 新元素用 `apple-row`（行）或 `apple-pop`（浮层），复用而不是新建关键帧。
5. 需要错峰时用 `animation-delay: calc(n * var(--stagger))`，最多 5 档。
6. 跑一遍 `@media (prefers-reduced-motion: reduce)`，确认关掉动画后状态仍清楚。

## 6. 验证

```powershell
cd arca
npm run build --prefix shell
```

构建产物 `arca/shell/dist/assets/index-*.css` 里应能看到：

- `--ease-enter` 定义与引用；
- `@keyframes apple-pop` / `apple-press` / `apple-row`；
- 不再出现 `cubic-bezier(0.22, 1, 0.36, 1)`。

桌面壳加载的是 `arca/shell/dist`（`desktop/main.mjs` 里 `DIST`），重新构建后重启应用即可看到。

## 7. 已知取舍

- **退场动画**：已用 `usePresence` 补齐（见第 10 节），覆盖 6 个弹层；页面级切换仍是立即卸载。
- **圆角未统一**：只定义了令牌，没有批量改，避免一次性改变整体视觉。
- **`ease` 未全量替换**：120ms 的颜色过渡里差异肉眼不可辨，保留原值以降低回归面。
- **`scale` 属性**：按下反馈用独立 `scale` 而非 `transform`，这样不会覆盖各组件自己的 `transform`（如选项的 translateX、发送键的缩放）。需要 Chromium 104+，项目现有环境满足。

## 8. 复核（2026-11-29 16:15；P1–P7 于 16:25–16:55 落地）

实测口径：`arca/shell/src/` 下 `styles.css` `v2.css` `runlite.css` 三份旧 CSS。

### 已经到位

| 检查项 | 结果 |
|---|---|
| `motion.css` 引入位置 | `main.tsx:7`，在三份旧 CSS 之后，覆盖顺序正确 |
| 旧贝塞尔曲线 | `cubic-bezier(0.22, 1, 0.36, 1)` 在源码 0 处；`cubic-bezier(.22,1,.36,1)` 0 处 |
| 曲线令牌 | 77 处 `var(--ease-*)` 引用；`transition` 里裸 `ease`/`linear` 为 0（进度条 `linear` 刻意保留） |
| 构建产物 | `dist/assets/index-*.css` 含 `--ease-enter` 28 处、`@keyframes apple-pop/row/press`，旧曲线 0 处 |
| 弹层一致性 | 本轮补上 `.mode-pop` `.drive-pop` `.ws-pop`，与 `.model-pop` `.stats-pop` 等同配方 |
| 按下反馈 | 本轮清掉 `.send`（0.92）、`.primary`/`.ghost`（0.97）、`.question-option`（0.995）的旧 `transform` 缩放，避免与 `scale` 属性相乘 |
| 时长令牌 | 三份旧 CSS `var(--dur-*)` 73 处；`transition` 里裸 ms / 裸 s 均 0；新增 `--dur-layout` 280ms 与 `--delay-sidebar` 70ms |
| 时间档位 | 裸值九档收敛到 120/160/220/280/320 五档（280 仅布局，320 仅仪表环） |

### 还没到位（按性价比排序）

| 优先级 | 问题 | 证据 | 建议 |
|---|---|---|---|
| P1 | ~~时长令牌覆盖率 0~~ 已做 | 三份旧 CSS 从 `var(--dur-*)` 0 处 → 70 处；`transition` 里裸 ms 39 → 0 | 36 条规则机械替换（`.tmp/tokenize-durations.mjs`） |
| P2 | ~~时长档位过散~~ 已做 | 120/140/150 → `--dur-tap` 或 `--dur-fast`，180/200 → `--dur-fast`，220/240/260 → `--dur-panel`，300 → `--dur-page`，280 → `--dur-layout` | 视觉变化控制在 ±40ms，需要逐屏目测确认 |
| P3 | ~~死代码~~ 已做 | `.mode-glider` 在 TSX 0 处，CSS 已清零（`styles.css:597/607/609-611`）；两份 `::view-transition-*` 与 `rise 240ms`、`scale(0.92)` 已删；构建产物 `mode-glider` 5 → 0 | `.tmp/cleanup-motion-deadcss.mjs`、`.tmp/remove-mode-glider.mjs` 按行清理 |
| P4 | 用 `left` 做动画（已令牌化，未改 transform） | `runlite.css:4446` 改为 `transition: left var(--dur-fast) var(--ease-standard)`；仍走 `left`：`.wordmark` 已用 `translate(-50%,-50%)` 居中，`calc(max(...) - 50%)` 插值不稳 | 真要改成 transform，需给 `.wordmark` 外套 0 宽锚点，收益小于风险 |
| P5 | ~~开关偏慢~~ 已改善 | `styles.css:809` `.switch i` 现为 `transform var(--dur-panel)`（220ms）+ `width var(--dur-tap)`（120ms），原 280/160 | 目测确认即可 |
| P6 | ~~颜色过渡未归令牌~~ 已做 | 三份 CSS `transition` 内裸 `ease` / `linear` 为 0；`v2.css:1070` 的 `0.12s ease` 已改 `var(--dur-tap) var(--ease-standard)` | 唯一保留的 `linear` 是 `runlite.css:2427` 进度条宽度，刻意 |
| P7 | ~~reduced-motion 两份~~ 已做 | `styles.css` 旧 reduce 块（885-890）已删，只留 `motion.css` 的 0.01ms 版本，并在其中补 `::view-transition-*{animation:none}` | 无障碍行为不变，`transitionend` 仍会触发 |
| P8 | ~~没有退场动画~~ 已做 | `presence.ts` 的 `usePresence`：关闭先挂 `is-closing` 播 200ms 淡出，计时器到点再卸载；已接入运行/工作模式、模型、思考深度、用量、快速打开、提问卡 | 见第 10 节 |

### 复现命令

```powershell
cd arca\shell\src
(Select-String -Path styles.css,v2.css,runlite.css -Pattern 'var\(--dur-' -AllMatches).Matches.Count    # 73
(Select-String -Path styles.css,v2.css,runlite.css -Pattern 'transition[^;]*[0-9]+m?s\b' -AllMatches).Count # 0
(Select-String -Path styles.css,v2.css,runlite.css -Pattern 'var\(--ease-' -AllMatches).Matches.Count    # 77
(Select-String -Path styles.css,v2.css,runlite.css -Pattern 'mode-glider' -AllMatches).Count             # 0
```

## 9. 设置页与输入框（2026-11-29 20:30 核查）

结论：整页进入有，分区切换和输入框聚焦都没有；本轮补上后者。

| 位置 | 改之前 | 现在 |
| --- | --- | --- |
| 设置页整页进入 | 有：`styles.css:768` `.subpage, .home { animation: rise var(--dur-page) var(--ease-enter) }` | 未改 |
| 设置页分区切换 | 无：`settings.tsx:425` 起用 `{section === "x" && ...}` 条件渲染，点左侧导航时右侧整块硬切 | `motion.css` `.settings-body .panel-section`，160ms 上浮 4px；切换即挂载，正好触发 |
| 主输入框 composer | 有：`styles.css:574` `.composer { transition: box-shadow var(--dur-fast) var(--ease-standard) }` | 未改 |
| 设置页 `.field input` | 无：`styles.css:839` 聚焦时 box-shadow 从 0.5px 灰线直接跳到 1px 强调色 | 统一 160ms 过渡 box-shadow / border-color / background-color |
| `.settings-search` | 无：`runlite.css:1168` 只换 border-color | 同上 |
| `.editor-form input/select` | 无：`runlite.css:1072` | 同上 |
| `.question-input` / `.ws-create` / `.quick-open` / `.window-input` / `.profile-prompt` / `.ws-path input` / `.session-rename` | 全部硬跳 | 同上 |

### 并发写坏的修复

`motion.css` 在 16:55–20:30 之间被自动推进重复追加同一段规则，末段出现 7 份 `.settings-body .panel-section` 与 `input,textarea,select` 的重复块，行数 204 → 300。已用 `.tmp/dedupe-motion.mjs` 收敛为每样一份，行数 226。CSS 重复不影响正确性，但会让「覆盖率」统计失真。

教训：同一文件不要多段并行追加；追加前先 grep 标记，命中就跳过。

### 复现

```powershell
cd arca\shell\src
(Select-String -Path motion.css -Pattern 'settings-body .panel-section' -AllMatches).Matches.Count   # 1
(Select-String -Path motion.css -Pattern '^input,$' -AllMatches).Matches.Count                     # 1
(Select-String -Path styles.css -Pattern 'animation: rise' -AllMatches).Matches.Count              # 1
```

## 10. 退场动画（2026-11-29 22:55 落地，P8）

做法：`arca/shell/src/presence.ts` 的 `usePresence(open, exit = 200)`。
`open` 变 false 时不立刻卸载：先挂 `closing`，等 `--dur-exit`（200ms）后再从 DOM 摘掉，期间 `pointer-events: none`。
用计时器而不是 `animationend`：系统开着「减少动态效果」时动画会被压到 0.01ms，计时器照样收尾，不会出现关不掉的菜单。

| 已接入 | 位置 | 退场类 |
|---|---|---|
| 运行模式 / 工作模式 | `App.tsx` 的 `modePresence` `drivePresence` | `.mode-pop.is-closing` / `.mode-pop.drive-pop.is-closing` |
| 模型 / 思考深度 | `App.tsx` 的 `modelPresence` `depthPresence` | `.model-pop.is-closing` / `.depth-pop.is-closing` |
| 用量明细 | `App.tsx` `StatsMeter` 里的 `presence` | `.stats-pop.is-closing` |
| 快速打开（Ctrl+P） | `code.tsx:88` 的 `quickPresence` | `.quick-open.is-closing` + `.quick-mask.is-closing` |
| 提问卡 | `App.tsx:258` 的 `questionPresence`；`panels.tsx` `QuestionCard` 新增 `closing` 参数 | `.question-card.is-closing` |

CSS：`@keyframes apple-pop-out`（下移 6px + 98% 缩放，200ms `--ease-exit`）、`@keyframes apple-fade-out`（遮罩只淡出）。退出比进入（220ms）快一档：用户已经决定离开，动画只交代方向。

提问卡的坑：退场那 200ms 里 `question` 已经清空，内容要从 `lastQuestion` 这个 ref 里取，否则卡片会先变成空白再淡出。

接入新浮层的三步：

1. 组件里 `const p = usePresence(open);`，渲染条件从 `{open && ...}` 改成 `{p.mounted && ...}`。
2. 根元素 className 追加 `${p.closing ? " is-closing" : ""}`。
3. `motion.css` 的退出选择器列表里加上这个类。

**上一版的三项「未接入」已经全部处理完**：

- `.session-menu`（右键菜单）：`App.tsx` 里 `usePresence(Boolean(ctxMenu))`，并且把最后一份数据存进 `lastCtx` ref——
  退场那 200ms `ctxMenu` 已经是 `null`，不缓存的话菜单会先变空再淡出（和提问卡同一个坑）。
  `ctx-mask` 同时挂 `.is-closing` 淡出。
- `.ws-pop`（工作区选择器）：关闭动作不经过 `usePresence`，而是组件内自持退场——
  `requestClose()` 先置 `closing` 播 `apple-pop-out`，等 `EXIT_MS` 再通知父级卸载。
  父级三个调用点（切换/添加/移动/默认）都不用改，backdrop 点击、Esc、关闭键、取消键、选择成功后统一走它。
- `.icons-editor`：`panels.tsx` 里导出但全仓库无调用点，已按死代码删除（组件 194 行 + `EMOJI`/`DEFAULT_ICONS`/`DOCK_OPTIONS`），
  对应 `runlite.css` 170 行样式与 `motion.css` 两处选择器一并清掉，`.modal-backdrop` 遮罩保留。

### 复现

```powershell
cd arca
node scripts/check-motion.mjs   # 15 项一致性检查：时长、类名、遮罩、退出出口、curve
cd arca\shell\src
Select-String -Path motion.css -Pattern 'is-closing' -AllMatches | Measure-Object | Select-Object -ExpandProperty Count   # 13
Select-String -Path *.tsx -Pattern 'usePresence' | Measure-Object | Select-Object -ExpandProperty Count                  # 8
```
