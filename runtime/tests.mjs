// 测试闭环：自动认出这个仓库怎么跑测试，跑完把「过了多少 / 挂了哪些」挑出来。
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { sandboxEnv } from "./sandbox.mjs";

const LIMIT = 512 * 1024;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function has(file) {
  try {
    return fs.existsSync(file);
  } catch {
    return false;
  }
}

// 按常见约定猜一条最合适的测试命令；猜不到就交给用户用 command 指定。
export function detectTestCommand(workspace) {
  const root = String(workspace ?? ".");
  const pkg = has(path.join(root, "package.json")) ? readJson(path.join(root, "package.json")) : null;
  if (pkg) {
    const script = typeof pkg.scripts?.test === "string" ? pkg.scripts.test : "";
    if (script && !/no test specified/i.test(script)) return { command: "npm test", label: "npm test" };
    const dev = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
    if (dev.vitest) return { command: "npx vitest run", label: "vitest" };
    if (dev.jest) return { command: "npx jest --ci", label: "jest" };
  }
  if (has(path.join(root, "Cargo.toml"))) return { command: "cargo test --quiet", label: "cargo test" };
  if (has(path.join(root, "go.mod"))) return { command: "go test ./...", label: "go test" };
  const pyproject = path.join(root, "pyproject.toml");
  const looksPytest =
    has(path.join(root, "pytest.ini")) ||
    has(path.join(root, "tox.ini")) ||
    (has(pyproject) && /pytest/i.test(fs.readFileSync(pyproject, "utf8"))) ||
    has(path.join(root, "tests"));
  if (looksPytest) return { command: "python -m pytest -q", label: "pytest" };
  return null;
}

// run_tests 会把 command 原样交给 shell（Windows 上要 shell:true 才能跑 npm.cmd），
// 所以 command 参数等于「任意命令执行」，还绕开了 run_command 的沙箱与路径围栏。
// 这里把它收窄成「测试入口白名单」：只认常见测试运行器，且不许带 shell 连接符。
const SHELL_META = /[;&|`\n\r<>]|\$\(/;
const TEST_RUNNERS = new Set(["vitest", "jest", "mocha", "playwright", "ava", "tap", "uvu"]);
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);

export function assertTestCommand(command) {
  const raw = String(command ?? "").trim();
  if (!raw) return "";
  if (SHELL_META.test(raw)) {
    throw new Error("测试命令里不能带 ; & | > < 换行 这类 shell 连接符，一次只跑一条测试命令。");
  }
  const words = raw.split(/\s+/);
  const bin = words[0].toLowerCase().replace(/^.*[\\/]/, "");
  const rest = words.slice(1);

  if (PACKAGE_MANAGERS.has(bin)) {
    const first = (rest[0] ?? "").toLowerCase();
    if (first === "test" || first === "t") return raw;
    if (first === "run" && rest[1] && /^[\w:.-]+$/.test(rest[1])) return raw;
    throw new Error(`${bin} 只允许 test 或 run <脚本名>，例如 \`${bin} test\`、\`${bin} run test:unit\`。`);
  }

  if (bin === "npx" || bin === "pnpx") {
    if (TEST_RUNNERS.has((rest[0] ?? "").toLowerCase())) return raw;
    throw new Error(`npx 只允许测试运行器：${[...TEST_RUNNERS].join(" / ")}。`);
  }

  if (bin === "node") {
    if (rest[0] !== "--test") throw new Error("node 只允许 `node --test …`，不接受 -e / -r / --loader。");
    if (rest.some((word) => /^(-e|--eval|-r|--require|--loader|--import)$/.test(word))) {
      throw new Error("node --test 不接受 -e / -r / --loader 这类参数。");
    }
    return raw;
  }

  if (bin === "python" || bin === "python3" || bin === "py") {
    if (rest[0] === "-m" && /^(pytest|unittest)$/.test(rest[1] ?? "")) return raw;
    throw new Error("python 只允许 `-m pytest` 或 `-m unittest`。");
  }

  const plain = new Set([
    "pytest", "cargo", "go", "dotnet", "mvn", "mvnw", "gradle", "gradlew",
    "phpunit", "php", "rspec", "ruby", "bundle", "make", "deno", "ctest", "swift",
  ]);
  if (plain.has(bin)) return raw;

  throw new Error(
    `不认识的测试命令：${bin}。允许 npm/pnpm/yarn/bun test、npx vitest/jest、node --test、python -m pytest、cargo test、go test 等。`,
  );
}

