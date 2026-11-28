// NapCat 集成：找到安装位置、看状态、从 RUN-LITE 里起停。
// NapCat 本身不是独立服务，它注入到桌面版 QQ 的进程里，所以「启动」= 提权跑一次注入，
// 「停止」= 结束那个 QQ 进程。提权会弹 UAC，这一步只能由用户点确认，脚本不绕过。

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { qqCall } from "./qq.mjs";

// 常见位置；用户显式配了 dir 就以配置优先。
const DEFAULT_DIRS = ["D:\\NapCat", "C:\\NapCat", path.join(os.homedir(), "NapCat")];
const DEFAULT_QQ = ["D:\\QQ\\QQ.exe", "C:\\Program Files\\Tencent\\QQNT\\QQ.exe", "C:\\Program Files (x86)\\Tencent\\QQNT\\QQ.exe"];
const WEBUI_PORT = 6099;

export function normalizeNapcat(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    // 留空就自动探测
    dir: typeof source.dir === "string" ? source.dir.trim().slice(0, 300) : "",
    // 快速登录的号（NapCat 记住登录态之后不用扫码）
    account: typeof source.account === "string" ? source.account.replace(/[^\d]/g, "").slice(0, 12) : "",
    qqPath: typeof source.qqPath === "string" ? source.qqPath.trim().slice(0, 300) : "",
    // 打开 RUN-LITE 时顺手把 NapCat 拉起来（会弹 UAC，默认关着）
    autoStart: source.autoStart === true,
  };
}

function readWebuiToken(dir) {
  try {
    const file = path.join(dir, "Shell", "config", "webui.json");
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof raw.token === "string" ? raw.token : "";
  } catch {
    return "";
  }
}

// 逐个候选目录找 Shell\napcat.mjs，顺便确认 QQ 在哪。
export function detectInstall(napcat = normalizeNapcat(null)) {
  const seen = new Set();
  const dirs = [napcat.dir, ...DEFAULT_DIRS].filter((dir) => {
    if (!dir || seen.has(dir)) return false;
    seen.add(dir);
    return true;
  });
  let dir = "";
  let shellDir = "";
  for (const candidate of dirs) {
    const shell = path.join(candidate, "Shell");
    if (fs.existsSync(path.join(shell, "napcat.mjs")) || fs.existsSync(path.join(shell, "NapCatWinBootMain.exe"))) {
      dir = candidate;
      shellDir = shell;
      break;
    }
  }
  const launcher = shellDir ? path.join(shellDir, "launcher.bat") : "";
  const qqCandidates = [napcat.qqPath, ...DEFAULT_QQ].filter(Boolean);
  const qqPath = qqCandidates.find((file) => fs.existsSync(file)) ?? "";
  return {
    installed: Boolean(shellDir),
    dir,
    shellDir,
    launcher,
    qqPath,
    webuiToken: dir ? readWebuiToken(dir) : "",
  };
}

