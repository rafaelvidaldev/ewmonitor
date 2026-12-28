import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  define: { "import.meta.env.VITE_BUILD_SHA": JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || process.env.GITHUB_SHA?.slice(0, 12) || "local") },
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
  },
});
