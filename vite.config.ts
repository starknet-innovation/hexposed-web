import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In dev we proxy `/v1/*` to the local backend (default :8080) so the frontend
// can use relative URLs and we sidestep CORS. In prod set VITE_BACKEND_URL.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/v1": {
        target: process.env.VITE_DEV_BACKEND ?? "http://127.0.0.1:8080",
        changeOrigin: true,
      },
    },
  },
});
