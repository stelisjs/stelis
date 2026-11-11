import { definePlugin } from "vite-plus/lint/plugins";
import noCrossUiImports from "./no-cross-ui-imports.js";
import noInlineSvg from "./no-inline-svg.js";
import noZodExtend from "./no-zod-extend.js";
import oneCommandPerComponent from "./one-command-per-component.js";
import publicDocComments from "./public-doc-comments.js";

export default definePlugin({
  meta: { name: "stelis" },
  rules: {
    "no-cross-ui-imports": noCrossUiImports,
    "no-inline-svg": noInlineSvg,
    "no-zod-extend": noZodExtend,
    "one-command-per-component": oneCommandPerComponent,
    "public-doc-comments": publicDocComments,
  },
});
