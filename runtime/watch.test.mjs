import test from "node:test";
import assert from "node:assert/strict";

import { WatchHub, publicWatch } from "./watch.mjs";

test("旁观链接只交出这一轮的正文，坏链接打不开", async () => {
  const sessions = new Map([
    ["s1", { id: "s1", title: "调研", status: "running", messages: [{ role: "user", content: "看一下" }] }],
  ]);
  const listeners = new Map();
  const hub = new WatchHub({
    getSession(id) {
      return publicWatch(sessions.get(id));
    },
    subscribe(id, listener) {
      const set = listeners.get(id) ?? new Set();
      set.add(listener);
      listeners.set(id, set);
      return () => set.delete(listener);
    },
    host: "127.0.0.1",
  });
  try {
    const card = await hub.share("s1", 0);
    assert.ok(card.urls[0].includes(`/w/${card.token}`));
    const page = await fetch(card.urls[0]);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /正在看/);
    const snap = await fetch(`${card.urls[0]}/snapshot`);
    const body = await snap.json();
    assert.equal(body.title, "调研");
    assert.equal(body.messages[0].content, "看一下");
    const missing = await fetch(`http://127.0.0.1:${card.port}/w/not-a-real-token-000`);
    assert.equal(missing.status, 404);
    const again = await hub.share("s1", 0);
    assert.equal(again.token, card.token);
    hub.revoke("s1");
    const fresh = await hub.share("s1", 0);
    assert.notEqual(fresh.token, card.token);
    const reopened = await fetch(`${fresh.urls[0]}/snapshot`);
    assert.equal(reopened.status, 200);
  } finally {
    hub.close();
  }
});

test("旁观链接会过期：不活动一段时间后打不开", async () => {
  const hub = new WatchHub({
    getSession: () => publicWatch({ title: "临时", status: "idle", messages: [] }),
    host: "127.0.0.1",
    ttl: 60,
  });
  try {
    const card = await hub.share("s2", 0);
    assert.equal((await fetch(`${card.urls[0]}/snapshot`)).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 90));
    const expired = await fetch(`${card.urls[0]}/snapshot`);
    assert.equal(expired.status, 404);
    assert.match(await expired.text(), /失效/);
  } finally {
    hub.close();
  }
});

test("同时分享两个会话只起一个旁观服务器", async () => {
  const hub = new WatchHub({
    getSession: (id) => publicWatch({ title: id, status: "idle", messages: [] }),
    host: "127.0.0.1",
  });
  try {
    const [a, b] = await Promise.all([hub.share("a", 0), hub.share("b", 0)]);
    assert.equal(a.port, b.port);
    assert.notEqual(a.token, b.token);
  } finally {
    hub.close();
  }
});
