import { defineRule } from "vite-plus/lint/plugins";

export default defineRule({
  meta: {
    type: "problem",
    messages: {
      inlineSvg:
        "Use an icon from lucide-react (https://lucide.dev/icons) or Material via @iconify-icons/ic instead of drawing an inline <svg>.",
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "svg") {
          context.report({ node, messageId: "inlineSvg" });
        }
      },
    };
  },
});