function portOpen(host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function baseParts(qq) {
  try {
    const url = new URL(qq?.baseUrl || "http://127.0.0.1:3000");
    return { host: url.hostname || "127.0.0.1", port: Number(url.port || 3000) };
  } catch {
    return { host: "127.0.0.1", port: 3000 };
  }
}

export async function napcatStatus(qq, napcat) {
  const install = detectInstall(napcat);
  const { host, port } = baseParts(qq);
  const [httpOpen, webuiOpen] = await Promise.all([portOpen(host, port), portOpen("127.0.0.1", WEBUI_PORT)]);
  let online = null;
  let nickname = "";
  let userId = "";
  if (httpOpen) {
    try {
      // OneBot 11 的返回是 { status, retcode, data }，真正的字段在 data 里。
      const info = await qqCall(qq, "get_login_info", {});
      const profile = info?.data ?? info ?? {};
      userId = profile.user_id ? String(profile.user_id) : "";
      nickname = typeof profile.nickname === "string" ? profile.nickname : "";
      const state = await qqCall(qq, "get_status", {});
      const health = state?.data ?? state ?? {};
      online = typeof health.online === "boolean" ? health.online : null;
    } catch {
      online = false;
    }
  }
  return {
    installed: install.installed,
    dir: install.dir,
    qqPath: install.qqPath,
    launcher: install.launcher,
    account: install.installed ? napcat.account : "",
    httpHost: host,
    httpPort: port,
    httpOpen,
    webuiOpen,
    webuiPort: WEBUI_PORT,
    online,
    nickname,
    userId,
    running: httpOpen || webuiOpen,
  };
}

// 每次起停前重写这两个脚本，账号换了也能对上；脚本自己留住控制台（NapCat 跟着窗口活）。
function writeScripts(install, account) {
  if (!install.installed) throw new Error("没找到 NapCat，先装一个或者把安装目录填对。");
  const shell = install.shellDir;
  const startBat = path.join(install.dir, "start-napcat.bat");
  const stopBat = path.join(install.dir, "stop-napcat.bat");
  const login = account ? ` -q ${account}` : "";
  fs.writeFileSync(
    startBat,
    [
      "@echo off",
      "chcp 65001 >nul",
      "rem 由 RUN-LITE 生成：注入 NapCat 到桌面 QQ，这个窗口不能关",
      `cd /d "${shell}"`,
      `call "${path.join(shell, "launcher.bat")}"${login}`,
      "pause",
      "",
    ].join("\r\n"),
    "utf8",
  );
  fs.writeFileSync(
    stopBat,
    [
      "@echo off",
      "rem 由 RUN-LITE 生成：结束宿主 QQ 进程（NapCat 跟着一起退出）",
      "taskkill /IM QQ.exe /F >nul 2>&1",
      "ping -n 2 127.0.0.1 >nul",
      "",
    ].join("\r\n"),
    "utf8",
  );
  return { startBat, stopBat };
}

// 以管理员身份运行某个 .bat：Start-Process -Verb RunAs 会弹 UAC，用户点「是」才继续。
function runElevated(file) {
  spawn(
    "powershell.exe",
    ["-NoProfile", "-Command", `Start-Process -FilePath '${file}' -WorkingDirectory '${path.dirname(file)}' -Verb RunAs`],
    { detached: true, stdio: "ignore", windowsHide: true },
  ).unref();
}

export async function startNapcat(qq, napcat) {
  const install = detectInstall(napcat);
  if (!install.installed) throw new Error("没找到 NapCat，安装目录填对之后再来。");
  if (!install.qqPath) throw new Error("没找到桌面版 QQ，NapCat 得挂在它上面。");
  const { startBat } = writeScripts(install, napcat.account);
  const { host, port } = baseParts(qq);
  if (await portOpen(host, port)) return { started: true, note: "NapCat 本来就在跑。" };
  runElevated(startBat);
  // 注入 + 登录要几秒，最多等 40 秒看端口起没起。
  for (let index = 0; index < 40; index += 1) {
    await sleep(1000);
    if (await portOpen(host, port)) return { started: true, note: "已经起来了。" };
  }
  return { started: false, note: "等了一会儿端口还没开：UAC 窗口点过「是」了吗？看那个控制台里的报错。" };
}

export async function stopNapcat(napcat) {
  const install = detectInstall(napcat);
  if (!install.installed) throw new Error("没找到 NapCat 安装目录。");
  const { stopBat } = writeScripts(install, napcat.account);
  runElevated(stopBat);
  for (let index = 0; index < 15; index += 1) {
    await sleep(1000);
    const alive = await portOpen("127.0.0.1", WEBUI_PORT);
    if (!alive) return { stopped: true, note: "QQ 和 NapCat 都退出了。" };
  }
  return { stopped: false, note: "还开着：UAC 窗口点过「是」了吗？" };
}

export async function restartNapcat(qq, napcat) {
  const install = detectInstall(napcat);
  if (!install.installed) throw new Error("没找到 NapCat 安装目录。");
  const { stopBat, startBat } = writeScripts(install, napcat.account);
  runElevated(stopBat);
  for (let index = 0; index < 15; index += 1) {
    await sleep(1000);
    if (!(await portOpen("127.0.0.1", WEBUI_PORT))) break;
  }
  runElevated(startBat);
  const { host, port } = baseParts(qq);
  for (let index = 0; index < 40; index += 1) {
    await sleep(1000);
    if (await portOpen(host, port)) return { restarted: true, note: "重启完成。" };
  }
  return { restarted: false, note: "重启没等到端口：看 UAC 和控制台输出。" };
}

// 用默认浏览器打开 NapCat 的 WebUI（带 token，省得手输）。
export function openWebui(napcat) {
  const install = detectInstall(napcat);
  const token = install.webuiToken ? `?token=${encodeURIComponent(install.webuiToken)}` : "";
  const url = `http://127.0.0.1:${WEBUI_PORT}/webui${token}`;
  spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  return { url: `http://127.0.0.1:${WEBUI_PORT}/webui` };
}

export function publicNapcat(raw) {
  const napcat = normalizeNapcat(raw);
  const install = detectInstall(napcat);
  return {
    dir: napcat.dir || install.dir,
    account: napcat.account,
    qqPath: napcat.qqPath,
    autoStart: napcat.autoStart,
    installed: install.installed,
    detectedDir: install.dir,
  };
}
