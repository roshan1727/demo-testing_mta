import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 3000,
    proxy: {
      // /user-api/* is served natively by SAP BAS at the workspace host level.
      // No proxy needed — removing it lets BAS handle /user-api/currentUser directly.

      // All /api/* requests → deployed FastAPI backend on SAP BTP CF.
      // The /api prefix is stripped before forwarding.
      "/api": {
        target: "https://auto-remediation-orbit-react-py-lean-vicuna-dx.cfapps.us10-001.hana.ondemand.com",
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
