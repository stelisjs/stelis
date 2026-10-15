import { definePlugin } from "vite-plus/lint/plugins";
import noInlineSvg from "./no-inline-svg.js";
import publicDocComments from "./public-doc-comments.js";

export default definePlugin({
  meta: { name: "stelis" },
  rules: { "no-inline-svg": noInlineSvg, "public-doc-comments": publicDocComments },
});
