import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** 这些扩展名算「能拿文本编辑器打开」 */
const TEXT = [
  ".txt", ".md", ".markdown", ".log", ".json", ".jsonc", ".json5", ".js", ".mjs", ".cjs",
  ".ts", ".tsx", ".jsx", ".css", ".scss", ".less", ".html", ".htm", ".xml", ".svg",
  ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf", ".env", ".py", ".rb", ".go", ".rs",
  ".java", ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".lua", ".sh", ".ps1", ".bat",
  ".cmd", ".sql", ".gitignore", ".properties", ".gradle", ".dockerfile",
];
const IMAGE = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".tif", ".tiff", ".heic"];
const VIDEO = [".mp4", ".mov", ".mkv", ".avi", ".webm", ".wmv", ".flv", ".m4v"];
const AUDIO = [".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg"];
const ARCHIVE = [".zip", ".7z", ".rar", ".tar", ".gz", ".bz2", ".xz", ".iso"];
const WORD = [".docx", ".doc", ".rtf", ".odt"];
const SHEET = [".xlsx", ".xls", ".csv", ".ods"];
const SLIDE = [".pptx", ".ppt", ".odp"];
const WEB = [".pdf", ".html", ".htm"];

const programFiles = process.env.ProgramFiles || "C:\\Program Files";
const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
const systemRoot = process.env.SystemRoot || "C:\\Windows";

const resolved = new Map();

