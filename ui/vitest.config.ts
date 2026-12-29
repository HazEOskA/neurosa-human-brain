import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@neurosa/brain-visualization": path.resolve(
        __dirname,
        "../packages/neurosa-brain-visualization/src/index.ts",
      ),
      "@neurosa/ghost-ui": path.resolve(__dirname, "../packages/neurosa-ghost-ui/src/index.ts"),
    },
    dedupe: ["react", "react-dom", "three", "@react-three/fiber", "@react-three/drei"],
  },
});
