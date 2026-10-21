import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["tests/setup.ts"],
    env: { REVIEWS_DIR: mkdtempSync(join(tmpdir(), "reviewer-reviews-")) },
  },
});
