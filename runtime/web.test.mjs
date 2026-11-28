import test from "node:test";
import assert from "node:assert/strict";

import { blockedHost, readLimited, webTools } from "./web.mjs";

const fetchTool = webTools.find((tool) => tool.id === "web_fetch");

test("内网与本机地址一律拦住", () => {
  for (const host of [
    "127.0.0.1",
    "127.1.2.3",
    "localhost",
    "foo.localhost",
    "printer.local",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "[::1]",
    "fd00::1",
    "fe80::1",
    "2130706433",
  ]) {
    assert.equal(blockedHost(host), true, host);
  }
});

test("公网地址照旧放行", () => {
  for (const host of ["example.com", "www.bing.com", "8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.0.1"]) {
    assert.equal(blockedHost(host), false, host);
  }
});

test("web_fetch 不抓本机接口", async () => {
  await assert.rejects(
    () => fetchTool.run({ url: "http://127.0.0.1:3871/sessions" }),
    /不抓本机和内网地址/,
  );
});

test("web_fetch 不抓云元数据地址", async () => {
  await assert.rejects(
    () => fetchTool.run({ url: "http://169.254.169.254/latest/meta-data/" }),
    /不抓本机和内网地址/,
  );
});

test("读网页超过上限就断", async () => {
  const response = new Response("x".repeat(4096));
  await assert.rejects(() => readLimited(response, 1024), /超过/);
});

test("小网页正常读完", async () => {
  const response = new Response("hello 世界");
  assert.equal(await readLimited(response, 1024), "hello 世界");
});
