import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const revFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "preview-rev.json");

function localRevision() {
  try {
    const saved = JSON.parse(fs.readFileSync(revFile, "utf8")) as { rev?: number };
    return Number(saved.rev) || 0;
  } catch {
    return 0;
  }
}

export default defineConfig(() => {
  const rev = localRevision();
  return {
  define: { __PREVIEW_REV__: JSON.stringify(rev) },
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    // 编辑器的原子写会在 src 里留下临时目录，Windows 下 fs.watch 会 EBUSY 把 dev 进程打崩
    watch: { ignored: ["**/.*.tmpdir/**", "**/*.tmp", "**/.*.tmp", "**/*.TMP", "**/*~RF*"] },
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3871",
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  };
});