function run(command, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      env: sandboxEnv(),
    });
    let bytes = 0;
    const chunks = [];
    let dropped = false;
    const take = (chunk) => {
      if (bytes >= LIMIT) {
        dropped = true;
        return;
      }
      bytes += chunk.length;
      chunks.push(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let settled = false;
    const timer = setTimeout(() => child.kill(), timeoutMs);
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    child.on("error", (error) =>
      finish(() => resolve({ code: null, out: `启动失败：${error.message}`, error: true })),
    );
    child.on("close", (code) =>
      finish(() => {
        const text = Buffer.concat(chunks).toString("utf8").replace(/\r\n/g, "\n");
        resolve({ code, out: dropped ? `${text}\n…（输出过长，后面省略了）` : text });
      }),
    );
  });
}

// 从各家测试框架的输出里抠出通过/失败数量和失败用例名。
export function summarizeTestOutput(text) {
  const out = String(text ?? "");
  let passed = null;
  let failed = null;
  for (const match of out.matchAll(/(\d+)\s+passed/g)) passed = Number(match[1]);
  for (const match of out.matchAll(/(\d+)\s+failed/g)) failed = Number(match[1]);
  const cargo = out.match(/test result:\s*(\w+)\.\s*(\d+)\s+passed;\s*(\d+)\s+failed/i);
  if (cargo) {
    passed = Number(cargo[2]);
    failed = Number(cargo[3]);
  }
  // node:test 的汇总长这样：「ℹ pass 63」「ℹ fail 0」
  const nodePass = out.match(/^[^\S\n]*ℹ\s*pass\s+(\d+)/m);
  const nodeFail = out.match(/^[^\S\n]*ℹ\s*fail\s+(\d+)/m);
  if (nodePass) passed = Number(nodePass[1]);
  if (nodeFail) failed = Number(nodeFail[1]);
  const failures = [];
  for (const line of out.split("\n")) {
    const hit = line.match(/^\s*(?:FAILED|FAIL|✕|✗|×|●)\s+(\S.{0,120})$/);
    if (hit && failures.length < 8) failures.push(hit[1].trim());
  }
  return { passed, failed, failures };
}

export const testTool = {
  id: "run_tests",
  name: "跑测试",
  description:
    "在仓库里跑测试并总结结果：自动识别 npm / vitest / jest / pytest / cargo / go，也可以直接给 command。command 只接受常见测试入口（npm/pnpm/yarn test、npx vitest/jest、node --test、python -m pytest 等），不能夹带其他命令。返回通过和失败的数量、失败的用例名、输出末尾。",
  risk: "write",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "可选，自己指定测试命令；不给就自动识别。" },
      timeout: { type: "number", description: "可选，超时毫秒数，默认 300000，上限 900000。" },
    },
    required: [],
  },
  planLabel: "跑测试",
  preview(args) {
    const asked = String(args.command ?? "").trim();
    return asked || "自动识别测试命令";
  },
  async run(args, config) {
    const cwd = config.workspace;
    const asked = String(args.command ?? "").trim();
    const detected = asked ? { command: asked, label: asked } : detectTestCommand(cwd);
    if (!detected) {
      throw new Error("没认出这个仓库的测试命令：请用 command 参数明确指定，例如 `npm test` 或 `python -m pytest -q`。");
    }
    const command = assertTestCommand(detected.command);
    const timeout = Math.max(10_000, Math.min(Number(args.timeout) || 300_000, 900_000));
    const result = await run(command, cwd, timeout);
    const text = result.out ?? "";
    const summary = summarizeTestOutput(text);
    const total = (summary.passed ?? 0) + (summary.failed ?? 0);
    const ok = result.code === 0 && !(summary.failed > 0);
    const counts =
      summary.passed === null && summary.failed === null
        ? "没有解析到用例数量"
        : `${summary.passed ?? 0} 通过 / ${summary.failed ?? 0} 失败${total ? `（共 ${total}）` : ""}`;
    const lines = [`命令：${command}`, `退出码：${result.code}`, `结果：${ok ? "通过" : "失败"}`, counts];
    if (summary.failures.length) lines.push(`失败用例：\n- ${summary.failures.join("\n- ")}`);
    const tail = text.length > 4000 ? `…\n${text.slice(-4000)}` : text;
    return {
      summary: `${ok ? "测试通过" : "测试失败"} · ${detected.label} · ${counts}`,
      detail: text,
      context: `工具「跑测试」的结果：\n${lines.join("\n")}\n\n输出：\n${tail}`,
      speech: `${lines.join("\n")}\n\n${tail.slice(-1500)}`,
    };
  },
};
