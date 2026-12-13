import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const target = process.env.ONEPASS_EXT_TARGET === "firefox" ? "firefox" : "chrome";

export default defineConfig({
  plugins: [react()],
  base: "./",
  root: path.resolve(import.meta.dirname, "src/popup"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist", target),
    emptyOutDir: false,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(import.meta.dirname, "src/popup/popup.html"),
      output: {
        entryFileNames: "popup.js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith(".css"))) {
            return "popup.css";
          }
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
});
