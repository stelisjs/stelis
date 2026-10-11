import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.js";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      projects: [
        {
          extends: true,
          test: {
            name: "unit",
            include: ["src/**/tests/**/*.test.{ts,tsx}", "../plugins/**/tests/**/*.test.ts"],
            exclude: ["src/**/tests/**/*.integration.test.{ts,tsx}"],
          },
        },
        {
          extends: true,
          test: {
            name: "integration",
            include: ["src/**/tests/**/*.integration.test.{ts,tsx}"],
            testTimeout: 45_000,
            hookTimeout: 45_000,
          },
        },
      ],
    },
  }),
);
