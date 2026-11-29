import { resolve } from "node:path";
import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";
import rule from "../public-doc-comments.js";

RuleTester.describe = describe;
RuleTester.it = it;

const root = resolve(import.meta.dirname, "../..");
const bot = (code: string) => ({
  filename: resolve(root, "bots/claude/index.ts"),
  code,
});

new RuleTester().run("public-doc-comments", rule, {
  valid: [
    bot(`
      /** A bot that runs Claude Code. */
      export function defineBot() {}
    `),
  ],
  invalid: [
    {
      ...bot(`
        /** Not exported. */
        function quote() {}
        export function defineBot() {}
      `),
      errors: [{ messageId: "internal" }],
    },
  ],
});
