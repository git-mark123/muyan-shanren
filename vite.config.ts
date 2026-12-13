import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  build: {
    // 沙箱环境禁止批量删除 dist（vite 默认 emptyOutDir 会整目录 rmSync），
    // 改为覆盖式输出：旧文件留着不删，新文件照常覆盖。
    emptyOutDir: false,
    rollupOptions: {
      input: {
        main: "index.html",
        settings: "settings.html",
        reminder: "reminder.html",
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
