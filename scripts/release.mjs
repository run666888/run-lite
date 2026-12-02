#!/usr/bin/env node
// 一条命令发版：bump 版本 → 构建前端 → electron-builder 打包并上传 → 校验 Release 资产。
// 用法：
//   npm run release               用当前版本发布
//   npm run release -- patch      先把补丁号 +1 再发布（minor / major 同理，也可以直接写 0.2.0）
//   npm run release -- --verify   只校验线上 Release，不构建不打包
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const verifyOnly = args.includes("--verify");
const bumpArg = args.find((value) => !value.startsWith("-"));

function bin(cmd) {
  if (process.platform !== "win32") return cmd;
  return cmd === "npm" || cmd === "npx" ? `${cmd}.cmd` : cmd;
}

function run(cmd, argv, options = {}) {
  const shown = [cmd, ...argv].join(" ");
  if (!options.quiet) console.log(`\n$ ${shown}`);
  const result = spawnSync(bin(cmd), argv, {
    cwd: options.cwd ? path.join(ROOT, options.cwd) : ROOT,
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    // .cmd 批处理在 Windows 上只能经 cmd.exe 走，其它（node / gh）直接跑，避免参数被拼成命令行
    shell: process.platform === "win32" && (cmd === "npm" || cmd === "npx"),
    encoding: "utf8",
    env: process.env,
  });
  if (result.status !== 0) {
    const detail = options.capture ? `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() : "";
    throw new Error(`${shown} 失败（退出码 ${result.status}）${detail ? `\n${detail}` : ""}`);
  }
  return (result.stdout ?? "").trim();
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
}

function writeJson(file, data) {
  fs.writeFileSync(path.join(ROOT, file), `${JSON.stringify(data, null, 2)}\n`);
}

function bump(current, request) {
  if (/^\d+\.\d+\.\d+/.test(request)) return request.replace(/^v/, "");
  const [major, minor, patch] = current.split(".").map(Number);
  if (request === "patch") return `${major}.${minor}.${patch + 1}`;
  if (request === "minor") return `${major}.${minor + 1}.0`;
  if (request === "major") return `${major + 1}.0.0`;
  throw new Error(`看不懂的版本参数：${request}（要 patch / minor / major / x.y.z）`);
}

// GitHub 侧：gh 已经登录就不用再让人配 GH_TOKEN
if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
  try {
    process.env.GH_TOKEN = run("gh", ["auth", "token"], { capture: true, quiet: true });
  } catch {
    console.warn("⚠ 没找到 GH_TOKEN，也没登录 gh —— electron-builder 上传会失败。");
  }
}

const rootPkg = readJson("package.json");
const desktopPkg = readJson("desktop/package.json");
if (bumpArg && !verifyOnly) {
  const next = bump(rootPkg.version, bumpArg);
  rootPkg.version = next;
  desktopPkg.version = next;
  writeJson("package.json", rootPkg);
  writeJson("desktop/package.json", desktopPkg);
  console.log(`版本 ${rootPkg.version} → ${next}（package.json + desktop/package.json）`);
}

const version = readJson("package.json").version;
const tag = `v${version}`;
const owner = rootPkg.build?.publish?.[0]?.owner ?? rootPkg.repository?.owner ?? "run666888";
const repo = rootPkg.build?.publish?.[0]?.repo ?? "run-lite";
const artifact = `RUN-LITE-Setup-${version}`;
const wanted = [`${artifact}.exe`, `${artifact}.exe.blockmap`, "latest.yml"];

if (!verifyOnly) {
  const desktopVersion = readJson("desktop/package.json").version;
  if (desktopVersion !== version) {
    throw new Error(`版本没对齐：package.json ${version}，desktop/package.json ${desktopVersion}`);
  }
  if (dirtyOutput()) console.warn("⚠ 工作区还有未提交的改动，发出去的包会包含它们，但 Git 里的版本号可能对不上。");
  // 直接调本地依赖里的可执行文件，绕开 npm 脚本与 Windows .cmd 两层壳
  run(process.execPath, [path.join("node_modules", "typescript", "bin", "tsc"), "--noEmit"], { cwd: "shell" });
  process.env.ARCA_RELEASE = "1";
  run(process.execPath, [path.join("node_modules", "vite", "bin", "vite.js"), "build"], { cwd: "shell" });
  delete process.env.ARCA_RELEASE;
  run(process.execPath, [path.join("node_modules", "electron-builder", "out", "cli", "cli.js"), "--win", "nsis", "--publish", "always"]);
  for (const name of wanted) {
    const file = path.join(ROOT, "release", name);
    if (!fs.existsSync(file)) throw new Error(`打包产物缺失：release/${name}`);
  }
}

function gh(args_, options = {}) {
  return run("gh", args_, { capture: true, quiet: true, ...options });
}

function dirtyOutput() {
  try {
    return run("git", ["status", "--porcelain"], { capture: true, quiet: true }).trim();
  } catch {
    return "";
  }
}

function listReleases() {
  return JSON.parse(gh(["api", `repos/${owner}/${repo}/releases?per_page=20`]));
}

function releaseNotes(previousTag) {
  const file = path.join(ROOT, ".tmp", `notes-${version}.md`);
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
  try {
    const log = run("git", ["log", `--pretty=format:- %s`, `${previousTag}..HEAD`], { capture: true, quiet: true });
    if (log) return log.split("\n").filter(Boolean).join("\n");
  } catch {
    /* 没有上一个 tag 就留空 */
  }
  return `发布 ${version}`;
}

// 1) 找同 tag 的 Release：正式的要留住，draft 可能被重复创建出来
let releases = listReleases();
let mine = releases.filter((item) => item.tag_name === tag);
if (mine.length === 0) throw new Error(`GitHub 上没有 ${tag} 的 Release，先跑不带 --verify 的发布`);

const published = mine.filter((item) => !item.draft);
const keep = published.sort((a, b) => b.assets.length - a.assets.length)[0] ?? mine[0];
for (const extra of mine) {
  if (extra.id === keep.id) continue;
  if (!extra.draft) {
    console.warn(`⚠ 同 tag 还有另一个已发布 Release（id ${extra.id}），不动它，请手工确认`);
    continue;
  }
  gh(["api", "-X", "DELETE", `repos/${owner}/${repo}/releases/${extra.id}`]);
  console.log(`清掉重复草稿 Release（id ${extra.id}）`);
}

// 2) 资产校验：electron-builder 偶尔只传上 blockmap，缺的在这里补
let assets = JSON.parse(gh(["api", `repos/${owner}/${repo}/releases/${keep.id}`])).assets.map((item) => item.name);
const missing = wanted.filter((name) => !assets.includes(name));
if (missing.length > 0) {
  if (verifyOnly) {
    console.log(`缺资产：${missing.join("、")}（重跑不带 --verify 的发布可自动补传）`);
  } else {
    const files = missing.map((name) => path.join(ROOT, "release", name));
    for (const file of files) {
      if (!fs.existsSync(file)) throw new Error(`本地没有补传所需的文件：${file}`);
    }
    gh(["release", "upload", tag, ...files, "--clobber"]);
    console.log(`补传：${missing.join("、")}`);
  }
  assets = JSON.parse(gh(["api", `repos/${owner}/${repo}/releases/${keep.id}`])).assets.map((item) => item.name);
}

// 3) 还是草稿就发布出去，并把上一个版本作为 Release notes 的起点
let fresh = JSON.parse(gh(["api", `repos/${owner}/${repo}/releases/${keep.id}`]));
if (fresh.draft) {
  if (verifyOnly) {
    console.log(`${tag} 还是草稿，重跑发布会把它放出去`);
  } else {
    const tags = JSON.parse(gh(["api", `repos/${owner}/${repo}/tags?per_page=50`])).map((item) => item.name);
    const previous = tags.filter((name) => name !== tag).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1) ?? tag;
    const noteFile = path.join(ROOT, ".tmp", `notes-${version}.md`);
    fs.mkdirSync(path.dirname(noteFile), { recursive: true });
    fs.writeFileSync(noteFile, `${releaseNotes(previous)}\n`);
    gh(["release", "edit", tag, "--title", `RUN-LITE ${version}`, "--notes-file", noteFile, "--draft=false", "--latest"]);
    console.log(`已发布 ${tag}，并设为 Latest`);
    fresh = JSON.parse(gh(["api", `repos/${owner}/${repo}/releases/${keep.id}`]));
  }
}

// 4) 收尾报告
console.log(`\nRelease: ${fresh.html_url ?? `https://github.com/${owner}/${repo}/releases/tag/${tag}`}`);
console.log(`状态: ${fresh.draft ? "草稿" : "已发布"}${fresh.prerelease ? "（预发布）" : ""}  版本: ${fresh.tag_name}`);
for (const item of fresh.assets ?? []) {
  console.log(`  ${item.name}  ${(item.size / 1048576).toFixed(1)} MB`);
}
const absent = wanted.filter((name) => !(fresh.assets ?? []).some((item) => item.name === name));
if (absent.length > 0) {
  console.log(`缺: ${absent.join("、")}`);
  process.exitCode = 1;
} else {
  console.log("资产齐全：exe + blockmap + latest.yml");
}
