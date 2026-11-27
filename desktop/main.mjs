import electron from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { app, BrowserWindow, ipcMain, nativeTheme, shell, screen, Tray, Menu, nativeImage } = electron;

app.setAppUserModelId("com.runlite.desktop");

// 200% 缩放的 Windows 上，窗口按物理像素创建、页面又按 2 倍绘制，
// 侧栏和下半页会被窗口边缘裁掉。把渲染倍数钉成 1，让窗口多大页面就画多大，
// 再用默认缩放把字号补回顺手的大小。
app.commandLine.appendSwitch("force-device-scale-factor", String(Number(process.env.ARCA_DPR) || 1));
const ZOOM = Number(process.env.ARCA_ZOOM) || 1.4;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const PACKAGED = app.isPackaged;
// 便携版：数据放在 exe 旁边（electron-builder 会给出 PORTABLE_EXECUTABLE_DIR）；
// 开发版：仍放在仓库的 data/ 下。Electron 缓存、Local Storage、日志也一起放这里。
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR
  ? path.resolve(process.env.PORTABLE_EXECUTABLE_DIR)
  : PACKAGED
    ? path.dirname(process.execPath)
    : ROOT;
const DATA_ROOT = path.join(PORTABLE_DIR, "data");
const PORTABLE_DATA = path.join(DATA_ROOT, "electron");
const WORKSPACE_DIR = PACKAGED ? path.join(PORTABLE_DIR, "workspace") : "";
fs.mkdirSync(PORTABLE_DATA, { recursive: true });
if (WORKSPACE_DIR) fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
fs.mkdirSync(path.join(PORTABLE_DATA, "logs"), { recursive: true });
app.setName("RUN-LITE");
app.setPath("userData", PORTABLE_DATA);
app.setPath("logs", path.join(PORTABLE_DATA, "logs"));
// 单实例锁必须放在 userData 指到便携目录之后，否则会和开发版抢同一个默认锁。
const singleton = app.requestSingleInstanceLock();
if (!singleton) app.quit();
const SERVER = path.join(ROOT, "runtime", "server.mjs");

function note(message) {
  try {
    fs.appendFileSync(path.join(PORTABLE_DATA, "launch.log"), `${new Date().toISOString()} ${message}\n`);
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
  const preferred = Number(process.env.ARCA_PORT) || 38711;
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
async function startRuntime() {
  const port = await stablePort();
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
  runtime.stdout.on("data", (chunk) => process.stdout.write(`[runtime] ${chunk}`));
  runtime.stderr.on("data", (chunk) => process.stderr.write(`[runtime] ${chunk}`));
  runtime.on("exit", (code) => {
    runtime = null;
    if (!quitting) {
      console.error(`[runtime] 已退出（${code}）`);
    }
  });
  const base = `http://127.0.0.1:${port}/`;
  if (!(await reachable(base))) throw new Error("运行时没有起来");
  return base;
}


let hotBusy = false;
let hotPending = "";
let hotTimer = null;
let hotWatchers = [];

function deferHotReload(kind) {
  hotPending = hotPending === "runtime" ? "runtime" : kind;
  note(`hot reload deferred (${kind})`);
}

function applyHotReload(kind) {
  if (PACKAGED || hotTimer) return;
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
  hotTimer = setTimeout(async () => {
    hotTimer = null;
    if (hotBusy) {
      deferHotReload(kind);
      note("hot reload still busy at timer");
      return;
    }
    if (kind === "runtime") {
      stopRuntime();
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        const url = await startRuntime();
        win?.loadURL(url);
      } catch (error) {
        note(`hot restart runtime failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      win?.webContents.reloadIgnoringCache();
    }
  }, 1800);
}

function queueHotReload(kind) {
  if (PACKAGED) return;
  if (hotBusy) {
    deferHotReload(kind);
    return;
  }
  applyHotReload(kind);
}

function watchHotFiles() {
  if (PACKAGED) return;
  const dirs = [
    [path.join(ROOT, "runtime"), "runtime"],
    [path.join(ROOT, "shell", "dist"), "ui"],
  ];
  for (const [dir, kind] of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const watcher = fs.watch(dir, { recursive: true }, (_event, file) => {
        if (!file || String(file).includes("server.mjs.tmp")) return;
        queueHotReload(kind);
      });
      hotWatchers.push(watcher);
    } catch (error) {
      note(`watch ${kind} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function createWindow(url) {
  // 高分屏上工作区可能只比手机宽一点，窗口不能比屏幕还大
  const display = screen.getPrimaryDisplay();
  const bounds = display.bounds;
  // 渲染倍数固定为 1 之后，工作区尺寸报告的是物理像素的两倍，取一半刚好铺满屏幕
  const width = Number(process.env.ARCA_WIN_W) || Math.round(Math.min(1920, bounds.width));
  const height = Number(process.env.ARCA_WIN_H) || Math.round(Math.min(1200, bounds.height));
  const icon = path.join(HERE, "icons", "icon.ico");

  win = new BrowserWindow({
    width,
    height,
    x: 0,
    y: 0,
    minWidth: 480,
    minHeight: 380,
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
  if (process.env.ARCA_DEBUG) win.webContents.once("did-finish-load", () => {
    const display = screen.getPrimaryDisplay();
    console.log("[win]", JSON.stringify({ ratio: display.scaleFactor, work: display.workAreaSize, bounds: win?.getBounds(), content: win?.getContentSize() }));
    void win?.webContents
      .executeJavaScript("JSON.stringify({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })")
      .then((shot) => console.log("[vp]", shot));
  });
  win.loadURL(url);

  // 外链交给系统浏览器，窗口本身只装界面。
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    void shell.openExternal(target);
    return { action: "deny" };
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

function stopRuntime() {
  if (!runtime) return;
  const child = runtime;
  runtime = null;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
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
  if (!hotBusy && hotPending) {
    const kind = hotPending;
    hotPending = "";
    applyHotReload(kind);
  }
});
ipcMain.on("win:zoom", (_event, factor) => {
  const value = Math.min(2.4, Math.max(0.8, Number(factor) || ZOOM));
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
    watchHotFiles();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    note(`启动失败：${message}`);
    console.error(message);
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
