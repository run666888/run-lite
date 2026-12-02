import electron from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronUpdater from "electron-updater";
import { changedSince, ignoredHotFile, treeStamp } from "./hot-rules.mjs";

const { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell, screen, Tray, Menu, nativeImage } = electron;
const { autoUpdater } = electronUpdater;

app.setAppUserModelId("com.runlite.desktop");

// 200% 缩放的 Windows 上，窗口按物理像素创建、页面又按 2 倍绘制，
// 侧栏和下半页会被窗口边缘裁掉。把渲染倍数钉成 1，让窗口多大页面就画多大，
// 再用默认缩放把字号补回顺手的大小。
app.commandLine.appendSwitch("force-device-scale-factor", String(Number(process.env.ARCA_DPR) || 1));
const ZOOM = Number(process.env.ARCA_ZOOM) || 1.4;

// 目录搬家：同盘直接改名，跨盘（安装目录在 C:、用户目录在别的盘）就复制再删。
function moveDirectory(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch {
    fs.cpSync(from, to, { recursive: true, force: true });
    fs.rmSync(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const PACKAGED = app.isPackaged;
// 便携版：数据放在 exe 旁边（electron-builder 会给出 PORTABLE_EXECUTABLE_DIR），拔盘即走。
// 安装版：数据放用户目录，覆盖安装或升级不会把 data/ 和 workspace/ 一起换掉。
// 开发版：仍放在仓库的 data/ 下。
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR
  ? path.resolve(process.env.PORTABLE_EXECUTABLE_DIR)
  : null;
const INSTALL_DIR = path.dirname(process.execPath);
const APP_HOME = PORTABLE_DIR || (PACKAGED ? path.join(app.getPath("appData"), "RUN-LITE") : ROOT);
let DATA_ROOT = path.join(APP_HOME, "data");
let PORTABLE_DATA = path.join(DATA_ROOT, "electron");
let WORKSPACE_DIR = PACKAGED ? path.join(APP_HOME, "workspace") : "";
// 老版本把 data/ 和 workspace/ 写在安装目录里。第一次升上来时搬进用户目录；
// 搬不动就留在原地继续用——会话还在比目录整齐重要。
if (PACKAGED && !PORTABLE_DIR) {
  const legacyData = path.join(INSTALL_DIR, "data");
  const legacyWorkspace = path.join(INSTALL_DIR, "workspace");
  const fresh =
    !fs.existsSync(path.join(DATA_ROOT, "sessions.json")) && !fs.existsSync(path.join(DATA_ROOT, "config.json"));
  if (fresh && fs.existsSync(legacyData)) {
    try {
      fs.mkdirSync(APP_HOME, { recursive: true });
      moveDirectory(legacyData, DATA_ROOT);
      if (fs.existsSync(legacyWorkspace)) moveDirectory(legacyWorkspace, WORKSPACE_DIR);
    } catch {
      DATA_ROOT = legacyData;
      PORTABLE_DATA = path.join(DATA_ROOT, "electron");
      WORKSPACE_DIR = fs.existsSync(legacyWorkspace) ? legacyWorkspace : "";
    }
  }
}
try {
  fs.mkdirSync(PORTABLE_DATA, { recursive: true });
  if (WORKSPACE_DIR) fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  fs.mkdirSync(path.join(PORTABLE_DATA, "logs"), { recursive: true });
} catch (error) {
  // 以前这里没有兜底：目录建不出来时窗口一直不出现，用户只看到进程闪一下。
  const reason = error instanceof Error ? error.message : String(error);
  dialog.showErrorBox("RUN-LITE 起不来", `数据目录建不出来：\n${PORTABLE_DATA}\n\n${reason}`);
  app.exit(1);
  throw error;
}
app.setName("RUN-LITE");
app.setPath("userData", PORTABLE_DATA);
app.setPath("logs", path.join(PORTABLE_DATA, "logs"));
// 单实例锁必须放在 userData 指到便携目录之后，否则会和开发版抢同一个默认锁。
const singleton = app.requestSingleInstanceLock();
if (!singleton) app.quit();
const SERVER = path.join(ROOT, "runtime", "server.mjs");

// 启动日志会被 hot reload 事件刷，一天能长到几 MB：超过 1MB 就换一份，
// 只留一份旧文件，查问题时看 launch.log 和 launch.log.1 足够。
const LAUNCH_LOG = path.join(PORTABLE_DATA, "launch.log");
function note(message) {
  try {
    if (fs.existsSync(LAUNCH_LOG) && fs.statSync(LAUNCH_LOG).size > 1024 * 1024) {
      fs.renameSync(LAUNCH_LOG, `${LAUNCH_LOG}.1`);
    }
  } catch {
    // 轮转失败就继续往原文件写
  }
  try {
    fs.appendFileSync(LAUNCH_LOG, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // 启动日志写不进去也不影响窗口
  }
}
const DIST = path.join(ROOT, "shell", "dist");
const DEV = process.argv.includes("--dev");
const DEV_URL = "http://127.0.0.1:5174/";

let runtime = null;
let win = null;
let tray = null;
let quitting = false;
let stopping = false;
let runtimeRestarts = 0;
let runtimePort = 0;
// 同一时刻只允许有一个「启动运行时」在跑：热重载和退出自动重启曾经各起一个，
// 两个运行时抢同一份数据，表现就是对话丢、端口来回跳。
let startPromise = null;

function showWindow() {
  if (!win) return;
  note("tray -> show window");
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray(icon) {
  if (tray) return;
  try {
    const image = nativeImage.createFromPath(icon);
    tray = new Tray(image.isEmpty() ? icon : image.resize({ width: 16, height: 16 }));
    tray.setToolTip("RUN-LITE · 点开继续用");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "显示 RUN-LITE", click: showWindow },
        { label: "隐藏到托盘", click: () => win?.hide() },
        {
          label: "检查更新",
          click: () => {
            updateWanted = true;
            void autoUpdater.checkForUpdates().catch(() => {});
          },
        },
        { type: "separator" },
        {
          label: "退出 RUN-LITE",
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
    tray.on("click", showWindow);
    tray.on("double-click", showWindow);
  } catch (error) {
    note(`托盘没起来：${error instanceof Error ? error.message : String(error)}`);
  }
}

// ── 一键更新 ────────────────────────────────────────────────────────────
// 安装版（electron-builder 的 NSIS）通过 GitHub Release 的 latest.yml 检查新版本：
// 点一次「检查更新」= 检查 + 自动下载，下载完按钮变成「重启并安装」，点一下就地升级。
// 开发版没有更新源，直接回 dev 状态，免得误触。
let updateState = {
  state: app.isPackaged ? "idle" : "dev",
  version: app.getVersion(),
  available: null,
  percent: 0,
  error: "",
};
let updateWanted = false;

function pushUpdate(patch) {
  updateState = { ...updateState, ...patch };
  win?.webContents.send("update:state", updateState);
  return updateState;
}

function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => pushUpdate({ state: "checking", error: "" }));
  autoUpdater.on("update-available", (info) => {
    const available = {
      version: String(info?.version ?? ""),
      date: info?.releaseDate ?? "",
      notes: typeof info?.releaseNotes === "string" ? info.releaseNotes.slice(0, 600) : "",
    };
    pushUpdate({ state: "available", available, percent: 0, error: "" });
    if (!updateWanted) return;
    void autoUpdater.downloadUpdate().catch((error) => pushUpdate({ state: "error", error: String(error?.message ?? error) }));
  });
  autoUpdater.on("update-not-available", () => pushUpdate({ state: "latest", available: null, error: "" }));
  autoUpdater.on("download-progress", (progress) => pushUpdate({ state: "downloading", percent: Math.round(progress?.percent ?? 0) }));
  autoUpdater.on("update-downloaded", (info) =>
    pushUpdate({ state: "ready", percent: 100, available: { version: String(info?.version ?? updateState.available?.version ?? "") } }),
  );
  autoUpdater.on("error", (error) => pushUpdate({ state: "error", error: String(error?.message ?? error) }));
  // 启动 8 秒后静默查一次：有新版先把小红点/版本号挂出来，不擅自下载。
  setTimeout(() => {
    void autoUpdater.checkForUpdates().catch(() => {});
  }, 8000);
}

ipcMain.handle("update:state", () => updateState);

ipcMain.handle("update:check", async () => {
  if (!app.isPackaged) return pushUpdate({ state: "dev" });
  updateWanted = true;
  pushUpdate({ state: "checking", error: "" });
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    pushUpdate({ state: "error", error: String(error?.message ?? error) });
  }
  return updateState;
});

ipcMain.handle("update:install", () => {
  if (updateState.state !== "ready") return false;
  quitting = true;
  // isSilent=false 走安装向导，isForceRunAfter=true 装完自动打开。
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return true;
});

const RUNTIME_LOG = path.join(PORTABLE_DATA, "logs", "runtime.log");

// 打包版没有控制台，运行时的 stdout/stderr 之前直接写进 process.stdout，
// 等于丢掉——用户报「闪退」时手上一条线索都没有。这里落盘，超 2MB 轮转一份。
function runtimeLog(chunk) {
  try {
    if (fs.existsSync(RUNTIME_LOG) && fs.statSync(RUNTIME_LOG).size > 2 * 1024 * 1024) {
      fs.renameSync(RUNTIME_LOG, `${RUNTIME_LOG}.1`);
    }
    fs.appendFileSync(RUNTIME_LOG, `${new Date().toISOString()} ${String(chunk).trimEnd()}\n`);
  } catch {
    // 日志写不进去也不影响运行
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// 固定端口的意义：localStorage/主题/字号/草稿都按 origin 存，端口一变就全丢。
function portFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(true));
    });
  });
}

