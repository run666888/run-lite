import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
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
});
