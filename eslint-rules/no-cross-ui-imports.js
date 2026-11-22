import { dirname, resolve } from "node:path";
import { defineRule } from "vite-plus/lint/plugins";

const uiDir = /^(.*\/ui\/)([^/]+)\//;

export default defineRule({
  meta: {
    type: "problem",
    messages: {
      crossUi:
        "ui/{{ importer }}/ cannot import from ui/{{ imported }}/; move shared code outside ui/.",
    },
    schema: [],
  },
  create(context) {
    const importer = context.filename.match(uiDir);
    if (!importer) {
      return {};
    }
    const [, uiRoot, ui] = importer;

    function check(source) {
      if (source?.type !== "Literal" || typeof source.value !== "string") {
        return;
      }
      if (!source.value.startsWith(".")) {
        return;
      }
      const target = resolve(dirname(context.filename), source.value);
      if (!target.startsWith(uiRoot)) {
        return;
      }
      const imported = target.slice(uiRoot.length).split("/")[0];
      if (imported !== ui && target.includes("/", uiRoot.length)) {
        context.report({
          node: source,
          messageId: "crossUi",
          data: { importer: ui, imported },
        });
      }
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
    };
  },
});
