import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";
import rule from "../no-cross-ui-imports.js";

RuleTester.describe = describe;
RuleTester.it = it;

const studio = "/app/ui/studio/App.tsx";
const crossUi = {
  messageId: "crossUi",
  data: { importer: "studio", imported: "showroom" },
};

new RuleTester().run("no-cross-ui-imports", rule, {
  valid: [
    { filename: studio, code: `import { format } from "./format.ts";` },
    {
      filename: "/app/ui/studio/nested/Panel.tsx",
      code: `import { store } from "../store.ts";`,
    },
    {
      filename: studio,
      code: `import { events } from "../../events/events.ts";`,
    },
    { filename: studio, code: `import { theme } from "../theme.ts";` },
    { filename: studio, code: `import { useStore } from "stelisjs/react";` },
    {
      filename: "/app/events/events.ts",
      code: `import { photo } from "../ui/showroom/photo.ts";`,
    },
    {
      filename: "/stelis/src/react/ui/button.tsx",
      code: `import { cn } from "./utils.ts";`,
    },
  ],
  invalid: [
    {
      filename: studio,
      code: `import { format } from "../showroom/format.ts";`,
      errors: [crossUi],
    },
    {
      filename: "/app/ui/studio/nested/Panel.tsx",
      code: `import { format } from "../../showroom/format.ts";`,
      errors: [crossUi],
    },
    {
      filename: studio,
      code: `export * from "../../ui/showroom/ui.ts";`,
      errors: [crossUi],
    },
    {
      filename: studio,
      code: `export { photo } from "../showroom/photo.ts";`,
      errors: [crossUi],
    },
    {
      filename: studio,
      code: `const state = import("../showroom/state.ts");`,
      errors: [crossUi],
    },
  ],
});