async function stablePort() {
  // 和 runtime/server.mjs 的默认端口保持一致：手动 `node runtime/server.mjs` 起的那份占着 3871 时，
  // 桌面端要能在它附近探测到「已占用」，而不是从 38711 另起一份互不相认。
  const preferred = Number(process.env.ARCA_PORT) || 3871;
  for (let port = preferred; port < preferred + 10; port += 1) {
    if (await portFree(port)) return port;
  }
  return freePort();
}

async function reachable(url, tries = 150) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`${url}health`);
      if (res.ok) return true;
    } catch {
      // 运行时还在启动
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

// 用 Electron 自带的 Node 跑运行时，机器上不需要另外装 node。
function startRuntime() {
  if (startPromise) return startPromise;
  startPromise = doStartRuntime().finally(() => {
    startPromise = null;
  });
  return startPromise;
}

async function doStartRuntime() {
  // 上一份运行时还活着就先请它退出：两个运行时共写一份 sessions.json，
  // 各自的内存快照会互相覆盖，用户表现是「刚发的几句对话没了」。
  if (runtime) {
    await stopRuntime();
  }
  // 上一轮 stopRuntime 留下的标志要清掉，否则新运行时真挂了也不会被自动拉起。
  stopping = false;
  const port = await stablePort();
  runtimePort = port;
  note(`启动运行时，端口 ${port}`);
  runtime = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      ARCA_PORT: String(port),
      ARCA_DATA: DATA_ROOT,
      ...(WORKSPACE_DIR ? { ARCA_WORKSPACE: WORKSPACE_DIR } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const child = runtime;
  child.stdout.on("data", (chunk) => {
    process.stdout.write(`[runtime] ${chunk}`);
    runtimeLog(chunk);
  });
  child.stderr.on("data", (chunk) => {
    process.stderr.write(`[runtime] ${chunk}`);
    runtimeLog(chunk);
  });
  child.on("exit", (code, signal) => {
    const current = runtime === child;
    if (current) runtime = null;
    runtimeLog(`运行时退出 code=${code} signal=${signal ?? ""}`);
    if (quitting) return;
    // 已经被新运行时替换掉的旧进程，退出时不再触发重启；否则会越重启越多。
    if (!current) {
      if (stopping) stopping = false;
      return;
    }
    if (stopping) {
      stopping = false;
      return;
    }
    // 已经有启动在进行（热重载或上一次自动重启）就交给它，别并排再起一个。
    if (startPromise) return;
    // 运行时没了，界面只剩一个连不上的壳。自动拉起来，别让用户对着灰屏重启程序。
    if (runtimeRestarts >= 3) {
      runtimeLog("连续重启 3 次仍失败，停止自动重启");
      win?.webContents.send("win:notice", {
        kind: "error",
        message: "运行时反复退出，已停止自动重启。日志在 data/electron/logs/runtime.log。",
      });
      return;
    }
    runtimeRestarts += 1;
    win?.webContents.send("win:notice", { kind: "reload", message: `运行时中断（${code}），正在自动重启。` });
    void (async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      try {
        const base = await startRuntime();
        win?.loadURL(base);
        runtimeRestarts = 0;
        runtimeLog("运行时已重启");
      } catch (error) {
        runtimeLog(`自动重启失败：${error instanceof Error ? error.message : String(error)}`);
      }
    })();
  });
  const base = `http://127.0.0.1:${port}/`;
  if (!(await reachable(base))) throw new Error("运行时没有起来");
  return base;
}


let hotBusy = false;
let hotPending = "";
let hotTimer = null;
let hotSettle = null;
let hotQueue = "";
let hotQueueTimer = null;
let hotWatchers = [];
const hotStamps = new Map();

function hotDir(kind) {
  return kind === "runtime" ? path.join(ROOT, "runtime") : path.join(ROOT, "shell", "dist");
}

function deferHotReload(kind) {
  const first = !hotPending;
  hotPending = hotPending === "runtime" ? "runtime" : kind;
  // 一次保存会拆出十几条事件，只在第一下记一行，日志才看得清
  if (first) note(`hot reload deferred (${kind})`);
}

// 流式回答还在跑的时候不能重载：等界面报「闲」满 8 秒再动手。
function armHotSettle() {
  if (hotSettle) clearTimeout(hotSettle);
  hotSettle = setTimeout(async () => {
    hotSettle = null;
    if (!hotPending) return;
    // 界面偶尔漏报「闲」（重载、渲染进程崩过、长连接断在半路），
    // 本地标记一旦卡在忙，热重载就再也不动手了。这里以运行时的真实状态为准。
    if (hotBusy && !(await runtimeBusy())) {
      hotBusy = false;
      note("hot busy 按运行时实际状态复位");
    }
    if (hotBusy) return;
    const kind = hotPending;
    hotPending = "";
    // 忙的时候事件照样在报，但内容可能只是 Windows 重放的旧事件；
    // 真正动手前再看一眼指纹，别为没变的东西重启运行时。
    const stamp = treeStamp(hotDir(kind));
    if (!changedSince(hotStamps.get(kind), stamp)) {
      note(`hot reload skipped (${kind} 没变，忙时重放)`);
      return;
    }
    hotStamps.set(kind, stamp);
    applyHotReload(kind);
  }, 8000);
}

function applyHotReload(kind) {
  if (PACKAGED) return;
  if (hotTimer) {
    // 1.8 秒等待期内又保存了一次：记下来，等这次执行完再排。
    deferHotReload(kind);
    return;
  }
  if (hotBusy) {
    deferHotReload(kind);
    note("hot reload still busy");
    return;
  }
  const target = win;
  if (!target) return;
  note(`hot reload ${kind}`);
  target.webContents.send("win:notice", {
    kind: "reload",
    message: kind === "runtime" ? "运行时已更新，界面会重新连接，会话不会丢。" : "界面已更新，正在重新加载。",
  });
  hotTimer = setTimeout(() => {
    hotTimer = null;
    void runHotReload(kind, 0);
  }, 1800);
}

// 运行时自己的忙碌状态。前端上报的 win:busy 在页面卡住、断线重连时会漏报，
// 而一次回答正在流式生成时重启运行时，用户看到的就是「说到一半断了」。
async function runtimeBusy() {
  if (!runtimePort) return false;
  try {
    const res = await fetch(`http://127.0.0.1:${runtimePort}/health`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return false;
    const body = await res.json();
    return Boolean(body?.busy);
  } catch {
    return false;
  }
}

async function runHotReload(kind, waited) {
  if (hotBusy) {
    deferHotReload(kind);
    note("hot reload still busy at timer");
    return;
  }
  // 有回合在跑就等：每 3 秒探一次，最多等 400 次（约 20 分钟）。
  if (kind === "runtime" && runtime && (await runtimeBusy())) {
    if (waited >= 400) {
      note(`hot reload 等待回合超时，放弃本次（${kind}），下次保存再试`);
      deferHotReload(kind);
      return;
    }
    if (waited % 10 === 0) note(`hot reload 等回合收尾（第 ${waited + 1} 次探测）`);
    hotTimer = setTimeout(() => {
      hotTimer = null;
      void runHotReload(kind, waited + 1);
    }, 3000);
    return;
  }
  if (kind === "runtime") {
    // 先立旗子：这次退出是我们主动干的，exit 回调别再排一次自动重启，
    // 否则它会和这里同时 startRuntime，起出两个运行时。
    stopping = true;
    const before = runtimePort;
    await requestShutdown();
    await stopRuntime();
    try {
      const url = await startRuntime();
      // 端口没变就不用重载页面：EventSource 会自己重连，草稿、滚动位置都留着。
      if (runtimePort === before) {
        note("运行时端口未变，界面不重载");
      } else {
        win?.loadURL(url);
      }
    } catch (error) {
      note(`hot restart runtime failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else {
    win?.webContents.reloadIgnoringCache();
  }
  hotStamps.set(kind, treeStamp(hotDir(kind)));
  if (hotPending) {
    const next = hotPending;
    hotPending = "";
    hotQueue = "";
    hotStamps.set(next, treeStamp(hotDir(next)));
    applyHotReload(next);
  }
}

// 一次保存会拆出 2–4 个 fs.watch 事件：合并 500ms，再用目录指纹确认真的变了。
function queueHotReload(kind) {
  if (PACKAGED) return;
  if (hotBusy) {
    deferHotReload(kind);
    return;
  }
  hotQueue = hotQueue === "runtime" ? "runtime" : kind;
  if (hotQueueTimer) return;
  hotQueueTimer = setTimeout(() => {
    hotQueueTimer = null;
    const next = hotQueue;
    hotQueue = "";
    if (!next) return;
    if (hotBusy) {
      deferHotReload(next);
      return;
    }
    const stamp = treeStamp(hotDir(next));
    if (!changedSince(hotStamps.get(next), stamp)) {
      note(`hot reload skipped (${next} 没变)`);
      return;
    }
    hotStamps.set(next, stamp);
    applyHotReload(next);
  }, 500);
}

function watchHotFiles() {
  if (PACKAGED) return;
  const dirs = [
    [path.join(ROOT, "runtime"), "runtime"],
    [path.join(ROOT, "shell", "dist"), "ui"],
  ];
  for (const [dir, kind] of dirs) {
    if (!fs.existsSync(dir)) continue;
    hotStamps.set(kind, treeStamp(dir));
    try {
      const watcher = fs.watch(dir, { recursive: true }, (_event, file) => {
        if (ignoredHotFile(file)) return;
        // 一次构建会连着报几百个文件，只在批次的第一条记日志，后面交给合并队列。
        if (!hotQueueTimer && !hotBusy) note(`watch ${kind}: ${file}`);
        queueHotReload(kind);
      });
      hotWatchers.push(watcher);
    } catch (error) {
      note(`watch ${kind} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  note("hot guard v2 已装载（临时文件过滤 / 500ms 合并 / 8s 静默 / 目录指纹）");
}

function windowFrame() {
  // 开在鼠标所在的那块屏上。工作区已经扣掉任务栏，窗口不会伸到屏外被裁掉。
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  const tight = area.width <= 1440 || area.height <= 860;
  const margin = tight ? 0 : Math.round(Math.min(32, area.width * 0.015));
  const maxW = Math.max(320, area.width - margin * 2);
  const maxH = Math.max(240, area.height - margin * 2);
  const wantedW = Number(process.env.ARCA_WIN_W) || maxW;
  const wantedH = Number(process.env.ARCA_WIN_H) || maxH;
  const width = Math.round(Math.min(maxW, Math.max(Math.min(480, maxW), wantedW)));
  const height = Math.round(Math.min(maxH, Math.max(Math.min(380, maxH), wantedH)));
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

function createWindow(url) {
  const frame = windowFrame();
  const icon = path.join(HERE, "icons", "icon.ico");

  win = new BrowserWindow({
    ...frame,
    minWidth: Math.min(480, frame.width),
    minHeight: Math.min(380, frame.height),
    backgroundColor: "#00000000",
    transparent: true,
    title: "RUN-LITE",
    autoHideMenuBar: true,
    show: false,
    // 自绘标题栏：系统标题栏的深色底和界面底色接不上，整块换掉。
    frame: false,
    ...(fs.existsSync(icon) ? { icon } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      preload: path.join(HERE, "preload.cjs"),
    },
  });

  if (fs.existsSync(icon)) win.setIcon(icon);
  win.setMenuBarVisibility(false);
  win.on("close", (event) => {
    if (quitting) {
      note("close -> quitting");
      return;
    }
    note("close -> hide to tray");
    event.preventDefault();
    win?.hide();
  });
  const sendWindowState = () => {
    win?.webContents.send("win:state", { maximized: win.isMaximized(), fullscreen: win.isFullScreen() });
  };
  win.on("maximize", sendWindowState);
  win.on("unmaximize", sendWindowState);
  win.on("enter-full-screen", sendWindowState);
  win.on("leave-full-screen", sendWindowState);
  win.once("ready-to-show", () => {
    win?.webContents.setZoomFactor(ZOOM);
    win?.show();
  });
  // 页面一刷新，界面那侧的「正在生成」状态就没了：本地忙标记必须跟着复位，
  // 否则热重载会一直等在忙上，直到用户手动重启整个程序。
  win.webContents.on("did-finish-load", () => {
    if (!hotBusy) return;
    hotBusy = false;
    note("页面加载完成，hot busy 已复位");
    if (hotPending) armHotSettle();
  });
  win.webContents.on("render-process-gone", () => {
    if (!hotBusy && !hotPending) return;
    hotBusy = false;
    note("渲染进程退出，hot busy 已复位");
    if (hotPending) armHotSettle();
  });
  if (process.env.ARCA_DEBUG) win.webContents.once("did-finish-load", () => {
    const display = screen.getPrimaryDisplay();
    console.log("[win]", JSON.stringify({ ratio: display.scaleFactor, work: display.workAreaSize, bounds: win?.getBounds(), content: win?.getContentSize() }));
    void win?.webContents
      .executeJavaScript("JSON.stringify({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })")
      .then((shot) => console.log("[vp]", shot));
  });
  win.loadURL(url);

  // 外链交给系统浏览器，窗口本身只装界面。
  const openOutside = (target) => {
    try {
      const parsed = new URL(String(target));
      if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:") {
        void shell.openExternal(parsed.toString());
        return;
      }
      note(`拒绝打开非 http(s) 链接：${String(target).slice(0, 160)}`);
    } catch {
      note(`拒绝打开无法解析的链接：${String(target).slice(0, 160)}`);
    }
  };
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    openOutside(target);
    return { action: "deny" };
  });

  // 主窗口只允许停在运行时自己的 origin：对话里的 Markdown 链接是普通 <a href>，
  // 没有 target="_blank"，不拦就会把整个界面导航成网页（frameless、无地址栏，回不来）。
  const home = new URL(url);
  win.webContents.on("will-navigate", (event, target) => {
    let next = null;
    try {
      next = new URL(target);
    } catch {
      next = null;
    }
    if (next && next.origin === home.origin) return;
    event.preventDefault();
    note(`拦截主窗口导航：${String(target).slice(0, 160)}`);
    openOutside(target);
  });
  win.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
    note("拦截 <webview> 挂载");
  });

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const toggle = input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i");
    if (toggle) {
      win?.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  win.on("closed", () => {
    win = null;
  });
}

async function requestShutdown() {
  const port = runtimePort;
  if (!port) return;
  try {
    await fetch(`http://127.0.0.1:${port}/shutdown`, { method: "POST", headers: { "x-arca-shutdown": "1" } });
    await new Promise((resolve) => setTimeout(resolve, 500));
  } catch {
    // 运行时不在了就直接杀
  }
}
function stopRuntime() {
  if (!runtime) return Promise.resolve();
  const child = runtime;
  runtime = null;
  stopping = true;
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    child.once("exit", done);
    // 落盘、收尾一般几十毫秒；最多等 3 秒，别让热重载卡死在这里。
    setTimeout(done, 3000);
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
    }
  });
}

