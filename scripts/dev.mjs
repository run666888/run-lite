import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const runtime = spawn(process.execPath, ["runtime/server.mjs"], {
  cwd: root,
  stdio: "inherit",
});

const shell = spawn("npm run dev --prefix shell", {
  cwd: root,
  stdio: "inherit",
  shell: true,
});

function shutdown() {
  runtime.kill();
  shell.kill();
}

process.on("SIGINT", () => {
  shutdown();
  process.exit(0);
});

process.on("SIGTERM", () => {
  shutdown();
  process.exit(0);
});

runtime.on("exit", (code) => {
  if (code) {
    shell.kill();
    process.exit(code);
  }
});