/** 从注册表的 App Paths 里找 exe，Office 这类装在哪儿看它最准 */
function fromAppPaths(exeName) {
  if (resolved.has(exeName)) return resolved.get(exeName);
  let found = "";
  if (process.platform === "win32") {
    const keys = [
      `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
      `HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
      `HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
    ];
    for (const key of keys) {
      const result = spawnSync("reg", ["query", key, "/ve"], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 2500,
      });
      const text = `${result.stdout ?? ""}`;
      const hit = /REG_(?:EXPAND_)?SZ\s+(.+)$/m.exec(text);
      if (!hit) continue;
      const value = hit[1].trim().replace(/^"|"$/g, "");
      if (value && fs.existsSync(value)) {
        found = value;
        break;
      }
    }
  }
  resolved.set(exeName, found);
  return found;
}

function first(file) {
  return file && fs.existsSync(file) ? file : "";
}

/** 有人把软件装在 D 盘根目录或别的盘，所以按盘符都试一遍 */
const DRIVES = (process.env.SystemDrive ? [process.env.SystemDrive.replace(/[\\/]+$/, "")] : ["C:"])
  .concat(["D:", "E:", "F:", "G:"])
  .filter((drive, index, list) => list.indexOf(drive) === index)
  .filter((drive) => {
    try {
      return fs.existsSync(`${drive}\\`);
    } catch {
      return false;
    }
  });

function onDrives(relative) {
  for (const drive of DRIVES) {
    const found = first(path.join(`${drive}\\`, ...relative.split("\\")));
    if (found) return found;
  }
  return "";
}

/** 每个程序：认得哪些扩展名，怎么找到它 */
const APPS = [
  {
    id: "vscode",
    name: "Visual Studio Code",
    exts: [...TEXT, ...IMAGE, ...WEB],
    find: () =>
      first(path.join(os.homedir(), "AppData", "Local", "Programs", "Microsoft VS Code", "Code.exe")) ||
      first(path.join(programFiles, "Microsoft VS Code", "Code.exe")) ||
      first(path.join(programFilesX86, "Microsoft VS Code", "Code.exe")) ||
      onDrives("Microsoft VS Code\\Code.exe") ||
      onDrives("Program Files\\Microsoft VS Code\\Code.exe"),
  },
  {
    id: "cursor",
    name: "Cursor",
    exts: [...TEXT, ...IMAGE, ...WEB],
    find: () =>
      first(path.join(os.homedir(), "AppData", "Local", "Programs", "cursor", "Cursor.exe")) ||
      onDrives("cursor\\Cursor.exe") ||
      onDrives("Program Files\\cursor\\Cursor.exe"),
  },
  {
    id: "typora",
    name: "Typora",
    exts: [".md", ".markdown"],
    find: () =>
      first(path.join(os.homedir(), "AppData", "Local", "Programs", "Typora", "Typora.exe")) ||
      first(path.join(programFiles, "Typora", "Typora.exe")) ||
      onDrives("Typora\\Typora.exe"),
  },
  {
    id: "notepadpp",
    name: "Notepad++",
    exts: TEXT,
    find: () =>
      first(path.join(programFiles, "Notepad++", "notepad++.exe")) ||
      first(path.join(programFilesX86, "Notepad++", "notepad++.exe")) ||
      onDrives("Notepad++\\notepad++.exe") ||
      onDrives("Program Files\\Notepad++\\notepad++.exe"),
  },
  {
    id: "notepad",
    name: "记事本",
    exts: TEXT,
    find: () => first(path.join(systemRoot, "System32", "notepad.exe")),
  },
  {
    id: "word",
    name: "Microsoft Word",
    exts: WORD,
    find: () => fromAppPaths("WINWORD.EXE"),
  },
  {
    id: "excel",
    name: "Microsoft Excel",
    exts: SHEET,
    find: () => fromAppPaths("EXCEL.EXE"),
  },
  {
    id: "powerpoint",
    name: "Microsoft PowerPoint",
    exts: SLIDE,
    find: () => fromAppPaths("POWERPNT.EXE"),
  },
  {
    id: "edge",
    name: "Microsoft Edge",
    exts: [...WEB, ...IMAGE, ".svg"],
    find: () =>
      first(path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe")) ||
      first(path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe")),
  },
  {
    id: "chrome",
    name: "Google Chrome",
    exts: [...WEB, ...IMAGE],
    find: () =>
      first(path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe")) ||
      first(path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe")),
  },
  {
    id: "paint",
    name: "画图",
    exts: [".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp", ".ico", ".tif", ".tiff"],
    find: () => first(path.join(systemRoot, "System32", "mspaint.exe")),
  },
  {
    id: "photos",
    name: "照片",
    exts: IMAGE,
    find: () => (process.platform === "win32" ? "explorer.exe" : ""),
    // 照片是 UWP，只能交给 explorer 用关联程序打开
    viaExplorer: true,
  },
  {
    id: "vlc",
    name: "VLC",
    exts: [...VIDEO, ...AUDIO],
    find: () =>
      first(path.join(programFiles, "VideoLAN", "VLC", "vlc.exe")) ||
      first(path.join(programFilesX86, "VideoLAN", "VLC", "vlc.exe")),
  },
  {
    id: "sevenzip",
    name: "7-Zip",
    exts: ARCHIVE,
    find: () =>
      first(path.join(programFiles, "7-Zip", "7zFM.exe")) ||
      first(path.join(programFilesX86, "7-Zip", "7zFM.exe")) ||
      onDrives("7-Zip\\7zFM.exe") ||
      onDrives("Program Files\\7-Zip\\7zFM.exe"),
  },
];

function extOf(file) {
  const base = path.basename(file).toLowerCase();
  if (base === "dockerfile" || base === "makefile") return ".dockerfile";
  return path.extname(base);
}

/** 这个文件能用哪些程序打开：只列真的装了的，按顺序 */
export function listOpeners(file) {
  const ext = extOf(file);
  const apps = [];
  for (const app of APPS) {
    if (!app.exts.includes(ext)) continue;
    const exe = app.find();
    if (!exe) continue;
    apps.push({ id: app.id, name: app.name, viaExplorer: Boolean(app.viaExplorer) });
  }
  return apps;
}

/** 只接受列表里出现过的 id，避免变成「随便执行一个 exe」 */
export function openerFor(file, id) {
  const app = listOpeners(file).find((item) => item.id === id);
  if (!app) return null;
  const target = APPS.find((item) => item.id === id);
  if (!target) return null;
  return { ...app, exe: target.find() };
}

// 桌面壳用 ELECTRON_RUN_AS_NODE=1 把运行时拉起来。这个变量要是跟着子进程走，
// Cursor / VS Code 会按 Node 执行那个文件，窗口根本不出现。
const GUI_ENV_DROP = ["ELECTRON_RUN_AS_NODE", "ATOM_SHELL_INTERNAL_RUN_AS_NODE", "ELECTRON_NO_ASAR"];

export function guiEnv(base = process.env) {
  const env = { ...base };
  for (const key of GUI_ENV_DROP) delete env[key];
  return env;
}

/** 拉起一个跟运行时脱钩的进程。hideConsole 只藏 cmd 自己的黑框，不藏真正的程序窗口。 */
export function launchDetached(exe, args, { hideConsole = false } = {}) {
  const child = spawn(exe, args, {
    detached: true,
    stdio: "ignore",
    env: guiEnv(),
    windowsHide: hideConsole,
  });
  child.on("error", () => {});
  child.unref();
}

function launch(exe, args) {
  launchDetached(exe, args);
}

/** 用指定程序打开文件 */
export function openWith(file, id) {
  const opener = openerFor(file, id);
  if (!opener) throw new Error("这个程序不在可用的打开方式里。");
  if (process.platform !== "win32") {
    launch(opener.exe, [file]);
    return opener;
  }
  if (opener.viaExplorer || /explorer\.exe$/i.test(opener.exe)) {
    launch("explorer.exe", [file]);
    return opener;
  }
  launch(opener.exe, [file]);
  return opener;
}

/** 在文件管理器里定位到该文件（选中它） */
export function revealInExplorer(file) {
  if (process.platform === "win32") {
    // explorer 的 /select 需要完整路径，且逗号紧跟参数
    launch("explorer.exe", [`/select,${file}`]);
    return;
  }
  launch(process.platform === "darwin" ? "open" : "xdg-open", [
    process.platform === "darwin" ? "-R" : path.dirname(file),
    file,
  ]);
}
