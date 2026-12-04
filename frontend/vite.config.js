import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Do not publish source maps or debugging output with production assets.
  build: {
    sourcemap: false,
    minify: "esbuild",
    esbuild: {
      drop: ["console", "debugger"],
    },
  },
  // Native filesystem events can be missed on Windows-mounted or synced
  // directories. Polling keeps Vite's HMR watcher reliable in development.
  server: {
    watch: {
      usePolling: true,
      interval: 100,
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
