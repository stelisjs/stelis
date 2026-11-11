import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";
import rule from "../no-zod-extend.js";

RuleTester.describe = describe;
RuleTester.it = it;

const filename = "/app/events/schema.ts";
const ts = (code: string) => ({ filename, code });

new RuleTester().run("no-zod-extend", rule, {
  valid: [
    ts(`
      import { z } from "zod";
      export const Issue = z.object({ issueNum: z.number(), title: z.string() });
    `),
    ts(`
      import { z } from "zod";
      export const Draft = Issue.omit({ issueNum: true });
    `),
    ts(`
      import { test } from "vite-plus/test";
      const fixtures = test.extend({ db: async ({}, use) => use(1) });
    `),
  ],
  invalid: [
    {
      ...ts(`
        import { z } from "zod";
        export const Located = Issue.extend({ path: z.string() });
      `),
      errors: [{ messageId: "extend", data: { method: "extend" } }],
    },
    {
      ...ts(`
        import type { z } from "zod";
        const input = sayInput.safeExtend(sessionIds);
      `),
      errors: [{ messageId: "extend", data: { method: "safeExtend" } }],
    },
    {
      ...ts(`
        import * as z from "zod/v4";
        const both = A.merge(B);
      `),
      errors: [{ messageId: "extend", data: { method: "merge" } }],
    },
  ],
});
