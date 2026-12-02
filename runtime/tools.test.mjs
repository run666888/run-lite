import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { assertCommandInside, describeCommandStop, formatCommandOutput } from "./tools.mjs";

const root = path.resolve(".");

function passes(command, label) {
  test(`放行：${label ?? command}`, () => {
    assert.doesNotThrow(() => assertCommandInside(command, root));
  });
}

function blocked(command, label) {
  test(`拦截：${label ?? command}`, () => {
    assert.throws(() => assertCommandInside(command, root));
  });
}

// 以前这几条会被「不能访问工作区外的网络路径」误杀。
passes("Get-ChildItem -Name");
passes("Select-String -Pattern '\\\\release\\\\' runtime/tools.mjs");
passes("node --test \"runtime/**/*.test.mjs\"");
passes("Get-Content runtime/runtime\\server.mjs | Select-Object -First 10");
passes("git status --porcelain");
passes("Get-Content runtime\\..\\runtime\\tools.mjs");
passes("node -e \"console.log('..' )\"", "引号里只有 ..");
passes("$lines[0..($startIdx-1)]", "PowerShell 范围运算符 0..(\$x)");
passes("0..10 | ForEach-Object { $_ }", "PowerShell 范围运算符 0..10");
// 盘符正则曾把 http:// 里的 "p:/" 当成 P 盘：带网址的命令一律被判越界。
passes("Invoke-WebRequest http://127.0.0.1:38999/", "带 URL 的命令");
passes("curl https://example.com/x", "curl 外网地址");
passes("git remote add origin https://github.com/foo/bar.git", "git remote");
passes("node -e \"fetch('http://127.0.0.1:3871/health')\"", "引号里的 URL");

// 真的出工作区的，都要拦住。
blocked("type \\\\server\\share\\a.txt", "UNC 路径");
blocked("Copy-Item '\\\\srv\\share\\a.txt' .", "引号里的 UNC");
blocked("Get-Content C:\\Windows\\win.ini", "盘符绝对路径");
blocked("Get-Content ..\\..\\secret.txt", "相对路径跳出");
blocked("cd ..", "cd 到上一级");
blocked("cd ~", "波浪号");
blocked("Get-ChildItem $env:USERPROFILE", "环境变量");
blocked("Get-ChildItem %USERPROFILE%", "cmd 风格环境变量");
blocked("Push-Location C:\\Windows", "Push-Location");
blocked("New-PSDrive -Name x -PSProvider FileSystem -Root C:\\", "New-PSDrive");
blocked("type file:///C:/Windows/win.ini", "file:// 路径");

test("超时只说超时，不说内存不足", () => {
  const stop = describeCommandStop({ spawnError: null, timedOut: true, aborted: true, code: null, timeoutMs: 120_000 });
  assert.equal(stop.kind, "timeout");
  assert.match(stop.message, /这是超时，不是内存不足/);
});

test("进程没起来时保留原始错误码", () => {
  const stop = describeCommandStop({
    spawnError: Object.assign(new Error("spawn powershell.exe ENOENT"), { code: "ENOENT" }),
    timedOut: false,
    aborted: true,
    code: null,
    timeoutMs: 120_000,
  });
  assert.equal(stop.kind, "spawn");
  assert.match(stop.message, /ENOENT/);
  assert.doesNotMatch(stop.message, /已停止/);
});

test("用户取消优先于空退出码", () => {
  const stop = describeCommandStop({ spawnError: null, timedOut: false, aborted: true, code: null, timeoutMs: 120_000 });
  assert.equal(stop.kind, "abort");
});

test("超限输出保留末尾并指向 spill", () => {
  const text = formatCommandOutput("末尾的报错", { truncated: true, spillPath: "D:\\spill\\a.log", limitBytes: 4 * 1024 * 1024 });
  assert.match(text, /只保留末尾/);
  assert.match(text, /D:\\spill\\a.log/);
  assert.match(text, /末尾的报错$/);
});
