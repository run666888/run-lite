import assert from "node:assert/strict";
import test from "node:test";
import { allowedUser, chunkText, eventText, normalizeQq, normalizeUsers, publicQq, qqRole, qqSendTool, verifySecret } from "./qq.mjs";

test("normalizeQq：默认关着、默认地址、号去噪", () => {
  const qq = normalizeQq(null);
  assert.equal(qq.enabled, false);
  assert.equal(qq.baseUrl, "http://127.0.0.1:3000");
  assert.equal(qq.notify, true);
  assert.deepEqual(qq.allow, []);
  const filled = normalizeQq({ enabled: true, baseUrl: "http://127.0.0.1:3000///", allow: ["123", "45 6", "abc"] });
  assert.equal(filled.baseUrl, "http://127.0.0.1:3000");
  assert.deepEqual(filled.allow, ["123", "456"]);
});

test("publicQq：只说有没有密钥", () => {
  const view = publicQq({ enabled: true, token: "t", secret: "s", allow: ["10001"] });
  assert.deepEqual(
    Object.keys(view).sort(),
    ["allow", "autoApprove", "baseUrl", "enabled", "hasSecret", "hasToken", "notify", "sandbox", "users", "workspace"].sort(),
  );
  assert.equal(view.hasToken, true);
  assert.equal(view.hasSecret, true);
  assert.equal("token" in view, false);
});

test("normalizeQq：通道默认完全允许、沙箱默认开、工作区可空", () => {
  const qq = normalizeQq({ enabled: true });
  assert.equal(qq.autoApprove, true);
  assert.equal(qq.sandbox.enabled, true);
  assert.equal(typeof qq.sandbox.timeoutMs, "number");
  assert.equal(qq.workspace, "");
  const tight = normalizeQq({ enabled: true, autoApprove: false, workspace: "  D:/qq ws  ", sandbox: { enabled: false } });
  assert.equal(tight.autoApprove, false);
  assert.equal(tight.workspace, "D:/qq ws");
  assert.equal(tight.sandbox.enabled, false);
});

test("chunkText：长文本切段，短文本不切", () => {
  assert.deepEqual(chunkText("短的一句"), ["短的一句"]);
  const long = "一".repeat(2500);
  const chunks = chunkText(long);
  assert.ok(chunks.length > 1 && chunks.length <= 6);
  assert.equal(chunks.join(""), long);
});

test("eventText：字符串和消息段都认", () => {
  assert.equal(eventText({ message: " 你好 " }), "你好");
  assert.equal(eventText({ message: [{ type: "text", data: { text: "看" } }, { type: "image", data: {} }, { type: "text", data: { text: "这里" } }] }), "看这里");
  assert.equal(eventText({}), "");
});

test("allowedUser：白名单为空一律拒绝", () => {
  assert.equal(allowedUser({ allow: [] }, "10001"), false);
  assert.equal(allowedUser({ allow: ["10001"] }, "10001"), true);
  assert.equal(allowedUser({ allow: ["10001"] }, "10002"), false);
});

test("normalizeUsers：号去噪、角色只认 owner、最多 50 个", () => {
  assert.deepEqual(
    normalizeUsers({ users: [{ id: " 10001 ", role: "OWNER" }, "10002", { id: "10001", role: "member" }, { id: "abc" }, { id: "10003", role: "admin" }] }),
    [
      { id: "10001", role: "owner" },
      { id: "10002", role: "member" },
      { id: "10003", role: "member" },
    ],
  );
  assert.deepEqual(normalizeUsers(null), []);
  assert.equal(normalizeUsers({ users: Array.from({ length: 80 }, (_, i) => String(10000 + i)) }).length, 50);
});

test("qqRole：没列出来的号是 member，owner 不看白名单", () => {
  const qq = normalizeQq({ enabled: true, allow: ["10002"], users: [{ id: "10001", role: "owner" }] });
  assert.equal(qqRole(qq, "10001"), "owner");
  assert.equal(qqRole(qq, "10002"), "member");
  assert.equal(qqRole(qq, "10003"), "member");
  assert.equal(allowedUser(qq, "10001"), true);
  assert.equal(allowedUser(qq, "10003"), false);
});

test("verifySecret：没配放行，配了要一致", () => {
  assert.equal(verifySecret({}, ""), true);
  assert.equal(verifySecret({ secret: "s3" }, "Bearer s3"), true);
  assert.equal(verifySecret({ secret: "s3" }, "s3"), true);
  assert.equal(verifySecret({ secret: "s3" }, "Bearer nope"), false);
});

test("qq_send 工具：没打开 QQ 时明确报错", async () => {
  await assert.rejects(() => qqSendTool.run({ userId: "10001", text: "hi" }, { qq: { enabled: false } }), /QQ 桥没打开/);
  await assert.rejects(() => qqSendTool.run({ userId: "", text: "hi" }, { qq: { enabled: true } }), /发给谁/);
  await assert.rejects(() => qqSendTool.run({ userId: "10001", text: "  " }, { qq: { enabled: true } }), /空的/);
});

test("qq_send 的预览带上收件人", () => {
  assert.match(qqSendTool.preview({ userId: "10001", text: "你好" }), /QQ → 10001：你好/);
});
