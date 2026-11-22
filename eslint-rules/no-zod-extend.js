import { defineRule } from "vite-plus/lint/plugins";

const composers = new Set(["extend", "safeExtend", "merge"]);

export default defineRule({
  meta: {
    type: "problem",
    messages: {
      extend:
        "Do not compose zod schemas with .{{ method }}(); write every property inline in z.object({ ... }).",
    },
    schema: [],
  },
  create(context) {
    let importsZod = false;
    return {
      Program(program) {
        importsZod = program.body.some(
          (node) =>
            node.type === "ImportDeclaration" &&
            typeof node.source.value === "string" &&
            /^zod(\/|$)/.test(node.source.value),
        );
      },
      CallExpression(node) {
        if (!importsZod) {
          return;
        }
        const { callee } = node;
        if (callee.type !== "MemberExpression" || callee.computed) {
          return;
        }
        if (
          callee.property.type !== "Identifier" ||
          !composers.has(callee.property.name)
        ) {
          return;
        }
        context.report({
          node: callee.property,
          messageId: "extend",
          data: { method: callee.property.name },
        });
      },
    };
  },
});
