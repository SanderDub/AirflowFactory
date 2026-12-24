import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `--mode demo` builds the static demo, with the generator running in the browser.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === "demo" ? "./" : "/",
  publicDir: mode === "demo" ? "demo/public" : false,
  build: { outDir: mode === "demo" ? "dist-demo" : "dist", chunkSizeWarningLimit: 2000 },
  worker: { format: "es" as const },
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
}));