nativeTheme.themeSource = "dark";

ipcMain.on("win:minimize", () => win?.minimize());
ipcMain.on("win:toggle", () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on("win:close", () => win?.close());
ipcMain.on("win:busy", (_event, value) => {
  hotBusy = Boolean(value);
  if (hotBusy) {
    if (hotSettle) {
      clearTimeout(hotSettle);
      hotSettle = null;
    }
    return;
  }
  if (hotPending) armHotSettle();
});
ipcMain.on("win:zoom", (_event, factor) => {
  const value = Math.min(2.4, Math.max(0.5, Number(factor) || ZOOM));
  win?.webContents.setZoomFactor(value);
});

// 最大化时按住标题栏拖：先还原成普通大小，再跟着鼠标走。
let titleDrag = null;
ipcMain.on("win:drag-start", () => {
  if (!win) return;
  const cursor = screen.getCursorScreenPoint();
  const maximized = win.isMaximized();
  const bounds = win.getBounds();
  titleDrag = {
    cursor,
    restored: !maximized,
    bounds,
    normal: win.getNormalBounds(),
    anchor: maximized ? null : { x: cursor.x - bounds.x, y: cursor.y - bounds.y },
  };
});
ipcMain.on("win:drag-move", () => {
  if (!win || !titleDrag) return;
  const point = screen.getCursorScreenPoint();
  if (!titleDrag.restored) {
    if (Math.hypot(point.x - titleDrag.cursor.x, point.y - titleDrag.cursor.y) < 5) return;
    const full = titleDrag.bounds;
    const normal = titleDrag.normal;
    const ratio =
      full.width > 0 ? Math.min(0.9, Math.max(0.1, (titleDrag.cursor.x - full.x) / full.width)) : 0.5;
    const x = Math.round(point.x - normal.width * ratio);
    const y = Math.round(point.y - 18);
    win.unmaximize();
    win.setBounds({ x, y, width: normal.width, height: normal.height }, false);
    // 立刻让渲染层切回圆角，不等 unmaximize 事件排队
    win.webContents.send("win:state", { maximized: false, fullscreen: false });
    titleDrag.anchor = { x: point.x - x, y: point.y - y };
    titleDrag.restored = true;
    return;
  }
  if (!titleDrag.anchor) return;
  win.setPosition(Math.round(point.x - titleDrag.anchor.x), Math.round(point.y - titleDrag.anchor.y), false);
});
ipcMain.on("win:drag-end", () => {
  titleDrag = null;
});

app.whenReady().then(async () => {
  if (!singleton) return;
  try {
    const url = DEV ? DEV_URL : await startRuntime();
    if (!DEV && !(await reachable(url))) {
      throw new Error(`找不到构建好的界面：${DIST} 里还没有 index.html，先跑 npm run build`);
    }
    createWindow(url);
    createTray(path.join(HERE, "icons", "icon.ico"));
    setupUpdater();
    watchHotFiles();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    note(`启动失败：${message}`);
    console.error(message);
    // 别让窗口一闪就没了：说清楚卡在哪，用户才知道是端口、构建还是权限。
    dialog.showErrorBox("RUN-LITE 没起来", message);
    app.quit();
  }
});

app.on("second-instance", showWindow);

app.on("activate", () => {
  if (win === null) {
    void (async () => {
      const url = DEV ? DEV_URL : await startRuntime();
      createWindow(url);
    })();
  }
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", () => {
  quitting = true;
  stopRuntime();
});
