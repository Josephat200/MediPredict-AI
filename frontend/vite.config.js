import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiBaseUrl = env.VITE_API_BASE_URL?.trim();

  if (mode === "production" && (!apiBaseUrl || !apiBaseUrl.startsWith("https://"))) {
    throw new Error("Set VITE_API_BASE_URL to the HTTPS backend URL before building for production.");
  }

  return {
    plugins: [react()],
    test: { environment: "jsdom" },
  };
});
