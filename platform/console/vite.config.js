import { readFileSync } from "node:fs"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const notice = ["react", "react-dom", "scheduler", "lucide-react", "tailwindcss"]
  .map((pkg) => pkg + "\n" + readFileSync(new URL("./node_modules/" + pkg + "/LICENSE", import.meta.url), "utf8"))
  .join("\n")

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "console-notices",
      enforce: "post",
      generateBundle(_, files) {
        const entry = files["app.js"]
        if (entry?.type !== "chunk") throw Error("Missing console entry")
        entry.code = "/*!\n" + notice.trim() + "\n*/\n" + entry.code
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/oauth/token": "http://127.0.0.1:8787",
      "/oauth/providers/": "http://127.0.0.1:8787",
    },
  },
  build: {
    outDir: "../web",
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      output: { entryFileNames: "app.js", assetFileNames: "console.[ext]" },
    },
  },
})
