import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// Builds to app/ui/dist, which server.mjs serves next to the /invocations proxy.
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { outDir: "../dist", emptyOutDir: true },
  server: { proxy: { "/invocations": process.env.UPSTREAM || "http://127.0.0.1:8080" } },
})
