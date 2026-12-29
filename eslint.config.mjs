import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      ".vercel/**",
      "coverage",
      "ui/**",
      "scripts/*.mjs",
      "plugins/neurosa-memory/dashboard/index.js",
      "*.config.*",
      "apps/*/*.config.*",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  prettier,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    ...tseslint.configs.disableTypeChecked,
    files: ["benchmarks/n8/*.mjs", "tests/e2e/*.mjs"],
    languageOptions: {
      parserOptions: { projectService: false },
      globals: {
        process: "readonly",
        console: "readonly",
        URL: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
        Buffer: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        window: "readonly",
        document: "readonly",
        WebGL2RenderingContext: "readonly",
        WebGLRenderingContext: "readonly",
        performance: "readonly",
        indexedDB: "readonly",
        location: "readonly",
        localStorage: "readonly",
        sessionStorage: "readonly",
        HTMLCanvasElement: "readonly",
      },
    },
  },
);
