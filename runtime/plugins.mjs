import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function text(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

// 插件能声明的能力：读文件、写文件、跑命令、联网、读环境变量。
export const PLUGIN_PERMISSIONS = ["fs:read", "fs:write", "shell", "network", "env"];
// 这几项一旦声明，插件就不能再自称「只读」。
const RISKY = new Set(["fs:write", "shell", "env", "network"]);

function permissionList(raw) {
  const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const out = [];
  for (const item of list.slice(0, 10)) {
    const name = text(item, 20).toLowerCase();
    if (PLUGIN_PERMISSIONS.includes(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

function cleanTool(raw, fallbackPermissions = []) {
  const id = text(raw?.id, 40);
  if (!ID_PATTERN.test(id)) throw new Error(`工具 id 不合法：${id || "空"}`);
  const name = text(raw?.name, 20) || id;
  const description = text(raw?.description, 600) || name;
  const parameters = raw?.parameters && typeof raw.parameters === "object" ? raw.parameters : { type: "object", properties: {} };
  const permissions = permissionList(raw?.permissions ?? fallbackPermissions);
  // 未知或没填的 risk 一律当写操作；声明了 shell/写盘等能力却写 read 的，也按写操作处理。
  const risky = permissions.filter((item) => RISKY.has(item));
  const risk = raw?.risk === "read" && risky.length === 0 ? "read" : "write";
  return {
    id,
    name,
    description,
    risk,
    permissions,
    planLabel: text(raw?.planLabel, 12) || name,
    preview(args) {
      const body = JSON.stringify(args ?? {});
      return body === "{}" ? name : body.slice(0, 80);
    },
  };
}

/**
 * 本地插件：data/plugins/<目录>/plugin.json + 一个 ESM 入口。
 * plugin.json 只描述元数据，真正执行的函数由入口导出，避免在 JSON 里放代码。
 */
export async function loadPlugins(root) {
  fs.mkdirSync(root, { recursive: true });
  const plugins = [];
  let dirs = [];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  } catch {
    return plugins;
  }
  for (const entry of dirs) {
    const dir = path.join(root, entry.name);
    const manifestPath = path.join(dir, "plugin.json");
    let manifest = null;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (error) {
      plugins.push({
        id: entry.name,
        name: entry.name,
        version: "—",
        description: "",
        enabled: false,
        dir,
        error: error?.code === "ENOENT" ? "缺少 plugin.json" : `plugin.json 读不出来：${error.message}`,
        tools: [],
      });
      continue;
    }
    const id = text(manifest.id, 40) || entry.name;
    const declared = permissionList(manifest.permissions);
    const base = {
      id,
      name: text(manifest.name, 30) || id,
      version: text(manifest.version, 20) || "0.0.0",
      description: text(manifest.description, 400),
      enabled: manifest.enabled !== false,
      permissions: declared,
      dir,
      error: "",
      tools: [],
    };
    if (!ID_PATTERN.test(id)) {
      plugins.push({ ...base, enabled: false, error: "插件 id 只能用字母、数字、- 和 _" });
      continue;
    }
    if (!base.enabled) {
      plugins.push(base);
      continue;
    }
    try {
      const entryName = text(manifest.entry, 120) || "index.mjs";
      const entryFile = path.resolve(dir, entryName);
      if (entryFile !== dir && !entryFile.startsWith(dir + path.sep)) throw new Error("入口跑到了插件目录外面");
      if (!fs.existsSync(entryFile)) throw new Error(`找不到入口 ${entryName}`);
      const stamp = fs.statSync(entryFile).mtimeMs;
      const module = await import(`${pathToFileURL(entryFile).href}?v=${stamp}`);
      const rawTools = Array.isArray(manifest.tools) ? manifest.tools : [];
      if (!rawTools.length) throw new Error("plugin.json 里没有 tools");
      const handlers = module.tools && typeof module.tools === "object" ? module.tools : module;
      for (const raw of rawTools) {
        const tool = cleanTool(raw, declared);
        const handler = handlers[tool.id] ?? handlers.default?.[tool.id];
        if (typeof handler !== "function") throw new Error(`入口没有导出工具 ${tool.id} 的执行函数`);
        tool.run = (args, pluginConfig, signal, host) => handler(args ?? {}, { config: pluginConfig, signal, host, dir, root, workspace: pluginConfig?.workspace });
        base.tools.push(tool);
      }
      plugins.push(base);
    } catch (error) {
      plugins.push({ ...base, enabled: false, error: error instanceof Error ? error.message : "插件加载失败" });
    }
  }
  return plugins;
}

export function pluginCatalog(plugins) {
  return plugins
    .filter((plugin) => plugin.enabled)
    .flatMap((plugin) =>
      plugin.tools.map((tool) => ({
        id: tool.id,
        name: tool.name,
        description: tool.description,
        risk: tool.risk,
        plugin: plugin.id,
      })),
    );
}

export function publicPlugins(plugins) {
  return plugins.map((plugin) => ({
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    description: plugin.description,
    enabled: plugin.enabled,
    permissions: plugin.permissions ?? [],
    error: plugin.error,
    dir: plugin.dir,
    tools: plugin.tools.map((tool) => ({ id: tool.id, name: tool.name, risk: tool.risk })),
  }));
}

export function validPluginId(id) {
  return ID_PATTERN.test(String(id ?? ""));
}
