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
| `--stagger` | 40ms | 列表错峰 |

原有 280ms 的工作台开合按 HIG 归到“大容器 280ms + Ease In Out”，单独保留。

### 圆角分级（已定义，暂未批量替换）

`--radius-sm` 8px / `--radius-md` 12px / `--radius-lg` 20px / `--radius-xl` 28px。
现有界面混用了 6–16px，统一会改变视觉，留作后续按页面逐步替换。

## 3. 已落地的动效

| 目标 | 改动 | 位置 |
|---|---|---|
| 弹层内容 | 淡入 + 上移 8px + 98%→100%，220ms Ease Out | `.icons-editor` `.quick-open` `.model-pop` `.stats-pop` `.question-card` |
| 遮罩 | 只淡入 160ms，不再整屏缩放 | `.modal-backdrop` |
| 弹层选项 | 逐条上浮 4px，错峰 40ms，最多 5 档 | `.question-option:nth-child()` |
| 列表/卡片 | 新行 160ms 淡入上浮 4px | `.todos > li` `.agent-card` `.usage-card` `.message:last-child` |
| 工具卡、批准卡 | 由 240ms rise 改为 160ms 行入场 | `.message:not(.settled) .tool/.approval` |
| 按钮按下 | 100%→97%→100%，120ms 轻微弹簧，用独立 `scale` 属性 | `.primary` `.ghost` `.send` `.chip` `.dock-tabs button` `.modes button` `.seg button` `.quick-icon` `.question-option` `.editor-row` `.session` 等 |
| 发送键 | 去掉原来 0.92 的缩放，避免和统一配方叠加成 0.89 | `.send:not(:disabled):active` |
| 分段控件 / 页签指示块 | 滑动 220ms 弹簧 + 透明度 160ms | `.mode-glider` `.tab-glider` |
| 工作台开合 | 280ms Ease In Out | `.work` |
| 通用入场 | `rise` 改为 8px + 99%→100% | `styles.css` 的 `@keyframes rise` |
| 减少动态效果 | 全局把时长压到 0.01ms、去掉延迟 | `prefers-reduced-motion: reduce` |

## 4. 曲线令牌替换记录

脚本 `.tmp/apple-curves.mjs` 做了机械替换，共 23 处：

- `cubic-bezier(0.22, 1, 0.36, 1)` → `var(--ease-enter)`：styles.css 9 处、v2.css 3 处、runlite.css 8 处；
- `cubic-bezier(.22,1,.36,1)` → `var(--ease-enter)`：runlite.css 2 处；
- `cubic-bezier(0.34, 1.36, 0.64, 1)` → `var(--ease-spring)`：styles.css 1 处。

旧的 `0.22, 1, 0.36, 1` 是 Ease Out Quint，前段太急、末段太钝；
换成 HIG 的 `0.2, 0.8, 0.2, 1` 后起手更稳，停下更柔。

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

- **没有退场动画**：React 卸载即消失。要做退场得引入挂载状态机或 View Transition API，属单独议题。
- **圆角未统一**：只定义了令牌，没有批量改，避免一次性改变整体视觉。
- **`ease` 未全量替换**：120ms 的颜色过渡里差异肉眼不可辨，保留原值以降低回归面。
- **`scale` 属性**：按下反馈用独立 `scale` 而非 `transform`，这样不会覆盖各组件自己的 `transform`（如选项的 translateX、发送键的缩放）。需要 Chromium 104+，项目现有环境满足。
